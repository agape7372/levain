// 순수 sim 층 속성 시험 (fast-check) — 정본 입력: BUGS.md P1~P6 · INVARIANTS.md I1~I35.
// 각 it 제목 끝 = 지키는 [속성 ID · 버그 커밋 · 불변 ID]. 고정 seed(20261205)라 결정적이고, 반례가 나오면 `it.fails` + 바로 위 주석.
// 부동소수 비교는 상대 오차 1e-9(near). 생성기·상수 범위는 tests/props/gen.ts.
import { describe, it, expect } from 'vitest';
import fc from 'fast-check';
import {
  advance, applyAction, reanchor, initialState, deriveSnapshot, deriveBriefing, activityAt, phaseAt, stageOf, boundariesH, moldStageAt,
  effSinceFeedMs, rateMult, splitGateH, canBakeBread, canBakeDiscard, recipeById, RECIPES, STAGES, gradeOf, bakeScore, sourFit,
  lotsSum, pantryQualityOf, pickDough, consumeLots, trimOldest, pushLot, adCountsToday, adRemaining, canWatchAd, recordAdGrant,
  HOUR, DAY, RATIOS, SEED_G, SPLIT_MIN_G, REWIND_TOLERANCE_MS, REVIVE_GAP_H, FLOUR_STAGE, PANTRY_LOT_MAX, PANTRY_LEGACY_ACTIVITY,
  PANTRY_LEGACY_ACIDITY, AD_SLOT_DAILY, AD_TOTAL_DAILY,
} from '../../src/sim';
import type { BakeGrade, BriefingKey, Phase, PantryLot, SimState } from '../../src/sim';
import { smoothstep, smoothstepInv } from '../../src/sim/derive';
import {
  ACID_MAX, MASS_MAX, FILL_MIN, FILL_MAX, FILL_PEAK_RISE, FAKE_RISE_FACTOR, STAGE_FILL_FACTOR, REVIVE_ACTIVITY_MULT, INITIAL_MASS,
  FLAKE_MATURITY_KEEP, BRIEFING_PEAKED_ACTIVITY, BRIEFING_HOOCH_VISIBLE, BRIEFING_MIN_ABSENCE_H, MATURITY_MIN_GAP_H, GRADE_BEST, GRADE_GOOD,
  BAKE_ACTIVITY_W, BAKE_SOUR_W, BAKE_WEIGHTS_BY_RECIPE,
} from '../../src/sim/constants';
import {
  T0, run, near, arbState, arbStateNow, arbU, nowOf, arbFlour, arbRatio, arbLoc, arbAction, arbSteps, arbSeed, effH,
} from './gen';

const BREADS = RECIPES.filter((r) => r.kind === 'bread');
const arbBread = fc.constantFrom(...BREADS);
const PHASE_RANK: Record<Phase, number> = { active: 0, hungry: 1, sour: 2, dormant: 3, moldy: 4 };
const GRADE_RANK: Record<BakeGrade, number> = { flat: 0, good: 1, best: 2 };
const MIN = 60_000;

const wallFor = (s: SimState, h: number): number => s.locAnchorAt + Math.max(0, h * HOUR - s.effBaseMs) / rateMult(s);
const stamps = (s: SimState): number[] => [
  s.createdAt, s.lastFedAt, s.lastSimulatedAt, s.locAnchorAt,
  ...(s.lastDiscardBakeAt === null ? [] : [s.lastDiscardBakeAt]),
  ...(s.flake === null ? [] : [s.flake.madeAt]),
];

describe('P1 시계 — advance / reanchor', () => {
  it('재정박 뒤 모든 타임스탬프 ≤ now · 간격·유효경과 보존 [P1 · 7eb0389 · 378cb68 · I5]', () => {
    run(fc.property(arbState, fc.integer({ min: REWIND_TOLERANCE_MS + 1, max: 90 * DAY }), (s, back) => {
      const now = s.lastSimulatedAt - back;
      const r = advance(s, now);
      const before = stamps(s);
      const after = stamps(r);
      expect(after.length).toBe(before.length);
      for (let i = 0; i < before.length; i++) {
        expect(after[i]).toBeLessThanOrEqual(now);
        expect(before[i] - after[i]).toBe(back); // 같은 delta — 간격 보존
      }
      expect(r.lastSimulatedAt).toBe(now);
      expect(r.acidity).toBe(s.acidity); // 역행은 산미를 건드리지 않는다
      expect(near(effSinceFeedMs(r, now), effSinceFeedMs(s, s.lastSimulatedAt))).toBe(true);
      expect(advance(r, now)).toEqual(r); // 재호출 멱등
    }));
  });

  it('시각 필드(…At)는 전부 reanchor 대상 — 새 필드 누락 감지 [P1 · 378cb68 · I5]', () => {
    const s = { ...initialState(T0), lastDiscardBakeAt: T0, flake: { madeAt: T0, maturity: 3 } };
    const D = 123_456;
    const r = reanchor(s, D);
    const atKeys = Object.keys(s).filter((k) => /At$/.test(k)) as Array<keyof SimState>;
    expect(atKeys.length).toBeGreaterThanOrEqual(5);
    for (const k of atKeys) expect(r[k], String(k)).toBe((s[k] as number) - D);
    expect(r.flake?.madeAt).toBe(T0 - D);
    // 시각이 아닌 필드는 그대로
    expect({ ...r, createdAt: 0, lastFedAt: 0, lastSimulatedAt: 0, locAnchorAt: 0, lastDiscardBakeAt: 0, flake: null })
      .toEqual({ ...s, createdAt: 0, lastFedAt: 0, lastSimulatedAt: 0, locAnchorAt: 0, lastDiscardBakeAt: 0, flake: null });
  });

  it('NaN·±Infinity 는 입력 객체 그대로(상태 불변) [P1 · 7eb0389 · I4]', () => {
    run(fc.property(arbState, fc.constantFrom(NaN, Infinity, -Infinity), (s, bad) => {
      expect(advance(s, bad)).toBe(s);
    }));
  });

  it('허용 오차 5분 안 역행은 상태 불변 [P1 · 378cb68 · I6]', () => {
    run(fc.property(arbState, fc.integer({ min: 0, max: REWIND_TOLERANCE_MS }), (s, back) => {
      expect(advance(s, s.lastSimulatedAt - back)).toBe(s);
    }));
  });

  it('임의·비균등 분할 등가: advance(…advance(s,t1)…,t2) ≈ advance(s,t2) [P1 · cee447f · I1]', () => {
    run(fc.property(arbState, fc.array(fc.integer({ min: 0, max: 90 * DAY }), { minLength: 1, maxLength: 6 }), (s, offs) => {
      const cuts = [...offs].sort((a, b) => a - b).map((o) => T0 + o);
      const t2 = cuts[cuts.length - 1];
      const once = advance(s, t2);
      let c = s;
      for (const t of cuts) c = advance(c, t);
      expect(near(c.acidity, once.acidity)).toBe(true);
      expect(c.lastSimulatedAt).toBe(once.lastSimulatedAt);
      expect({ ...c, acidity: 0 }).toEqual({ ...once, acidity: 0 });
      // 파생 값도 같다 — 산미·활성도·단계
      expect(near(activityAt(c, t2), activityAt(once, t2))).toBe(true);
      expect(stageOf(c, t2)).toBe(stageOf(once, t2));
    }));
  });

  it('멱등 advance(advance(s,n),n) = advance(s,n) [P1 · I2]', () => {
    run(fc.property(arbStateNow, ([s, now]) => {
      const a = advance(s, now);
      expect(advance(a, now)).toEqual(a);
    }));
  });

  it('순행 advance 후 산미 ∈ [이전 값, ACID_MAX] [P1 · I3]', () => {
    run(fc.property(arbStateNow, ([s, now]) => {
      const a = advance(s, now);
      expect(a.acidity).toBeGreaterThanOrEqual(s.acidity);
      expect(a.acidity).toBeLessThanOrEqual(ACID_MAX);
    }));
  });
});

describe('P2 곡선 — 연속성 · 경계 정의', () => {
  it('activity ∈ [0,1] · 유한 [P2 · cee447f · I7]', () => {
    run(fc.property(arbStateNow, ([s, now]) => {
      const a = activityAt(s, now);
      expect(Number.isFinite(a)).toBe(true);
      expect(a).toBeGreaterThanOrEqual(0);
      expect(a).toBeLessThanOrEqual(1);
    }), 300);
  });

  it('상태 전이 경계 ±1ms 에서 activity·riseFill·fill 이 튀지 않는다 (피크 끝·휴면·부활 포함) [P2 · cee447f A2-01·A2-06 · I10]', () => {
    run(fc.property(arbState, (s) => {
      for (const h of Object.values(boundariesH(s))) {
        const w = wallFor(s, h);
        const lo = deriveSnapshot(s, w - 1);
        const hi = deriveSnapshot(s, w + 1);
        expect(Math.abs(activityAt(s, w + 1) - activityAt(s, w - 1)), `activity @${h}h`).toBeLessThan(2e-6);
        expect(Math.abs(hi.riseFill - lo.riseFill), `riseFill @${h}h`).toBeLessThan(5e-6);
        expect(Math.abs(hi.fill - lo.fill), `fill @${h}h`).toBeLessThan(5e-6);
      }
    }), 300);
  });

  it('1분 간격 인접 표본의 activity 변화량 ≤ 립시츠 한계(0.012/분) [P2 · cee447f · I10]', () => {
    // 최대 기울기: 1:1:1 상승 0.85×1.5/3.75h × 최대 배율 1.625(창가·호밀) ≈ 0.0092/분
    run(fc.property(arbStateNow, ([s, now]) => {
      expect(Math.abs(activityAt(s, now + MIN) - activityAt(s, now))).toBeLessThan(0.012);
    }), 300);
  });

  it('날짜 경계(24h·48h 가짜 부풀기·단계 일수)를 지나도 밥 없이 fill 이 안 튄다 [P2 · 9d55b93 · I10 · A2-05]', () => {
    const arbCase = fc.tuple(
      fc.constantFrom({ d: 1, m: 0 }, { d: 2, m: 0 }, ...STAGES.slice(1).map((g) => ({ d: g.days, m: 60 }))),
      arbRatio, arbFlour, fc.integer({ min: 0, max: 13 * HOUR }),
    );
    run(fc.property(arbCase, ([{ d, m }, ratio, flour, off]) => {
      const now = T0 + off;
      const s: SimState = { ...initialState(T0), feedRatio: ratio, flour, mass: RATIOS[ratio].mass, maturity: m, createdAt: now - d * DAY };
      const lo = deriveSnapshot(s, now - 1);
      const hi = deriveSnapshot(s, now + 1);
      expect(Math.abs(hi.fill - lo.fill)).toBeLessThan(5e-6);
      expect(hi.fakeRise).toBe(lo.fakeRise); // 사이클(마지막 밥) 기준이라 now 로 안 뒤집힌다
    }));
  });

  it('브리핑 peaked ⇔ 피크 뒤 activity ≤ 0.5 [P2 · cee447f A2-03 · I28]', () => {
    run(fc.property(arbRatio, arbFlour, arbLoc, fc.integer({ min: 8 * HOUR, max: 60 * DAY }), (ratio, flour, loc, span) => {
      const s: SimState = { ...initialState(T0), feedRatio: ratio, flour, location: loc, mass: RATIOS[ratio].mass };
      const to = T0 + span;
      const a = activityAt(s, to);
      const got = deriveBriefing(s, T0, to).includes('peaked');
      if (effH(s, to) < boundariesH(s).peakEnd) expect(got).toBe(false); // 아직 피크 뒤가 아니다
      else if (a > BRIEFING_PEAKED_ACTIVITY + 1e-6) expect(got).toBe(false);
      else if (a < BRIEFING_PEAKED_ACTIVITY - 1e-6) expect(got).toBe(true);
    }), 300);
  });

  it('브리핑 hoochAppeared ⇔ hooch ≥ BRIEFING_HOOCH_VISIBLE [P2 · cee447f A3-08 · I28]', () => {
    run(fc.property(arbRatio, arbFlour, arbLoc, fc.integer({ min: 8 * HOUR, max: 60 * DAY }), (ratio, flour, loc, span) => {
      const s: SimState = { ...initialState(T0), feedRatio: ratio, flour, location: loc, mass: RATIOS[ratio].mass };
      const to = T0 + span;
      const h = deriveSnapshot(s, to).hooch;
      const got = deriveBriefing(s, T0, to).includes('hoochAppeared');
      if (h < BRIEFING_HOOCH_VISIBLE - 0.01) expect(got).toBe(false);
      if (h > BRIEFING_HOOCH_VISIBLE + 0.01) expect(got).toBe(true);
    }), 300);
  });

  it('fakeRise = 마지막 밥 시점 한 정의(0단계 && 24h ≤ 나이 < 48h), now 무관 · peakFill 이 같은 사이클 계수를 쓴다 [P2 · 9d55b93 R-M1 · I7]', () => {
    run(fc.property(arbState, arbU, arbU, (s, u1, u2) => {
      const a = deriveSnapshot(s, nowOf(s, u1));
      const b = deriveSnapshot(s, nowOf(s, u2));
      const stageAtFeed = stageOf(s, s.lastFedAt);
      const age = s.lastFedAt - s.createdAt;
      const fake = stageAtFeed === 0 && age >= DAY && age < 2 * DAY;
      expect(a.fakeRise).toBe(fake);
      expect(b.fakeRise).toBe(fake);
      expect(a.peakFill).toBe(b.peakFill); // now 로 안 변한다
      const sf = fake ? FAKE_RISE_FACTOR : STAGE_FILL_FACTOR[stageAtFeed];
      const k = s.reviveProgress === 1 ? REVIVE_ACTIVITY_MULT : 1;
      expect(near(a.peakFill, 1 + FILL_PEAK_RISE * sf * k)).toBe(true);
    }));
  });
});

describe('I7 · I8 스냅샷 값 범위 · 곰팡이 ⇔ 사망', () => {
  it('Snapshot 스칼라가 전부 유한이고 정의 범위 안 [I7]', () => {
    run(fc.property(arbStateNow, ([s, now]) => {
      const n = deriveSnapshot(s, now);
      for (const k of ['activity', 'hunger', 'sourness', 'dormancy', 'hooch', 'mold01', 'massRatio'] as const) {
        expect(Number.isFinite(n[k]), k).toBe(true);
        expect(n[k], k).toBeGreaterThanOrEqual(0);
        expect(n[k], k).toBeLessThanOrEqual(1);
      }
      expect(n.fill).toBeGreaterThanOrEqual(FILL_MIN);
      expect(n.fill).toBeLessThanOrEqual(FILL_MAX);
      for (const k of ['riseFill', 'peakFill', 'nextFeedAt', 'peakAt', 'peakEndAt', 'moldDeadAt', 'splitReadyAt', 'effSinceFeedMs'] as const) {
        expect(Number.isFinite(n[k]), k).toBe(true);
      }
      expect(n.stage).toBeGreaterThanOrEqual(0);
      expect(n.stage).toBeLessThan(STAGES.length);
    }), 300);
  });

  it('peakFill ≤ 1 + FILL_PEAK_RISE (가짜 부풀기 아닐 때) [I7a]', () => {
    run(fc.property(arbStateNow, ([s, now]) => {
      const n = deriveSnapshot(s, now);
      fc.pre(!n.fakeRise);
      expect(n.peakFill).toBeLessThanOrEqual(FILL_MAX + 1e-9);
    }));
  });

  // C8 판정: 반례가 아니라 가정이 틀렸다. 가짜 부풀기(sf = FAKE_RISE_FACTOR)에서 peakFill 은 FILL_MAX 를 넘는 게 의도다 —
  // render/renderParams.ts 가 「정상 피크 초과 = 가짜 부풀기」로 읽어 상승을 누르고(FAKE_RISE_DAMP) 최고 수위 자국은 그대로 남긴다(A3-06).
  // 그래서 상한은 FILL_MAX 가 아니라 1 + FILL_PEAK_RISE × FAKE_RISE_FACTOR 다.
  it('peakFill ≤ 1 + FILL_PEAK_RISE × FAKE_RISE_FACTOR, 넘는 것은 가짜 부풀기뿐 [I7a · C8 의도]', () => {
    run(fc.property(arbStateNow, ([s, now]) => {
      const n = deriveSnapshot(s, now);
      expect(n.peakFill).toBeLessThanOrEqual(1 + FILL_PEAK_RISE * FAKE_RISE_FACTOR + 1e-9);
      if (n.peakFill > FILL_MAX + 1e-9) expect(n.fakeRise).toBe(true);
    }));
  });

  it('moldStage==="dead" ⇔ phase==="moldy" (phaseAt·moldStageAt·Snapshot 일치) · 곰팡이 단계면 휴면 이후 [I8]', () => {
    run(fc.property(arbStateNow, ([s, now]) => {
      const phase = phaseAt(s, now);
      const ms = moldStageAt(s, now);
      const n = deriveSnapshot(s, now);
      expect(ms === 'dead').toBe(phase === 'moldy');
      expect(n.moldStage).toBe(ms);
      expect(n.phase).toBe(phase);
      if (phase === 'moldy') expect(n.mold01).toBe(1);
      if (ms !== 'none') expect(['dormant', 'moldy']).toContain(phase);
    }), 300);
  });

  it('phase 단조 (액션 없음): 활발<배고픔<시큼<휴면<곰팡이 · 부활 중이면 휴면→곰팡이 [I9]', () => {
    run(fc.property(arbState, fc.array(arbU, { minLength: 2, maxLength: 8 }), (s, us) => {
      const times = us.map((u) => nowOf(s, u)).sort((a, b) => a - b);
      const ranks = times.map((t) => PHASE_RANK[phaseAt(s, t)]);
      for (let i = 1; i < ranks.length; i++) expect(ranks[i]).toBeGreaterThanOrEqual(ranks[i - 1]);
      if (s.reviveProgress === 1) for (const r of ranks) expect(r).toBeGreaterThanOrEqual(PHASE_RANK.dormant);
    }));
  });

  it('stage 단조 (액션 없음) · nextStage 정합 [I18]', () => {
    run(fc.property(arbState, fc.array(arbU, { minLength: 2, maxLength: 8 }), (s, us) => {
      const times = us.map((u) => nowOf(s, u)).sort((a, b) => a - b);
      let prev = -1;
      for (const t of times) {
        const n = deriveSnapshot(s, t);
        expect(n.stage).toBeGreaterThanOrEqual(prev);
        expect(n.stage).toBeLessThanOrEqual(STAGES.length - 1);
        expect(n.nextStage === null).toBe(n.stage === STAGES.length - 1);
        if (n.nextStage) expect(n.nextStage.feeds === 0 && n.nextStage.days === 0).toBe(false);
        prev = n.stage;
      }
    }));
  });

  it('예측 시각 순서 splitReadyAt ≤ peakAt ≤ peakEndAt ≤ nextFeedAt ≤ moldDeadAt, 그 시각의 유효경과 = 경계 [I11]', () => {
    run(fc.property(arbStateNow, ([s, now]) => {
      const n = deriveSnapshot(s, now);
      expect(n.splitReadyAt).toBeLessThanOrEqual(n.peakAt);
      expect(n.peakAt).toBeLessThanOrEqual(n.peakEndAt);
      expect(n.peakEndAt).toBeLessThanOrEqual(n.nextFeedAt);
      expect(n.nextFeedAt).toBeLessThanOrEqual(n.moldDeadAt);
      const b = boundariesH(s);
      for (const [at, h] of [[n.peakAt, b.peakStart], [n.nextFeedAt, b.hungry], [n.moldDeadAt, b.moldDead]] as const) {
        if (s.effBaseMs < h * HOUR) expect(near(effSinceFeedMs(s, at), h * HOUR)).toBe(true);
      }
    }));
  });
});

describe('P3 스냅샷 ↔ 액션 게이트 일치', () => {
  const splitOk = (s: SimState, now: number): boolean => applyAction(s, { type: 'split' }, now).events[0]?.type === 'split';

  it('canSplit ⇔ split 성공 (살아있는 르방) [P3 · 7eb0389 T8-03 · I12]', () => {
    run(fc.property(arbStateNow, ([s, now]) => {
      fc.pre(phaseAt(s, now) !== 'moldy');
      expect(deriveSnapshot(s, now).canSplit).toBe(splitOk(s, now));
    }), 300);
  });

  // C2 반례(2026-12-05 고침): 곰팡이 사망 · mass ≥ 90 · 유효경과 ≥ 떼기 게이트에서 canSplit=true 인데 split 은 moldBlocked 였다.
  // derive.canSplit 이 phase 를 안 봤다 — 지금은 applyAction 의 곰팡이 차단과 같은 조건을 쓴다.
  it('canSplit ⇔ split 성공 — 곰팡이(moldy) 포함 전체 [P3 · I12 · C2]', () => {
    run(fc.property(arbStateNow, ([s, now]) => {
      expect(deriveSnapshot(s, now).canSplit).toBe(splitOk(s, now));
    }), 300);
  });

  it('canSplit ⇒ 유효경과 ≥ 떼기 게이트 · 게이트 ≤ min(6h, peakStartH) [P3 · 7eb0389 T8-03 · I12]', () => {
    run(fc.property(arbStateNow, ([s, now]) => {
      const gate = splitGateH(s);
      expect(gate).toBeLessThanOrEqual(MATURITY_MIN_GAP_H);
      expect(gate).toBeLessThanOrEqual(RATIOS[s.feedRatio].peakStartH);
      const n = deriveSnapshot(s, now);
      if (n.canSplit) {
        expect(n.effSinceFeedMs).toBeGreaterThanOrEqual(gate * HOUR);
        expect(n.mass - SEED_G).toBeGreaterThanOrEqual(SPLIT_MIN_G);
      }
    }));
  });

  it('splitReadyAt 에서 canSplit 전이 (질량이 충분하면 직전 false → 직후 true) [P3 · 9d55b93 R-M1 · I12]', () => {
    run(fc.property(arbState, (s) => {
      fc.pre(s.mass - SEED_G >= SPLIT_MIN_G && s.effBaseMs < splitGateH(s) * HOUR);
      const w = deriveSnapshot(s, s.lastSimulatedAt).splitReadyAt;
      expect(deriveSnapshot(s, Math.floor(w) - 1).canSplit).toBe(false);
      expect(deriveSnapshot(s, Math.ceil(w) + 1).canSplit).toBe(true);
    }));
  });

  it('discardReady ⇔ canBakeDiscard 쿨다운 항 [P3 · 7eb0389 · I22]', () => {
    const pancake = recipeById('pancake')!;
    run(fc.property(arbStateNow, ([s, now]) => {
      expect(deriveSnapshot(s, now).discardReady).toBe(canBakeDiscard(s, pancake, now, STAGES.length - 1) === 'ok');
    }));
  });

  it('canBakeBread/Discard 단계 게이트 ⇔ max(성장 단계, 집 단계) < 레시피 단계 [I22]', () => {
    run(fc.property(arbStateNow, fc.integer({ min: 0, max: STAGES.length - 1 }), fc.constantFrom(...RECIPES), ([s, now], house, r) => {
      const blocked = Math.max(stageOf(s, now), house) < r.stage;
      if (r.kind === 'bread') expect(canBakeBread(s, r, now, house) === 'stage').toBe(blocked);
      else expect(canBakeDiscard(s, r, now, house) === 'stage').toBe(blocked);
    }));
  });
});

describe('P4 반복 행동 이득 없음', () => {
  const arbFeedOps = fc.array(
    fc.tuple(fc.oneof({ weight: 3, arbitrary: fc.integer({ min: 0, max: 30 * MIN }) }, { weight: 1, arbitrary: fc.integer({ min: 0, max: 20 * HOUR }) }), arbRatio, arbFlour),
    { maxLength: 60, size: 'max' },
  );
  const matureSeed: SimState = { ...initialState(T0), maturity: 60, createdAt: T0 - 60 * DAY };

  it('연타 급여: counted·maturity 적립 ≤ 1 + 총 시간/MATURITY_MIN_GAP_H, 급여 1번에 maturity +1 이하 [P4 · 7eb0389 T1-01 · I17]', () => {
    run(fc.property(arbFeedOps, (ops) => {
      let s = matureSeed;
      let t = T0;
      let counted = 0;
      let gained = 0;
      for (const [gap, ratio, flour] of ops) {
        t += gap;
        const adv = advance(s, t);
        const before = adv.maturity;
        const res = applyAction(adv, { type: 'feed', ratio, flour }, t);
        for (const e of res.events) if (e.type === 'fed') { if (e.counted) counted += 1; if (e.maturityGained) gained += 1; }
        expect(res.state.maturity - before).toBeLessThanOrEqual(1);
        s = res.state;
      }
      // 유효 배율 ≤ 1.25(실온·호밀)라 벽시계 6h/1.25 = 4.8h 간격이 한계 — 첫 급여도 생성 뒤 유효 6h 가 필요
      const cap = Math.floor((t - T0) * 1.25 / (MATURITY_MIN_GAP_H * HOUR));
      expect(counted).toBeLessThanOrEqual(cap);
      expect(gained).toBeLessThanOrEqual(counted);
      expect(s.maturity).toBe(matureSeed.maturity + gained);
    }));
  });

  it('부활 창(REVIVE_GAP_H 미만)에서 이른 2회차 급여·떼기를 반복해도 통(mass)이 첫 1회분 이하 [P4 · 7eb0389 T1-03 · I17]', () => {
    const dormantSeed: SimState = { ...matureSeed, lastFedAt: T0, locAnchorAt: T0, lastSimulatedAt: T0 };
    // 의식 창(1회차 급여 후 8h) 안의 임의 시각들 — 배율 1.0(백미 실온)이라 7.9h < REVIVE_GAP_H
    const arbOps = fc.array(
      fc.tuple(fc.integer({ min: 0, max: 7.9 * HOUR }), fc.constantFrom<'feed' | 'split'>('feed', 'split'), arbRatio),
      { minLength: 1, maxLength: 12, size: 'max' },
    ).map((ops) => [...ops].sort((a, b) => a[0] - b[0]));
    run(fc.property(arbRatio, arbOps, (first, ops) => {
      // 1:1:1 실온 휴면(120h) → 1회차 급여 = 의식 시작(mass 가 가득 찬다)
      let t = T0 + 130 * HOUR;
      let s = advance(dormantSeed, t);
      expect(phaseAt(s, t)).toBe('dormant');
      const started = applyAction(s, { type: 'feed', ratio: first }, t);
      expect(started.events[0].type).toBe('reviveStarted');
      s = started.state;
      const lastFed = s.lastFedAt;
      let split = 0;
      for (const [elapsed, kind, ratio] of ops) {
        t = lastFed + elapsed;
        s = advance(s, t);
        expect(elapsed * rateMult(s)).toBeLessThan(REVIVE_GAP_H * HOUR); // 의식 창 안
        const r = kind === 'feed' ? applyAction(s, { type: 'feed', ratio }, t) : applyAction(s, { type: 'split' }, t);
        for (const e of r.events) if (e.type === 'split') split += e.amount;
        s = r.state;
      }
      expect(split).toBeLessThanOrEqual(RATIOS[first].mass - SEED_G);
      expect(s.reviveProgress).toBe(1); // 이른 2회차는 의식을 끝내지 못한다
    }));
  });

  it('4단계 전에는 feed 로 밀가루를 못 바꾼다(API 우회 포함) [P4 · 7eb0389 · I19]', () => {
    run(fc.property(arbStateNow.map(([s, now]): [SimState, number] => [{ ...s, maturity: Math.min(s.maturity, FLOUR_STAGE * 5) }, now]), arbRatio, arbFlour, ([s, now], ratio, flour) => {
      fc.pre(stageOf(s, now) < FLOUR_STAGE);
      expect(applyAction(s, { type: 'feed', ratio, flour }, now).state.flour).toBe(s.flour);
    }));
  });

  it('discard 굽기 counted 는 벽시계 6h 간격 — 밥↔팬케이크 반복으로 미션을 못 올린다 [P4 · 7eb0389 T1-02 · I17]', () => {
    const arbOps = fc.array(
      fc.tuple(fc.oneof({ weight: 3, arbitrary: fc.integer({ min: 0, max: HOUR }) }, { weight: 1, arbitrary: fc.integer({ min: 0, max: 20 * HOUR }) }), fc.constantFrom<'feed' | 'bake'>('feed', 'bake', 'bake')),
      { maxLength: 60, size: 'max' },
    );
    run(fc.property(arbOps, (ops) => {
      let s = { ...initialState(T0), maturity: 60, createdAt: T0 - 60 * DAY };
      let t = T0;
      let counted = 0;
      for (const [gap, kind] of ops) {
        t += gap;
        s = advance(s, t);
        const r = kind === 'feed'
          ? applyAction(s, { type: 'feed', ratio: '1:1:1' }, t)
          : applyAction(s, { type: 'bakeDiscard', recipeId: 'pancake', houseStage: STAGES.length - 1 }, t);
        for (const e of r.events) if (e.type === 'bakedDiscard' && e.counted) counted += 1;
        s = r.state;
      }
      expect(counted).toBeLessThanOrEqual(1 + Math.floor((t - T0) / (MATURITY_MIN_GAP_H * HOUR)));
    }));
  });
});

describe('액션 열(G1) — 범위·타임스탬프·차단·회계', () => {
  const BLOCKED = new Set(['ratioLocked', 'locationLocked', 'needRoom', 'splitBlocked', 'bakeBlocked', 'moldBlocked', 'flakeBlocked']);

  it('어떤 액션 열이든 mass·산미·타임스탬프 범위 유지, 막힌 액션은 같은 참조, 적립 게이트·급여 리셋·위치 회계 보존 [I13·I14·I15·I17·I19·I20 · 7eb0389]', () => {
    run(fc.property(arbSeed, arbSteps(20), (seed, steps) => {
      let s = seed;
      let t = T0;
      let prevStage = stageOf(s, t);
      let prevMat = s.maturity;
      for (const [gap, action] of steps) {
        t += gap;
        const adv = advance(s, t);
        const { state: ns, events } = applyAction(adv, action, t);
        const types = events.map((e) => e.type);

        if (types.some((ty) => BLOCKED.has(ty))) expect(ns).toBe(adv); // I15

        expect(ns.mass).toBeGreaterThanOrEqual(SEED_G); // I13
        expect(ns.mass).toBeLessThanOrEqual(MASS_MAX);
        expect(ns.mass).toBeLessThanOrEqual(RATIOS[ns.feedRatio].mass);
        expect(ns.acidity).toBeGreaterThanOrEqual(0); // I14
        expect(ns.acidity).toBeLessThanOrEqual(ACID_MAX);
        expect(Number.isInteger(ns.maturity) && ns.maturity >= 0).toBe(true);
        for (const x of stamps(ns)) expect(x).toBeLessThanOrEqual(ns.lastSimulatedAt); // 시각은 전부 ≤ lastSimulatedAt
        expect(ns.createdAt).toBeLessThanOrEqual(ns.lastFedAt);
        expect(ns.lastFedAt).toBeLessThanOrEqual(ns.locAnchorAt);

        const dm = ns.maturity - adv.maturity; // I17
        for (const e of events) {
          if (e.type !== 'fed') continue;
          expect(e.counted).toBe(effH(adv, t) >= MATURITY_MIN_GAP_H);
          if (e.maturityGained) {
            expect(effH(adv, t)).toBeGreaterThanOrEqual(MATURITY_MIN_GAP_H);
            expect(['active', 'hungry']).toContain(phaseAt(adv, t));
          }
        }
        if (action.type !== 'restoreFlake') {
          expect(dm).toBeLessThanOrEqual(1);
          expect(dm === 1).toBe(events.some((e) => e.type === 'fed' && e.maturityGained));
        }

        if (action.type === 'feed' && (types.includes('fed') || types.includes('reviveStarted'))) { // I19
          expect(ns.lastFedAt).toBe(t);
          expect(ns.locAnchorAt).toBe(t);
          expect(ns.effBaseMs).toBe(0);
          expect(ns.feedRatio).toBe(action.ratio);
          expect(ns.mass).toBe(RATIOS[action.ratio].mass);
          expect(ns.flour).toBe(stageOf(adv, t) < FLOUR_STAGE ? adv.flour : (action.flour ?? adv.flour));
        }
        if (action.type === 'setLocation' && types.includes('moved')) { // I20
          expect(ns.location).toBe(action.to);
          expect(near(effSinceFeedMs(ns, t), effSinceFeedMs(adv, t))).toBe(true);
        }

        // C9 — 단계·maturity 단조는 restoreFlake·discardStarter 를 뺀 조건부 속성이다
        if (types.includes('starterDiscarded') || types.includes('flakeRestored')) {
          prevStage = stageOf(ns, t);
          prevMat = ns.maturity;
        } else {
          expect(stageOf(ns, t)).toBeGreaterThanOrEqual(prevStage);
          expect(ns.maturity).toBeGreaterThanOrEqual(prevMat);
          prevStage = stageOf(ns, t);
          prevMat = ns.maturity;
        }
        s = ns;
      }
    }), 150);
  });

  it('곰팡이(moldy)면 폐기·복원 외 모든 액션이 moldBlocked + 상태 불변, 폐기·복원은 종결 규칙대로 [I16 · I8]', () => {
    run(fc.property(arbState, fc.integer({ min: 0, max: 20 * DAY }), arbAction, (s, extra, action) => {
      const now = wallFor(s, boundariesH(s).moldDead) + 1 + extra;
      expect(phaseAt(s, now)).toBe('moldy');
      const r = applyAction(s, action, now);
      if (action.type === 'discardStarter') {
        expect(r.events).toEqual([{ type: 'starterDiscarded' }]);
        expect(r.state).toEqual({ ...initialState(now), flake: s.flake });
      } else if (action.type === 'restoreFlake') {
        if (s.flake === null) { expect(r.state).toBe(s); expect(r.events).toEqual([]); } else {
          expect(r.events).toEqual([{ type: 'flakeRestored' }]);
          expect(r.state).toMatchObject({
            reviveProgress: 1, location: 'room', flour: 'white', feedRatio: '1:1:1', mass: INITIAL_MASS, acidity: 0, flake: null,
            maturity: Math.floor(s.flake.maturity * FLAKE_MATURITY_KEEP), createdAt: s.createdAt, lastFedAt: now,
          });
        }
      } else {
        expect(r.events).toEqual([{ type: 'moldBlocked' }]);
        expect(r.state).toBe(s);
      }
    }), 300);
  });

  it('살아있는 르방은 폐기할 수 없다 [I16]', () => {
    run(fc.property(arbStateNow, ([s, now]) => {
      fc.pre(phaseAt(s, now) !== 'moldy');
      const r = applyAction(s, { type: 'discardStarter' }, now);
      expect(r.state).toBe(s);
      expect(r.events).toEqual([]);
    }));
  });
});

describe('P6 등급 판정 · 굽기 점수', () => {
  it('gradeOf 는 점수에 단조 (flat ≤ good ≤ best) [P6 · 7eb0389 · I21]', () => {
    run(fc.property(fc.double({ min: -0.5, max: 1.5, noNaN: true }), fc.double({ min: -0.5, max: 1.5, noNaN: true }), (a, b) => {
      const [lo, hi] = a <= b ? [a, b] : [b, a];
      expect(GRADE_RANK[gradeOf(lo)]).toBeLessThanOrEqual(GRADE_RANK[gradeOf(hi)]);
    }), 400);
  });

  it('0.85·0.55 경계 ± 1e-10 에서 등급이 안 흔들리고, ± 1e-8 아래는 한 칸 내려간다 [P6 · 7eb0389 · I21]', () => {
    run(fc.property(fc.double({ min: -1e-10, max: 1e-10, noNaN: true }), (d) => {
      expect(gradeOf(GRADE_BEST + d)).toBe('best');
      expect(gradeOf(GRADE_GOOD + d)).toBe('good');
    }), 400);
    expect(gradeOf(GRADE_BEST - 1e-8)).toBe('good');
    expect(gradeOf(GRADE_GOOD - 1e-8)).toBe('flat');
  });

  it('bakeScore ∈ [0,1], activity·산미 적합도에 비감소, 비호밀은 0.6/0.4 · 호밀은 BAKE_WEIGHTS 가중 [P6 · 7eb0389 · I21]', () => {
    run(fc.property(arbBread, arbFlour, fc.double({ min: 0, max: 1, noNaN: true }), fc.double({ min: 0, max: 1, noNaN: true }), fc.double({ min: 0, max: ACID_MAX, noNaN: true }), (r, flour, a1, a2, acid) => {
      const [lo, hi] = a1 <= a2 ? [a1, a2] : [a2, a1];
      const fit = sourFit(r, acid, flour);
      expect(fit).toBeGreaterThanOrEqual(0);
      expect(fit).toBeLessThanOrEqual(1);
      expect(bakeScore(r, lo, acid, flour)).toBeLessThanOrEqual(bakeScore(r, hi, acid, flour) + 1e-12);
      const sc = bakeScore(r, hi, acid, flour);
      expect(sc).toBeGreaterThanOrEqual(0);
      expect(sc).toBeLessThanOrEqual(1 + 1e-12);
      const [wa, ws] = BAKE_WEIGHTS_BY_RECIPE[r.id] ?? [BAKE_ACTIVITY_W, BAKE_SOUR_W];
      expect(near(sc, wa * hi + ws * fit)).toBe(true);
      if (r.id !== 'rye') expect([wa, ws]).toEqual([0.6, 0.4]);
    }), 300);
  });

  it('sourFit 은 선호 범위에서 멀어질수록 비증가 [P6 · I21]', () => {
    run(fc.property(arbBread, arbFlour, fc.double({ min: 0, max: ACID_MAX, noNaN: true }), fc.double({ min: 0, max: ACID_MAX, noNaN: true }), (r, flour, x, y) => {
      const [lo, hi] = r.sourRange!;
      const [a, b] = x <= y ? [x, y] : [y, x];
      if (b <= lo) expect(sourFit(r, a, flour)).toBeLessThanOrEqual(sourFit(r, b, flour) + 1e-12); // 아래쪽: 가까울수록 높다
      if (a >= hi) expect(sourFit(r, a, flour)).toBeGreaterThanOrEqual(sourFit(r, b, flour) - 1e-12); // 위쪽
      if (x >= lo && x <= hi) expect(sourFit(r, x)).toBe(1);
    }));
  });

  it('레거시 로트(0.8 · 25)는 선호 범위 빵 best · 호밀빵 good [P6 · 68eb7f3]', () => {
    for (const r of BREADS) {
      const [lo, hi] = r.sourRange!;
      const g = gradeOf(bakeScore(r, PANTRY_LEGACY_ACTIVITY, PANTRY_LEGACY_ACIDITY, 'white'));
      if (r.id === 'rye') expect(g, r.id).toBe('good');
      else if (lo <= PANTRY_LEGACY_ACIDITY && PANTRY_LEGACY_ACIDITY <= hi) expect(g, r.id).toBe('best');
    }
  });
});

describe('I28 브리핑 · I29 smoothstepInv', () => {
  const KEYS: BriefingKey[] = ['peaked', 'becameHungry', 'becameSour', 'hoochAppeared', 'wentDormant', 'moldSpotted', 'moldSpread', 'moldDied'];

  it('키는 정준 순서의 부분수열·중복 없음, 짧은 부재·역행은 [], 부활 중엔 곰팡이만, to 를 늘리면 접두 확장 [I28]', () => {
    run(fc.property(arbState, fc.integer({ min: 0, max: 5 * DAY }), arbU, fc.integer({ min: 0, max: 5 * DAY }), (s, off, u, extra) => {
      const from = T0 + off;
      const to = nowOf(s, u) + off - 2 * HOUR; // from 보다 이를 수도 있다(역행) · 8h 미만 부재도 섞인다
      const keys = deriveBriefing(s, from, to);
      if (from >= to || to - from < BRIEFING_MIN_ABSENCE_H * HOUR) expect(keys).toEqual([]);
      const idx = keys.map((k) => KEYS.indexOf(k));
      for (let i = 1; i < idx.length; i++) expect(idx[i]).toBeGreaterThan(idx[i - 1]);
      if (s.reviveProgress === 1) for (const k of keys) expect(k.startsWith('mold')).toBe(true);
      const longer = deriveBriefing(s, from, to + extra);
      expect(longer.slice(0, keys.length)).toEqual(keys);
    }));
  });

  it('smoothstep(e0,e1, smoothstepInv(e0,e1,s)) ≈ s [I29]', () => {
    run(fc.property(fc.double({ min: 0, max: 500, noNaN: true }), fc.double({ min: 0.01, max: 500, noNaN: true }), fc.double({ min: 0, max: 1, noNaN: true }), (e0, w, sv) => {
      expect(Math.abs(smoothstep(e0, e0 + w, smoothstepInv(e0, e0 + w, sv)) - sv)).toBeLessThan(1e-9);
    }), 300);
  });
});

describe('P5 보관 통 로트 대수', () => {
  const arbRawLot = fc.record({
    g: fc.integer({ min: -5, max: 2000 }),
    act: fc.double({ min: 0, max: 1, noNaN: true }),
    acid: fc.double({ min: 0, max: ACID_MAX, noNaN: true }),
    flour: arbFlour,
  });
  // 원장은 pushLot 로만 자란다 — 실제 도달 가능한 로트열
  const arbLots = fc.array(arbRawLot, { maxLength: 40, size: 'max' }).map((raw) => raw.reduce<PantryLot[]>((acc, l) => pushLot(acc, l), []));
  const weighted = (lots: readonly PantryLot[]) => ({
    act: lots.reduce((a, l) => a + l.act * l.g, 0),
    acid: lots.reduce((a, l) => a + l.acid * l.g, 0),
  });

  it('pushLot/capLots 는 Σg 보존(g≤0 은 버림)·길이 ≤ PANTRY_LOT_MAX·모든 g>0·가중량 보존 [P5 · 68eb7f3 · 7eb0389 · I31·I32]', () => {
    run(fc.property(fc.array(arbRawLot, { maxLength: 40, size: 'max' }), (raw) => {
      let lots: PantryLot[] = [];
      let sum = 0;
      let act = 0;
      let acid = 0;
      for (const l of raw) {
        lots = pushLot(lots, l);
        if (l.g > 0) { sum += l.g; act += l.act * l.g; acid += l.acid * l.g; }
        expect(lotsSum(lots)).toBe(sum);
        expect(lots.length).toBeLessThanOrEqual(PANTRY_LOT_MAX);
        for (const x of lots) expect(x.g).toBeGreaterThan(0);
      }
      const w = weighted(lots);
      expect(near(w.act, act)).toBe(true);
      expect(near(w.acid, acid)).toBe(true);
    }));
  });

  it('pickDough: Σ taken.g = min(round(cost), Σg) · 인덱스 유일 · g ≤ 로트 g · dough 범위 · 빈 통 null [P5 · bf59c16 · I33]', () => {
    run(fc.property(arbLots, arbBread, fc.integer({ min: -10, max: 4000 }), (lots, recipe, cost) => {
      const p = pickDough(lots, recipe, cost);
      if (lots.length === 0) { expect(p).toBeNull(); return; }
      expect(p).not.toBeNull();
      const need = Math.max(0, Math.round(cost));
      const total = lotsSum(lots);
      if (need === 0) { expect(p!.taken).toEqual([]); expect(p!.dough).toEqual(pantryQualityOf(lots)); } else {
        expect(p!.taken.reduce((a, t) => a + t.g, 0)).toBe(Math.min(need, total));
      }
      expect(new Set(p!.taken.map((t) => t.index)).size).toBe(p!.taken.length);
      for (const t of p!.taken) { expect(t.g).toBeGreaterThan(0); expect(t.g).toBeLessThanOrEqual(lots[t.index].g); }
      expect(p!.dough.activity).toBeGreaterThanOrEqual(0);
      expect(p!.dough.activity).toBeLessThanOrEqual(1);
      expect(p!.dough.acidity).toBeGreaterThanOrEqual(0);
      expect(p!.dough.acidity).toBeLessThanOrEqual(ACID_MAX);
    }));
  });

  it('consumeLots: Σ 가 정확히 Σtaken 만큼 줄고 남은 로트 g>0 · 상대 순서 보존 [P5 · 68eb7f3 · I34]', () => {
    run(fc.property(arbLots, arbBread, fc.integer({ min: 1, max: 4000 }), (lots, recipe, cost) => {
      const p = pickDough(lots, recipe, cost);
      fc.pre(p !== null);
      const out = consumeLots(lots, p!.taken);
      expect(lotsSum(out)).toBe(lotsSum(lots) - p!.taken.reduce((a, t) => a + t.g, 0));
      for (const x of out) expect(x.g).toBeGreaterThan(0);
      // 순서: out 의 각 로트는 원장의 act/acid/flour 가 같은 로트의 부분열
      let i = 0;
      for (const x of out) {
        while (i < lots.length && !(lots[i].act === x.act && lots[i].acid === x.acid && lots[i].flour === x.flour && lots[i].g >= x.g)) i += 1;
        expect(i).toBeLessThan(lots.length);
        i += 1;
      }
    }));
  });

  it('trimOldest: Σ\' = max(0, Σ − max(0,g)) · g≤0 이면 변화 없음 · 남은 g>0 [P5 · 7eb0389 · I35]', () => {
    run(fc.property(arbLots, fc.integer({ min: -50, max: 4000 }), (lots, g) => {
      const out = trimOldest(lots, g);
      expect(lotsSum(out)).toBe(Math.max(0, lotsSum(lots) - Math.max(0, g)));
      if (g <= 0) expect(out).toEqual(lots);
      for (const x of out) expect(x.g).toBeGreaterThan(0);
      expect(out.length).toBeLessThanOrEqual(lots.length);
    }));
  });
});

describe('I30 광고 원장 (sim 순수부)', () => {
  const arbLedger = fc.array(
    fc.record({ slot: fc.constantFrom('delivery', 'x'), at: fc.integer({ min: -10 * DAY, max: 10 * DAY }) }).map((g) => ({ ...g, at: T0 + g.at })),
    { maxLength: 20, size: 'max' },
  );

  it('adRemaining === 0 ⇔ canWatchAd !== "ok", 기록 뒤 오늘 합계 +1 [I30]', () => {
    run(fc.property(arbLedger, fc.integer({ min: -3 * DAY, max: 3 * DAY }), fc.constantFrom('delivery', 'x'), (ledger, off, slot) => {
      const now = T0 + off;
      expect(adRemaining(ledger, now, slot) === 0).toBe(canWatchAd(ledger, now, slot) !== 'ok');
      if (canWatchAd(ledger, now, slot) === 'ok') {
        const after = recordAdGrant(ledger, now, slot);
        expect(adCountsToday(after, now).total).toBe(adCountsToday(ledger, now).total + 1);
      }
    }));
  });

  it('canWatchAd==="ok" 일 때만 쌓으면 하루 합계·슬롯 상한을 넘지 않는다 [I30]', () => {
    run(fc.property(fc.array(fc.integer({ min: 0, max: 6 * HOUR }), { maxLength: 40, size: 'max' }), (gaps) => {
      let ledger: Array<{ slot: string; at: number }> = [];
      let now = T0;
      for (const g of gaps) {
        now += g;
        if (canWatchAd(ledger, now, 'delivery') === 'ok') ledger = recordAdGrant(ledger, now, 'delivery');
        const c = adCountsToday(ledger, now);
        expect(c.total).toBeLessThanOrEqual(AD_TOTAL_DAILY);
        expect(c.bySlot.delivery ?? 0).toBeLessThanOrEqual(AD_SLOT_DAILY.delivery);
      }
    }));
  });
});

