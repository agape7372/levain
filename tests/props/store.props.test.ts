// store · persistence · ui/stageQueue 속성 시험 (fast-check) — P5 · P8 · P11 / I31~I35 · I37 · I38 · I40 · I41 · I39 · I48.
// 규칙: 고정 seed, 파일 3초 안. 진짜 반례는 it.fails + 바로 위 주석에 최소 반례(「반례 — 코드 판단 필요」).
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import {
  DAY, HOUR, PANTRY_LOT_MAX, PANTRY_LEGACY_ACIDITY, PANTRY_LEGACY_ACTIVITY, PANTRY_MAX, RATIOS, RECIPES,
  SEED_G, STAGES, TEMP_MULT, INGREDIENTS, capLots, consumeLots, lotsSum, pantryQualityOf, pickDough, pushLot,
} from '../../src/sim';
import type { BakeGrade, FeedRatio, Flour, Location, PantryLot, RecipeDef, SimEvent, SimState } from '../../src/sim';
import { ACID_MAX, MASS_MAX } from '../../src/sim/constants';
import { FakeClock } from '../../src/platform/clock';
import type { StorageAdapter } from '../../src/platform/storage';
import { createGameStore, newEnvelope } from '../../src/store/gameStore';
import { loadDetailed, migrate, validateAndClamp } from '../../src/store/persistence';
import type { SaveEnvelope } from '../../src/store/persistence';
import { cheersOf, createStageQueue, type Cheer } from '../../src/ui/stageQueue';

// 탐색용: PROPS_SEED·PROPS_SCALE 환경변수로 seed·횟수를 키울 수 있다. 기본(CI)은 고정 seed 20261205, 3초 안.
const SEED = Number(process.env.PROPS_SEED ?? 20261205);
const SCALE = Number(process.env.PROPS_SCALE ?? 1);
const T0 = 1_700_000_000_000;
const cfg = (numRuns: number): fc.Parameters<unknown> => ({ seed: SEED, numRuns: Math.ceil(numRuns * SCALE) });
const rt = <T>(v: T): T => JSON.parse(JSON.stringify(v)) as T;

// ── 생성기 ───────────────────────────────────────────────────────────────────
const flourArb = fc.constantFrom<Flour>('white', 'wholewheat', 'rye');
const lotArb: fc.Arbitrary<PantryLot> = fc.record({
  g: fc.integer({ min: 1, max: 300 }),
  act: fc.double({ min: 0, max: 1, noNaN: true }),
  acid: fc.double({ min: 0, max: ACID_MAX, noNaN: true }),
  flour: flourArb,
});
const lotsArb = fc.array(lotArb, { maxLength: 40 });
const breads = RECIPES.filter((r) => r.kind === 'bread');
const breadArb = fc.constantFrom<RecipeDef>(...breads);

/** 공백·유니코드 공백이 없는 이름 — C1(이름 절단 뒤 공백)을 일부러 피한다. C1은 아래 it.fails가 따로 잡는다 */
const safeName = fc.stringMatching(/^[a-z0-9가-힣_]{0,20}$/);
const nameArb = fc.option(safeName, { nil: null });
const tsArb = fc.integer({ min: T0 - 60 * DAY, max: T0 + 60 * DAY });

const simArb: fc.Arbitrary<SimState> = fc.record({
  createdAt: tsArb,
  lastFedAt: tsArb,
  lastSimulatedAt: tsArb,
  feedRatio: fc.constantFrom(...(Object.keys(RATIOS) as FeedRatio[])),
  flour: flourArb,
  location: fc.constantFrom(...(Object.keys(TEMP_MULT) as Location[])),
  locAnchorAt: tsArb,
  effBaseMs: fc.integer({ min: 0, max: 30 * HOUR }),
  acidity: fc.double({ min: 0, max: ACID_MAX, noNaN: true }),
  maturity: fc.integer({ min: 0, max: 80 }),
  mass: fc.double({ min: SEED_G, max: MASS_MAX, noNaN: true }),
  reviveProgress: fc.constantFrom<0 | 1>(0, 1),
  lastDiscardBakeAt: fc.option(tsArb, { nil: null }),
  flake: fc.option(fc.record({ madeAt: tsArb, maturity: fc.integer({ min: 0, max: 80 }) }), { nil: null }),
});

const grades: (BakeGrade | null)[] = ['best', 'good', 'flat', null];
const collectionArb = fc.dictionary(
  fc.constantFrom('loaf', 'pancake', 'scone', 'loaf--olive-chunk', 'x1'),
  fc.record({
    bestGrade: fc.constantFrom(...grades),
    count: fc.integer({ min: 1, max: 50 }),
    firstAt: tsArb,
    starterId: fc.option(fc.constantFrom('s1', 's2'), { nil: undefined }),
  }),
);
const inventoryArb = fc.dictionary(fc.constantFrom(...INGREDIENTS.map((i) => i.id)), fc.integer({ min: 0, max: 30 }));

/** validateAndClamp가 그대로 돌려주는(고정점) 정상 envelope */
const validEnvArb: fc.Arbitrary<SaveEnvelope> = fc
  .record({
    savedAt: tsArb,
    recs: fc.array(fc.record({ name: nameArb, sim: simArb }), { minLength: 1, maxLength: 3 }),
    active: fc.nat(),
    extraOrd: fc.nat({ max: 5 }),
    collection: collectionArb,
    inventory: inventoryArb,
    economy: fc.record({
      feeds: fc.nat({ max: 500 }), bakes: fc.nat({ max: 500 }),
      stageMax: fc.integer({ min: 0, max: STAGES.length - 1 }),
      exchanged: fc.nat({ max: 500 }), spent: fc.nat({ max: 500 }), gifted: fc.boolean(), luckMiss: fc.nat({ max: 99 }),
    }),
    ads: fc.array(fc.record({ slot: fc.constantFrom('delivery', 'x'), at: tsArb.filter((t) => t >= 0) }), { maxLength: 6 }),
    lots: fc.array(lotArb, { maxLength: PANTRY_LOT_MAX }),
    settings: fc.record({
      muted: fc.boolean(), haptics: fc.boolean(), notifyEnabled: fc.boolean(), notifyPeak: fc.boolean(),
      notifySour: fc.boolean(), notifyStage: fc.boolean(), notifyFirstWeek: fc.boolean(),
      quietStartH: fc.integer({ min: 0, max: 23 }), quietEndH: fc.integer({ min: 0, max: 23 }),
    }),
    flags: fc.record({
      onboarded: fc.boolean(),
      pendingBake: fc.option(fc.record({ recipeId: fc.stringMatching(/^[a-z]{1,20}$/), grade: fc.constantFrom('best', 'good', 'flat') }), { nil: null }),
      retapHints: fc.integer({ min: 0, max: 9 }),
    }),
  })
  .map((p): SaveEnvelope => {
    const starters = p.recs.map((r, i) => ({ id: `s${i + 1}`, name: r.name === '' ? null : r.name, ordinal: i + 1, sim: r.sim }));
    return {
      schemaVersion: 2,
      savedAt: p.savedAt,
      starters,
      activeStarterId: starters[p.active % starters.length].id,
      nextStarterOrdinal: starters.length + 1 + p.extraOrd,
      shared: {
        collection: p.collection as SaveEnvelope['shared']['collection'],
        inventory: { ...newEnvelope(T0).shared.inventory, ...p.inventory },
        economy: p.economy,
        ads: p.ads,
        pantry: lotsSum(p.lots),
        pantryLots: p.lots,
      },
      settings: p.settings,
      flags: p.flags,
    };
  });

// ── 오염 생성기: 정상 envelope의 임의 위치를 삭제·덮어쓰기·__proto__ 주입 ──
const junkArb: fc.Arbitrary<unknown> = fc.oneof(
  fc.constant(null), fc.constant(undefined), fc.constant(NaN), fc.constant(Infinity), fc.constant(-Infinity),
  fc.constant(-1), fc.constant(1e9), fc.constant(1e300), fc.constant(-1e300), fc.constant(0.5),
  fc.stringMatching(/^[a-z0-9가-힣_]{0,70}$/), fc.boolean(), fc.constant([]), fc.constant({}), fc.jsonValue(),
);
const opArb = fc.record({
  pick: fc.nat(),
  kind: fc.constantFrom<'delete' | 'set' | 'proto'>('delete', 'set', 'set', 'proto'),
  val: junkArb,
});
type Op = { pick: number; kind: 'delete' | 'set' | 'proto'; val: unknown };

function applyOp(root: Record<string, unknown>, op: Op): void {
  let node: any = root;
  let p = op.pick;
  for (let depth = 0; depth < 8; depth++) {
    const keys = Object.keys(node);
    if (keys.length === 0) {
      if (op.kind === 'proto') Object.defineProperty(node, '__proto__', { value: { polluted: true }, enumerable: true, writable: true, configurable: true });
      else if (!Array.isArray(node)) node.x = op.val;
      return;
    }
    const k = keys[p % keys.length];
    p = Math.floor(p / keys.length);
    const child = node[k];
    if (typeof child === 'object' && child !== null && p % 4 !== 0) {
      p = Math.floor(p / 4);
      node = child;
      continue;
    }
    if (op.kind === 'delete') {
      if (Array.isArray(node)) node.splice(Number(k), 1);
      else delete node[k];
    } else if (op.kind === 'proto') {
      Object.defineProperty(child !== null && typeof child === 'object' ? child : node, '__proto__', { value: { polluted: true }, enumerable: true, writable: true, configurable: true });
    } else node[k] = op.val;
    return;
  }
}

const mutatedArb: fc.Arbitrary<unknown> = fc
  .tuple(validEnvArb, fc.array(opArb, { minLength: 1, maxLength: 4 }))
  .map(([env, ops]) => {
    const x = structuredClone(env) as unknown as Record<string, unknown>;
    for (const op of ops) applyOp(x, op);
    return x;
  });

/** 실제 SaveEnvelope 모양을 부분적으로 망가뜨린 것 + 완전 임의 JSON + 껍데기만 v2인 임의 내용 */
const rawArb: fc.Arbitrary<unknown> = fc.oneof(
  { weight: 6, arbitrary: mutatedArb },
  { weight: 1, arbitrary: fc.jsonValue() },
  {
    weight: 2,
    arbitrary: fc.record({
      schemaVersion: fc.constant(2), savedAt: fc.oneof(tsArb, fc.constant(NaN), fc.jsonValue()),
      starters: fc.oneof(fc.array(fc.jsonValue(), { maxLength: 4 }), fc.jsonValue()),
      activeStarterId: fc.jsonValue(), nextStarterOrdinal: fc.jsonValue(),
      shared: fc.jsonValue(), settings: fc.jsonValue(), flags: fc.jsonValue(),
    }, { requiredKeys: ['schemaVersion'] }),
  },
);

// ── 불변 검사 (I38) ──────────────────────────────────────────────────────────
const isInt = Number.isInteger;
function assertEnvInvariants(e: SaveEnvelope): void {
  expect(e.schemaVersion).toBe(2);
  expect(Number.isFinite(e.savedAt)).toBe(true);
  expect(e.starters.length).toBeGreaterThanOrEqual(1);
  const ids = e.starters.map((s) => s.id);
  expect(new Set(ids).size).toBe(ids.length);
  expect(ids).toContain(e.activeStarterId);
  const maxOrd = Math.max(...e.starters.map((s) => s.ordinal));
  expect(e.nextStarterOrdinal).toBeGreaterThan(maxOrd);
  for (const s of e.starters) {
    expect(isInt(s.ordinal) && s.ordinal >= 1).toBe(true);
    const m = s.sim;
    for (const t of [m.createdAt, m.lastFedAt, m.lastSimulatedAt, m.locAnchorAt]) expect(Number.isFinite(t)).toBe(true);
    expect(Object.keys(RATIOS)).toContain(m.feedRatio);
    expect(Object.keys(TEMP_MULT)).toContain(m.location);
    expect(['white', 'wholewheat', 'rye']).toContain(m.flour);
    expect(m.effBaseMs >= 0 && Number.isFinite(m.effBaseMs)).toBe(true);
    expect(m.acidity >= 0 && m.acidity <= ACID_MAX).toBe(true);
    expect(isInt(m.maturity) && m.maturity >= 0).toBe(true);
    expect(m.mass >= SEED_G && m.mass <= MASS_MAX).toBe(true);
    expect([0, 1]).toContain(m.reviveProgress);
  }
  const sh = e.shared;
  expect(sh.pantry).toBe(lotsSum(sh.pantryLots));
  expect(sh.pantryLots.length).toBeLessThanOrEqual(PANTRY_LOT_MAX);
  expect(sh.pantry >= 0 && sh.pantry <= PANTRY_MAX).toBe(true);
  for (const l of sh.pantryLots) {
    expect(isInt(l.g) && l.g > 0).toBe(true);
    expect(l.act >= 0 && l.act <= 1 && l.acid >= 0 && l.acid <= ACID_MAX).toBe(true);
  }
  for (const [k, c] of Object.entries(sh.collection)) {
    expect(k).not.toBe('__proto__');
    expect(isInt(c.count) && c.count >= 1 && Number.isFinite(c.firstAt)).toBe(true);
  }
  for (const i of INGREDIENTS) expect(isInt(sh.inventory[i.id]) && sh.inventory[i.id] >= 0 && sh.inventory[i.id] <= 999).toBe(true);
  expect(sh.economy.stageMax >= 0 && sh.economy.stageMax <= STAGES.length - 1).toBe(true);
  expect(sh.ads.length).toBeLessThanOrEqual(200);
  for (const g of sh.ads) expect(g.slot.length >= 1 && g.slot.length <= 32 && g.at >= 0).toBe(true);
  for (const h of [e.settings.quietStartH, e.settings.quietEndH]) expect(isInt(h) && h >= 0 && h <= 23).toBe(true);
  expect(e.flags.retapHints >= 0 && e.flags.retapHints <= 9).toBe(true);
  if (e.flags.pendingBake) expect(e.flags.pendingBake.recipeId.length).toBeLessThanOrEqual(64);
  expect(() => JSON.stringify(e)).not.toThrow();
}

function memStorage(primary: string | null = null, mirror: string | null = null) {
  let p = primary;
  let m = mirror;
  const kept: string[] = [];
  const adapter: StorageAdapter = {
    loadRaw: () => p,
    saveRaw: (j) => { p = j; return true; },
    mirror: (j) => { m = j; },
    loadMirror: async () => m,
    keepBroken: (raw) => { kept.push(raw); },
  };
  return { adapter, kept, primary: () => p };
}

// ════════════════════════════════════════════════════════════════════════════
describe('P5 보관 통 원장 (7eb0389 · 68eb7f3 · bf59c16)', () => {
  it('pushLot: Σg 보존(+max(g,0)) · 길이 ≤ PANTRY_LOT_MAX · 모든 g>0 · g≤0은 버림 [P5 · 68eb7f3 · I31]', () => {
    fc.assert(
      fc.property(lotsArb, fc.record({ g: fc.integer({ min: -5, max: 300 }), act: lotArb.map((l) => l.act), acid: lotArb.map((l) => l.acid), flour: flourArb }), (lots, lot) => {
        const out = pushLot(lots, lot);
        expect(lotsSum(out)).toBe(lotsSum(lots) + Math.max(lot.g, 0));
        expect(out.length).toBeLessThanOrEqual(Math.max(PANTRY_LOT_MAX, lot.g <= 0 ? lots.length : 0));
        for (const l of out) expect(l.g).toBeGreaterThan(0);
        if (lot.g <= 0) expect(out).toEqual(lots);
      }),
      cfg(200),
    );
  });

  it('capLots: 합 보존 · g 가중 act/acid 합 보존(병합 손실 0) · 상한 이하 · 이미 상한 안이면 그대로 [P5 · 68eb7f3 · I31 · I32]', () => {
    fc.assert(
      fc.property(lotsArb, (lots) => {
        const out = capLots([...lots]);
        expect(lotsSum(out)).toBe(lotsSum(lots));
        expect(out.length).toBeLessThanOrEqual(PANTRY_LOT_MAX);
        const w = (ls: PantryLot[], f: (l: PantryLot) => number): number => ls.reduce((s, l) => s + f(l) * l.g, 0);
        const tol = 1e-9 * Math.max(1, lotsSum(lots) * ACID_MAX);
        expect(Math.abs(w(out, (l) => l.act) - w(lots, (l) => l.act))).toBeLessThan(tol);
        expect(Math.abs(w(out, (l) => l.acid) - w(lots, (l) => l.acid))).toBeLessThan(tol);
        if (lots.length <= PANTRY_LOT_MAX) expect(out).toEqual(lots);
        expect(capLots([...out])).toEqual(out); // 멱등
      }),
      cfg(200),
    );
  });

  it('pickDough → consumeLots: 정확히 min(cost, Σg)만 줄고, 로트 순서·남은 양이 보존된다 [P5 · bf59c16 · I33 · I34]', () => {
    fc.assert(
      fc.property(lotsArb, breadArb, fc.integer({ min: 1, max: 14_000 }), (lots, recipe, cost) => {
        const pick = pickDough(lots, recipe, cost);
        if (lots.length === 0) {
          expect(pick).toBeNull();
          return;
        }
        expect(pick).not.toBeNull();
        const taken = pick!.taken;
        const sum = lotsSum(lots);
        expect(taken.reduce((s, t) => s + t.g, 0)).toBe(Math.min(cost, sum));
        expect(new Set(taken.map((t) => t.index)).size).toBe(taken.length);
        for (const t of taken) expect(t.g > 0 && t.g <= lots[t.index].g).toBe(true);
        const rest = consumeLots(lots, taken);
        expect(lotsSum(rest)).toBe(sum - Math.min(cost, sum));
        // 남은 것은 원본의 부분수열(순서 보존)이고, g 말고는 바뀌지 않는다
        const cut = new Map(taken.map((t) => [t.index, t.g]));
        const expected = lots.flatMap((l, i) => (l.g - (cut.get(i) ?? 0) > 0 ? [{ ...l, g: l.g - (cut.get(i) ?? 0) }] : []));
        expect(rest).toEqual(expected);
        expect(pick!.dough.activity >= 0 && pick!.dough.activity <= 1).toBe(true);
        expect(pick!.dough.acidity >= 0 && pick!.dough.acidity <= ACID_MAX).toBe(true);
      }),
      cfg(200),
    );
  });

  it('통이 원가 이상이면 실제 레시피 원가만큼 정확히 나간다 · cost≤0은 아무것도 집지 않는다 [P5 · 68eb7f3 · I33]', () => {
    fc.assert(
      fc.property(lotsArb, breadArb, (lots, recipe) => {
        const sum = lotsSum(lots);
        const pick = pickDough(lots, recipe, recipe.cost);
        if (sum >= recipe.cost && lots.length > 0) {
          expect(lotsSum(consumeLots(lots, pick!.taken))).toBe(sum - recipe.cost);
        }
        const none = pickDough(lots, recipe, 0);
        if (lots.length === 0) expect(none).toBeNull();
        else {
          expect(none!.taken).toEqual([]);
          expect(none!.dough).toEqual(pantryQualityOf(lots));
        }
      }),
      cfg(150),
    );
  });

  it('validateAndClamp 착륙: 어떤 pantry·pantryLots 조합이든 pantry === Σlots.g, 통 0이면 원장이 빈다 [P5 · 68eb7f3 · I38]', () => {
    const rawLot = fc.oneof(
      lotArb,
      fc.record({ g: fc.oneof(fc.double({ min: -50, max: 3000, noNaN: true }), fc.constant(NaN), fc.constant('9' as unknown)), act: fc.oneof(fc.double({ min: -3, max: 3, noNaN: true }), fc.constant(null)), acid: fc.double({ min: -50, max: 500, noNaN: true }), flour: fc.oneof(flourArb, fc.constant('spelt')) }, { requiredKeys: [] }),
      fc.jsonValue(),
    );
    fc.assert(
      fc.property(
        fc.oneof(fc.integer({ min: -100, max: 5000 }), fc.double({ noNaN: false }), fc.constant(undefined), fc.constant('7' as unknown)),
        fc.oneof(fc.array(rawLot, { maxLength: 30 }), fc.constant(undefined), fc.jsonValue()),
        (pantry, lots) => {
          const raw = structuredClone(newEnvelope(T0)) as unknown as Record<string, any>;
          raw.shared.pantry = pantry;
          if (lots === undefined) delete raw.shared.pantryLots;
          else raw.shared.pantryLots = lots;
          const e = validateAndClamp(raw)!;
          expect(e).not.toBeNull();
          const { pantry: p, pantryLots } = e.shared;
          expect(p).toBe(lotsSum(pantryLots));
          expect(pantryLots.length).toBeLessThanOrEqual(PANTRY_LOT_MAX);
          if (p === 0) expect(pantryLots).toEqual([]);
          // 키가 없으면(1.4.x 저장본) 레거시 품질 로트 하나로 물질화
          if (lots === undefined && p > 0) expect(pantryLots).toEqual([{ g: p, act: PANTRY_LEGACY_ACTIVITY, acid: PANTRY_LEGACY_ACIDITY, flour: 'white' }]);
          assertEnvInvariants(e);
        },
      ),
      cfg(200),
    );
  });
});

// ════════════════════════════════════════════════════════════════════════════
describe('P8 저장 검증 · 마이그레이션 · 왕복 (7eb0389 · 378cb68 · a16828f · 68eb7f3)', () => {
  it('정상 envelope는 검증의 고정점이다(JSON 왕복 뒤에도 그대로) [P8 · 7eb0389 · I37]', () => {
    fc.assert(
      fc.property(validEnvArb, (env) => {
        const j = rt(env);
        expect(validateAndClamp(j)).toEqual(j);
      }),
      cfg(150),
    );
  });

  it('오염 JSON도 예외 없이 null이거나 범위 안으로 접힌다 · __proto__ 오염 없음 [P8 · 7eb0389 · I37 · I38]', async () => {
    let folded = 0;
    for (const x of fc.sample(rawArb, { seed: SEED, numRuns: 400 })) {
      let e: SaveEnvelope | null = null;
      expect(() => { e = validateAndClamp(x); }).not.toThrow();
      expect(() => migrate(x)).not.toThrow();
      // 실제 부팅 경로(JSON 직렬화 → parse → migrate → validate)도 같다
      const st = memStorage(JSON.stringify(x) ?? 'null');
      const r = await loadDetailed(st.adapter);
      if (e !== null) { assertEnvInvariants(e); folded++; }
      if (r.result) assertEnvInvariants(r.result.envelope);
      expect((({}) as { polluted?: unknown }).polluted).toBeUndefined();
    }
    expect(folded).toBeGreaterThan(100); // 시험이 전부 null로 끝나는 헛돌기가 아니다
  });

  it('검증은 멱등이다: validate(JSON(validate(x))) = validate(x) [P8 · 7eb0389 · I37]', () => {
    let checked = 0;
    fc.assert(
      fc.property(rawArb, (x) => {
        const v1 = validateAndClamp(x);
        fc.pre(v1 !== null);
        checked++;
        expect(validateAndClamp(rt(v1))).toEqual(rt(v1));
      }),
      cfg(400),
    );
    expect(checked).toBeGreaterThan(50);
  });

  // C1 반례(2026-12-05 고침): starter.name = 'abcdefghijk lmn' → 1차 'abcdefghijk '(끝 공백), JSON 왕복 뒤 2차 'abcdefghijk'.
  //   trim 뒤 slice 라 절단이 공백에서 끝났다 — 지금은 persistence.cleanStarterName 하나(끝 공백까지 지움)를 세 곳이 쓴다.
  it('검증 멱등: 13자 이상 이름의 12번째 뒤가 공백이어도 같다 [P8 · 7eb0389 · I37 · C1]', () => {
    const spacey = fc.array(fc.constantFrom('a', 'b', ' ', '가'), { minLength: 1, maxLength: 30 }).map((a) => a.join(''));
    fc.assert(
      fc.property(validEnvArb, spacey, (env, name) => {
        const x = structuredClone(env);
        x.starters[0].name = name;
        const v1 = validateAndClamp(rt(x))!;
        expect(validateAndClamp(rt(v1))).toEqual(rt(v1));
      }),
      { ...cfg(100), examples: [[structuredClone(newEnvelope(T0)) as SaveEnvelope, 'abcdefghijk lmn']] as any },
    );
  });

  it('시각이 비유한이면 null: savedAt 또는 유일한 르방의 타임스탬프 [P8 · 7eb0389 · I37]', () => {
    const bad = fc.constantFrom<unknown>(NaN, Infinity, -Infinity, '1700000000000', null, undefined);
    fc.assert(
      fc.property(validEnvArb, bad, fc.constantFrom('createdAt', 'lastFedAt', 'lastSimulatedAt', 'locAnchorAt', 'savedAt'), (env, v, key) => {
        const x = structuredClone(env) as any;
        x.starters = [x.starters[0]];
        x.activeStarterId = x.starters[0].id;
        if (key === 'savedAt') x.savedAt = v;
        else x.starters[0].sim[key] = v;
        expect(validateAndClamp(x)).toBeNull();
      }),
      cfg(150),
    );
  });

  it('flags가 통째로 깨져도 르방이 살아 있으면 onboarded=true로 착륙한다(르방·도감 삭제 금지) [P8 · 7eb0389 · I38]', () => {
    fc.assert(
      fc.property(validEnvArb, fc.oneof(fc.constant(undefined), fc.constant(null), fc.jsonValue().filter((v) => typeof v !== 'object' || v === null || Array.isArray(v))), (env, flags) => {
        const x = structuredClone(env) as any;
        if (flags === undefined) delete x.flags;
        else x.flags = flags;
        const e = validateAndClamp(x)!;
        expect(e.flags.onboarded).toBe(true);
        expect(e.starters.length).toBe(env.starters.length);
        expect(Object.keys(e.shared.collection).sort()).toEqual(Object.keys(env.shared.collection).sort());
      }),
      cfg(120),
    );
  });

  it('마이그레이션: 현행·미지원 버전 거부, v1은 검증보다 먼저 v2로 올라 새 게임이 되지 않는다 [P8 · 378cb68 · I40]', () => {
    const badVer = fc.constantFrom<unknown>(-1, 0, 0.5, 1.5, 2.5, 3, 99, NaN, Infinity, '1', '2', null, undefined, true);
    fc.assert(
      fc.property(validEnvArb, badVer, (env, v) => {
        const x = { ...rt(env), schemaVersion: v };
        expect(migrate(x)).toBeNull();
        expect(validateAndClamp(x)).toBeNull();
      }),
      cfg(100),
    );
    fc.assert(
      fc.property(validEnvArb, (env) => {
        const j = rt(env);
        expect(migrate(j)).toEqual(j); // 현행(2)은 변환 없이 통과(멱등)
      }),
      cfg(60),
    );
    const v1Arb = fc.record({
      sim: simArb, label: fc.option(safeName, { nil: undefined }), coll: collectionArb, savedAt: tsArb,
    });
    fc.assert(
      fc.property(v1Arb, (p) => {
        const v1 = rt({
          schemaVersion: 1,
          savedAt: p.savedAt,
          sim: { ...p.sim, label: p.label, collection: p.coll },
          settings: newEnvelope(T0).settings,
          flags: { onboarded: true, pendingBake: null, retapHints: 0 },
        });
        const m = migrate(v1);
        expect(m).not.toBeNull();
        expect(m!.schemaVersion).toBe(2);
        const e = validateAndClamp(m)!;
        expect(e).not.toBeNull(); // 순서가 반전되면 구세이브가 새 게임(null)이 됐다
        expect(e.starters).toHaveLength(1);
        expect(e.starters[0].id).toBe('s1');
        expect(e.starters[0].name).toBe(p.label ? p.label : null);
        expect(e.nextStarterOrdinal).toBe(2);
        expect(Object.keys(e.shared.collection).sort()).toEqual(Object.keys(rt(p.coll)).sort());
        for (const c of Object.values(e.shared.collection)) expect(c.starterId).toBe('s1');
      }),
      cfg(100),
    );
  });

  it('loadDetailed: 주·미러 둘 다 읽히면 savedAt 큰 쪽(같으면 주), 하나만이면 그것, 둘 다 불량이면 broken+원문 보관 [P8 · a16828f · I41]', async () => {
    const slot = fc.oneof(
      { weight: 3, arbitrary: fc.record({ kind: fc.constant<'ok'>('ok'), savedAt: tsArb, tag: fc.stringMatching(/^[a-z]{3,8}$/) }) },
      { weight: 1, arbitrary: fc.record({ kind: fc.constant<'bad'>('bad'), raw: fc.oneof(fc.constant('{"schemaVersion":2'), fc.constant('not json'), fc.constant('{"schemaVersion":3}')) }) },
      { weight: 1, arbitrary: fc.record({ kind: fc.constant<'none'>('none') }) },
    );
    type Slot = { kind: 'ok'; savedAt: number; tag: string } | { kind: 'bad'; raw: string } | { kind: 'none' };
    const raw = (s: Slot): string | null => {
      if (s.kind === 'none') return null;
      if (s.kind === 'bad') return s.raw;
      const e = newEnvelope(s.savedAt);
      e.starters[0].name = s.tag;
      return JSON.stringify(e);
    };
    await fc.assert(
      fc.asyncProperty(slot, slot, async (p: Slot, m: Slot) => {
        const st = memStorage(raw(p), raw(m));
        const r = await loadDetailed(st.adapter);
        if (p.kind === 'ok' && m.kind === 'ok') {
          const wantPrimary = m.savedAt <= p.savedAt;
          expect(r.result!.source).toBe(wantPrimary ? 'primary' : 'mirror');
          expect(r.result!.envelope.starters[0].name).toBe(wantPrimary ? p.tag : m.tag);
          expect(r.broken).toBe(false);
        } else if (p.kind === 'ok' || m.kind === 'ok') {
          const ok = (p.kind === 'ok' ? p : m) as { tag: string };
          expect(r.result!.source).toBe(p.kind === 'ok' ? 'primary' : 'mirror');
          expect(r.result!.envelope.starters[0].name).toBe(ok.tag);
          expect(r.broken).toBe(false);
        } else {
          expect(r.result).toBeNull();
          const first = raw(p) ?? raw(m);
          expect(r.broken).toBe(first !== null);
          expect(st.kept).toEqual(first !== null ? [first] : []);
        }
      }),
      cfg(150),
    );
  });
});

// ════════════════════════════════════════════════════════════════════════════
type StoreOp =
  | { t: 'wait'; ms: number }
  | { t: 'tick' }
  | { t: 'resume' }
  | { t: 'feed'; ratio: FeedRatio; flour: Flour }
  | { t: 'split' }
  | { t: 'mature' }
  | { t: 'unlock' }
  | { t: 'complete' }
  | { t: 'rename'; name: string }
  | { t: 'add'; name: string }
  | { t: 'switch'; i: number }
  | { t: 'pantry'; g: number; q: boolean }
  | { t: 'grant'; i: number; n: number };

const storeOpArb = (names: fc.Arbitrary<string>): fc.Arbitrary<StoreOp> =>
  fc.oneof(
    { weight: 6, arbitrary: fc.record({ t: fc.constant<'wait'>('wait'), ms: fc.integer({ min: 0, max: 31 * DAY }) }) },
    { weight: 2, arbitrary: fc.record({ t: fc.constant<'tick'>('tick') }) },
    { weight: 1, arbitrary: fc.record({ t: fc.constant<'resume'>('resume') }) },
    { weight: 4, arbitrary: fc.record({ t: fc.constant<'feed'>('feed'), ratio: fc.constantFrom(...(Object.keys(RATIOS) as FeedRatio[])), flour: flourArb }) },
    { weight: 2, arbitrary: fc.record({ t: fc.constant<'split'>('split') }) },
    { weight: 1, arbitrary: fc.record({ t: fc.constant<'mature'>('mature') }) },
    { weight: 1, arbitrary: fc.record({ t: fc.constant<'unlock'>('unlock') }) },
    { weight: 1, arbitrary: fc.record({ t: fc.constant<'complete'>('complete') }) },
    { weight: 2, arbitrary: fc.record({ t: fc.constant<'rename'>('rename'), name: names }) },
    { weight: 1, arbitrary: fc.record({ t: fc.constant<'add'>('add'), name: names }) },
    { weight: 1, arbitrary: fc.record({ t: fc.constant<'switch'>('switch'), i: fc.nat({ max: 2 }) }) },
    { weight: 2, arbitrary: fc.record({ t: fc.constant<'pantry'>('pantry'), g: fc.integer({ min: -60, max: 400 }), q: fc.boolean() }) },
    { weight: 1, arbitrary: fc.record({ t: fc.constant<'grant'>('grant'), i: fc.nat({ max: INGREDIENTS.length - 1 }), n: fc.integer({ min: 0, max: 12 }) }) },
  );

function drive(ops: StoreOp[]) {
  const clock = new FakeClock(T0);
  const st = memStorage();
  const store = createGameStore({ clock, storage: st.adapter }, newEnvelope(T0));
  const stageUps: number[] = [];
  store.subscribe((_s, events: SimEvent[]) => {
    for (const e of events) if (e.type === 'stageUp') stageUps.push(e.stage);
  });
  for (const op of ops) {
    switch (op.t) {
      case 'wait': clock.advance(op.ms); break;
      case 'tick': store.tick(); break;
      case 'resume': store.resumeWithBriefing(); break;
      case 'feed': store.dispatch({ type: 'feed', ratio: op.ratio, flour: op.flour }); break;
      case 'split': store.dispatch({ type: 'split' }); break;
      case 'mature': store.devMatureActive(); break;
      case 'unlock': store.devUnlockRecipes(); break;
      case 'complete': store.devCompleteCollection(); break;
      case 'rename': store.renameActive(op.name); break;
      case 'add': store.addStarter(op.name); break;
      case 'switch': { const s = store.getEnvelope().starters; store.switchStarter(s[op.i % s.length].id); break; }
      case 'pantry': store.grantPantry(op.g, op.q ? { activity: 0.5, acidity: 30, flour: 'rye' } : undefined); break;
      case 'grant': store.grantIngredient(INGREDIENTS[op.i].id, op.n); break;
    }
  }
  return { store, st, stageUps, clock };
}

describe('저장 왕복 · 원장 불변 (store 주도, I39 · I42 · I38)', () => {
  it('store를 굴려 저장→읽기하면 envelope가 그대로 돌아오고, 통 미러·불변이 유지된다 [P8 · a16828f · 68eb7f3 · I39 · I38]', () => {
    fc.assert(
      fc.property(fc.array(storeOpArb(safeName), { maxLength: 25 }), (ops) => {
        const { store, st } = drive(ops);
        expect(store.saveNow()).toBe(true);
        const env = store.getEnvelope();
        assertEnvInvariants(env);
        const back = validateAndClamp(migrate(JSON.parse(st.primary()!)));
        expect(back).toEqual(rt(env));
      }),
      cfg(60),
    );
  });

  it('savedAt은 시계를 되돌려도 줄지 않고 매 저장마다 늘어난다 [P8 · a16828f · I42]', () => {
    fc.assert(
      fc.property(fc.array(fc.integer({ min: -3 * DAY, max: 3 * DAY }), { minLength: 1, maxLength: 20 }), (jumps) => {
        const clock = new FakeClock(T0);
        const st = memStorage();
        const store = createGameStore({ clock, storage: st.adapter }, newEnvelope(T0));
        let last = store.getEnvelope().savedAt;
        for (const j of jumps) {
          clock.advance(j);
          store.saveNow();
          const at = store.getEnvelope().savedAt;
          expect(at).toBeGreaterThan(last);
          last = at;
        }
      }),
      cfg(80),
    );
  });

  // C1 반례(2026-12-05 고침): renameActive('abcdefghijk lmn') 가 'abcdefghijk '를 저장하고 load 뒤 'abcdefghijk' 로 바뀌었다.
  it('이름 규칙 왕복: 12자 절단이 공백에서 끝나도 저장→읽기 값이 같다 [P8 · 7eb0389 · I48 · C1]', () => {
    const { store, st } = drive([{ t: 'mature' }, { t: 'rename', name: 'abcdefghijk lmn' }]);
    store.saveNow();
    const back = validateAndClamp(migrate(JSON.parse(st.primary()!)))!;
    expect(back.starters[0].name).toBe(store.getActiveStarter().name);
  });
});

// ════════════════════════════════════════════════════════════════════════════
describe('P11 승급 큐 · 승급 이벤트 (7eb0389 T8-01 · 887195c A3-05 · 97ebfbc · 68eb7f3)', () => {
  it('store: 어떤 시각·행동 열에서도 stageUp은 1..houseStage가 각 1번, 오름차순이다(날짜 승급 · 르방 추가·전환 포함) [P11 · 7eb0389 · 68eb7f3 · I43 · T8-01]', () => {
    fc.assert(
      fc.property(fc.array(storeOpArb(safeName), { maxLength: 30 }), (ops) => {
        const { store, stageUps } = drive(ops);
        const hs = store.getHouseStage();
        expect(stageUps).toEqual(Array.from({ length: hs }, (_, i) => i + 1));
      }),
      cfg(150),
    );
  });

  it('createStageQueue: 덮임·복귀 중엔 연출 0번, 풀리면 쌓인 것을 정확히 한 번·도착 순서대로 [P11 · 887195c · I-A3-05]', () => {
    type QOp =
      | { t: 'offer'; ups: number[] }
      | { t: 'resume'; ups: number[] } // 앱 계약: during 안에서 offer, 끝나면 곧바로 flush
      | { t: 'cover' }
      | { t: 'uncover' } // 천을 걷는 순간 drain
      | { t: 'flush' };
    const ups = fc.array(fc.integer({ min: 1, max: 5 }), { minLength: 1, maxLength: 3 });
    const qop = fc.oneof(
      fc.record({ t: fc.constant<'offer'>('offer'), ups }),
      fc.record({ t: fc.constant<'resume'>('resume'), ups }),
      fc.record({ t: fc.constant<'cover'>('cover') }),
      fc.record({ t: fc.constant<'uncover'>('uncover') }),
      fc.record({ t: fc.constant<'flush'>('flush') }),
    ) as fc.Arbitrary<QOp>;
    fc.assert(
      fc.property(fc.array(qop, { maxLength: 40 }), (ops) => {
        let covered = false;
        const calls: number[][] = [];
        const q = createStageQueue<number>((u) => calls.push(u), () => covered);
        const arrived: number[] = [];
        for (const op of ops) {
          const n = calls.length;
          if (op.t === 'offer') {
            arrived.push(...op.ups);
            q.offer(op.ups);
            expect(calls.length).toBe(covered ? n : n + 1); // 덮임 중엔 0번, 아니면 바로 1번
          } else if (op.t === 'resume') {
            arrived.push(...op.ups);
            q.during(() => q.offer(op.ups));
            expect(calls.length).toBe(n); // 복귀 중엔 0번
            q.flush();
            expect(calls.length).toBe(covered ? n : n + 1); // 덮였으면 남고, 아니면 한 번에
          } else if (op.t === 'cover') covered = true;
          else if (op.t === 'uncover') {
            covered = false;
            q.drain();
            expect(q.size()).toBe(0);
          } else {
            q.flush();
            expect(calls.length).toBe(n); // 이 모델에서 flush는 resume 뒤에만 쓰이므로 큐가 비었거나 덮여 있다
          }
        }
        covered = false;
        q.drain();
        expect(q.size()).toBe(0);
        expect(calls.flat()).toEqual(arrived); // 누락·중복 없음, 도착 순서 보존
      }),
      cfg(300),
    );
  });

  // 반례(2026-12-05 고침, A3-05 「천 덮기 → 브리핑 → 승급」 순서): during(() => offer([1])) 뒤 flush 전에 offer([2]) →
  //   [[2]] 다음 [[1]] 로 새 승급이 앞질렀다. 브리핑 카드가 열린 동안 tick 승급이 이 틈에 든다(app.ts:642~654).
  //   지금 offer 는 큐가 비어 있지 않으면 뒤에 쌓는다.
  it('createStageQueue: 큐에 남은 승급이 있으면 새 승급이 앞지르지 못한다 [P11 · 887195c · A3-05]', () => {
    const op = fc.oneof(
      fc.record({ t: fc.constant<'offer'>('offer'), n: fc.integer({ min: 1, max: 5 }) }),
      fc.record({ t: fc.constant<'during'>('during'), n: fc.integer({ min: 1, max: 5 }) }), // flush 없이 끝나는 복귀
    );
    fc.assert(
      fc.property(fc.array(op, { maxLength: 8 }), (ops) => {
        const calls: number[] = [];
        const q = createStageQueue<number>((u) => calls.push(...u), () => false);
        const arrived: number[] = [];
        for (const o of ops) {
          arrived.push(o.n);
          if (o.t === 'offer') q.offer([o.n]);
          else q.during(() => q.offer([o.n]));
        }
        q.flush();
        expect(calls).toEqual(arrived);
      }),
      { ...cfg(100), examples: [[[{ t: 'during', n: 1 }, { t: 'offer', n: 2 }]]] as any },
    );
  });

  it('cheersOf: 승급·가루 보상만 도착 순서로 싣고 from을 그대로 넘긴다 [P11 · 97ebfbc · 887195c]', () => {
    const ev = fc.oneof(
      fc.integer({ min: 1, max: 5 }).map((stage): SimEvent => ({ type: 'stageUp', stage })),
      fc.integer({ min: 1, max: 99 }).map((amount): SimEvent => ({ type: 'flourEarned', amount })),
      fc.constantFrom<SimEvent>({ type: 'moved', to: 'room' }, { type: 'moldBlocked' }, { type: 'labeled' }),
    );
    fc.assert(
      fc.property(fc.array(ev, { maxLength: 12 }), fc.integer({ min: 0, max: 4 }), (events, from) => {
        const out = cheersOf(events, from);
        const want: Cheer[] = events.flatMap((e): Cheer[] => (e.type === 'stageUp' ? [{ stage: e.stage, from }] : e.type === 'flourEarned' ? [{ flour: e.amount }] : []));
        expect(out).toEqual(want);
      }),
      cfg(100),
    );
  });
});
