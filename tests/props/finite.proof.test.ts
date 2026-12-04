// 유한 정의역 전수 검사 — 정본 입력: INVARIANTS.md B절 F1~F9.
// ★전수 = 이 정의역에 대한 증명. 무작위 표본이 아니라 정의역 전체를 for 로 돈다(반례 하나 = 증명 실패).
// 각 describe 의 「정의역 크기」는 for 가 실제로 도는 원소 수이고, 시험이 그 수를 단언해 정의역이 조용히 줄어드는 것도 막는다.
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import {
  initialState, deriveSnapshot, activityAt, boundariesH, rateMult, splitGateH, gradeOf,
  RATIOS, TEMP_MULT, FLOUR_TIME_MULT, STAGES, RECIPES, FIRST_BREAD_STAGE, COMPATIBILITY, INGREDIENTS, variantIdOf, ruleByVariantId, playableRules,
  HOUR, SEED_G, SPLIT_MIN_G, FRIDGE_STAGE, FLAKE_STAGE, FLOUR_STAGE, LABEL_STAGE, AD_SLOT_DAILY, AD_TOTAL_DAILY, AD_SESSION_CAP,
  INGREDIENT_FLOUR_COST, FLOUR_PER_INGREDIENT, NOTIFY_MAX_PER_DAY,
} from '../../src/sim';
import type { SimState } from '../../src/sim';
import {
  INITIAL_MASS, MASS_MAX, STAGE_FILL_FACTOR, BAKE_WEIGHTS_BY_RECIPE, BAKE_ACTIVITY_W, BAKE_SOUR_W, GRADE_BEST, GRADE_GOOD, SMELL_BANDS,
  NOTIFY_SLOT_FEED, NOTIFY_SLOT_DORMANT, NOTIFY_SLOT_MOLD, NOTIFY_SLOT_PEAK, NOTIFY_SLOT_SOUR, NOTIFY_SLOT_STAGE, NOTIFY_SLOT_FIRSTWEEK, NOTIFY_SLOT_FRIDGE,
  FILL_MIN, FILL_MAX, ACID_MAX,
} from '../../src/sim/constants';
import { RATIO_KEYS, FLOUR_KEYS, LOC_KEYS, T0 } from './gen';

const wallFor = (s: SimState, h: number): number => s.locAnchorAt + Math.max(0, h * HOUR - s.effBaseMs) / rateMult(s);

describe('F1 · F3 · F2 — 비율 3종', () => {
  it('F1 boundariesH 가 3비율 모두 latent<peakStart<peakEnd<hungry<sour<hooch<dormant<moldSpot<moldSpread<moldDead 엄격 증가 [정의역 3 = RATIOS · I10 · cee447f]', () => {
    expect(RATIO_KEYS).toHaveLength(3);
    for (const ratio of RATIO_KEYS) {
      const b = boundariesH({ ...initialState(T0), feedRatio: ratio });
      const seq = [b.latent, b.peakStart, b.peakEnd, b.hungry, b.sour, b.hooch, b.dormant, b.moldSpot, b.moldSpread, b.moldDead];
      expect(seq[0], ratio).toBeGreaterThan(0);
      for (let i = 1; i < seq.length; i++) expect(seq[i], `${ratio}[${i}]`).toBeGreaterThan(seq[i - 1]);
    }
  });

  it('F2 INITIAL_MASS === RATIOS["1:1:1"].mass === initialState.mass (massRatio 1 로 시작) [정의역 1 · I7]', () => {
    expect(INITIAL_MASS).toBe(RATIOS['1:1:1'].mass);
    expect(initialState(T0).mass).toBe(INITIAL_MASS);
  });

  it('F3 모든 비율: mass − SEED_G ≥ SPLIT_MIN_G · mass ≤ MASS_MAX · 떼기 게이트 ≤ min(6h, peakStartH) [정의역 3 · I12 · 7eb0389]', () => {
    for (const ratio of RATIO_KEYS) {
      const r = RATIOS[ratio];
      expect(r.mass - SEED_G, ratio).toBeGreaterThanOrEqual(SPLIT_MIN_G);
      expect(r.mass, ratio).toBeLessThanOrEqual(MASS_MAX);
      const gate = splitGateH({ feedRatio: ratio });
      expect(gate).toBeLessThanOrEqual(6);
      expect(gate).toBeLessThanOrEqual(r.peakStartH);
    }
  });
});

describe('F4 — 성장 단계 표', () => {
  it('STAGES cycles·days 엄격 증가 · STAGE_FILL_FACTOR 길이 · 모든 단계 참조가 [0, 마지막] [정의역 = STAGES 6 + 단계 상수 4 + RATIOS 3 + RECIPES 10 = 23]', () => {
    const last = STAGES.length - 1;
    expect(STAGES).toHaveLength(6);
    for (let i = 1; i < STAGES.length; i++) {
      expect(STAGES[i].cycles, `cycles[${i}]`).toBeGreaterThan(STAGES[i - 1].cycles);
      expect(STAGES[i].days, `days[${i}]`).toBeGreaterThan(STAGES[i - 1].days);
    }
    expect(STAGE_FILL_FACTOR).toHaveLength(STAGES.length);
    for (const st of [FRIDGE_STAGE, FLAKE_STAGE, FLOUR_STAGE, LABEL_STAGE]) { expect(st).toBeGreaterThanOrEqual(0); expect(st).toBeLessThanOrEqual(last); }
    for (const ratio of RATIO_KEYS) { expect(RATIOS[ratio].stage).toBeGreaterThanOrEqual(0); expect(RATIOS[ratio].stage).toBeLessThanOrEqual(last); }
    expect(RECIPES).toHaveLength(10);
    for (const r of RECIPES) { expect(r.stage, r.id).toBeGreaterThanOrEqual(0); expect(r.stage, r.id).toBeLessThanOrEqual(last); }
  });
});

describe('F5 — 레시피 10종', () => {
  it('id 유일 · `--` 미포함(변형 키 접두 충돌 방지) · discard ⇒ cost 0 ∧ sourRange null · bread ⇒ cost>0 ∧ lo<hi · 가중 합 1 · 가중 키는 실제 레시피 · FIRST_BREAD_STAGE [정의역 10 · 7eb0389]', () => {
    expect(new Set(RECIPES.map((r) => r.id)).size).toBe(RECIPES.length);
    for (const r of RECIPES) {
      expect(r.id.includes('--'), r.id).toBe(false);
      if (r.kind === 'discard') { expect(r.cost, r.id).toBe(0); expect(r.sourRange, r.id).toBeNull(); } else {
        expect(r.cost, r.id).toBeGreaterThan(0);
        expect(r.sourRange, r.id).not.toBeNull();
        expect(r.sourRange![0], r.id).toBeLessThan(r.sourRange![1]);
      }
    }
    const ids = new Set(RECIPES.map((r) => r.id));
    for (const [id, [wa, ws]] of Object.entries(BAKE_WEIGHTS_BY_RECIPE)) { expect(ids.has(id), id).toBe(true); expect(wa + ws, id).toBeCloseTo(1, 12); }
    expect(BAKE_ACTIVITY_W + BAKE_SOUR_W).toBeCloseTo(1, 12);
    expect(FIRST_BREAD_STAGE).toBe(Math.min(...RECIPES.filter((r) => r.kind === 'bread').map((r) => r.stage)));
  });
});

describe('F6 — 호환표 COMPATIBILITY 200행', () => {
  it('variantId 유일 · baseRecipeId ∈ RECIPES · form ∈ 그 재료의 forms · ruleByVariantId 전단사 [정의역 200 · 4703612 · I51]', () => {
    expect(COMPATIBILITY).toHaveLength(200);
    const ids = new Set(RECIPES.map((r) => r.id));
    const forms = new Map(INGREDIENTS.map((g) => [g.id, g.forms as readonly string[]]));
    const seen = new Set<string>();
    for (const r of COMPATIBILITY) {
      const v = variantIdOf(r);
      expect(seen.has(v), v).toBe(false);
      seen.add(v);
      expect(ids.has(r.baseRecipeId), v).toBe(true);
      expect(forms.get(r.ingredientId), v).toBeDefined();
      expect(forms.get(r.ingredientId)!.includes(r.form), v).toBe(true);
      expect(ruleByVariantId(v), v).toBe(r);
    }
    expect(INGREDIENTS).toHaveLength(30);
    expect(playableRules()).toHaveLength(160);
  });
});

describe('F7 · F8 · F9 — 상수 표', () => {
  it('F7 알림 슬롯 id 8개 서로 다름(1~8) · copyKey 10종이 platform COPY_KEYS 에 전부 있다 [정의역 8 + 10]', () => {
    const ids = [NOTIFY_SLOT_FEED, NOTIFY_SLOT_DORMANT, NOTIFY_SLOT_MOLD, NOTIFY_SLOT_PEAK, NOTIFY_SLOT_SOUR, NOTIFY_SLOT_STAGE, NOTIFY_SLOT_FIRSTWEEK, NOTIFY_SLOT_FRIDGE];
    expect([...ids].sort((a, b) => a - b)).toEqual([1, 2, 3, 4, 5, 6, 7, 8]);
    // COPY_KEYS 는 Set<string> 이라 TS 가 누락을 못 잡는다 — 소스 선언을 읽어 10종을 센다
    const src = readFileSync(new URL('../../src/platform/notifications.ts', import.meta.url), 'utf8');
    const decl = /const COPY_KEYS[\s\S]*?\]\);/.exec(src)?.[0] ?? '';
    const keys = ['feedTime', 'fridgeWeek', 'dormant', 'reviveSecond', 'moldWarn', 'peak', 'peakSplit', 'sour', 'stageUp', 'firstWeek'];
    for (const k of keys) expect(decl.includes(`'${k}'`), k).toBe(true);
    expect(NOTIFY_MAX_PER_DAY).toBe(2);
  });

  it('F8 AD_SLOT_DAILY 각 값 ≤ AD_TOTAL_DAILY · AD_SESSION_CAP ≤ AD_TOTAL_DAILY [정의역 AD 슬롯 1 + 상수 1]', () => {
    for (const [slot, n] of Object.entries(AD_SLOT_DAILY)) expect(n, slot).toBeLessThanOrEqual(AD_TOTAL_DAILY);
    expect(AD_SESSION_CAP).toBeLessThanOrEqual(AD_TOTAL_DAILY);
  });

  it('F9 SMELL_BANDS 한계 오름차순 · GRADE_BEST > GRADE_GOOD · 재료 사고팔기 무한 회전 차단(구매가 > 교환가) [정의역 5 + 2 + 1]', () => {
    expect(SMELL_BANDS).toHaveLength(5);
    for (let i = 1; i < SMELL_BANDS.length; i++) expect(SMELL_BANDS[i][0]).toBeGreaterThan(SMELL_BANDS[i - 1][0]);
    expect(GRADE_BEST).toBeGreaterThan(GRADE_GOOD);
    expect(INGREDIENT_FLOUR_COST).toBeGreaterThan(FLOUR_PER_INGREDIENT);
  });
});

describe('F10 — (비율 × 위치 × 밀가루 × 부활) 격자 전수', () => {
  const combos: SimState[] = [];
  for (const feedRatio of RATIO_KEYS) for (const location of LOC_KEYS) for (const flour of FLOUR_KEYS) for (const reviveProgress of [0, 1] as const) {
    combos.push({ ...initialState(T0), feedRatio, location, flour, reviveProgress, mass: RATIOS[feedRatio].mass });
  }

  it('정의역 3×3×3×2 = 54 상태 × 경계 10개 × ±1ms: 배율 > 0 · 경계에서 activity·riseFill·fill 연속 · 곰팡이 ⇔ 사망 · Snapshot 값이 전부 범위 안 [I7 · I8 · I10 · cee447f A2-01·A2-06]', () => {
    expect(combos).toHaveLength(54);
    expect(Object.keys(TEMP_MULT)).toHaveLength(3);
    expect(Object.keys(FLOUR_TIME_MULT)).toHaveLength(3);
    let points = 0;
    for (const s of combos) {
      const m = rateMult(s);
      expect(m > 0 && Number.isFinite(m)).toBe(true);
      const hs = Object.values(boundariesH(s));
      expect(hs).toHaveLength(10);
      for (const h of hs) {
        const w = wallFor(s, h);
        const lo = deriveSnapshot(s, w - 1);
        const hi = deriveSnapshot(s, w + 1);
        const tag = `${s.feedRatio}/${s.location}/${s.flour}/r${s.reviveProgress}@${h}h`;
        expect(Math.abs(activityAt(s, w + 1) - activityAt(s, w - 1)), tag).toBeLessThan(2e-6);
        expect(Math.abs(hi.riseFill - lo.riseFill), tag).toBeLessThan(5e-6);
        expect(Math.abs(hi.fill - lo.fill), tag).toBeLessThan(5e-6);
        for (const n of [lo, deriveSnapshot(s, w), hi]) {
          points += 1;
          expect(n.moldStage === 'dead', tag).toBe(n.phase === 'moldy');
          for (const k of ['activity', 'hunger', 'sourness', 'dormancy', 'hooch', 'mold01', 'massRatio'] as const) {
            expect(n[k] >= 0 && n[k] <= 1, `${tag} ${k}=${n[k]}`).toBe(true);
          }
          expect(n.fill >= FILL_MIN && n.fill <= FILL_MAX, tag).toBe(true);
        }
      }
    }
    expect(points).toBe(54 * 10 * 3);
    expect(ACID_MAX).toBe(100);
  });
});

describe('F11 — 등급 경계 격자', () => {
  it('정의역 (activity k/100) × (적합도 j/100) = 101×101 × 가중 2종(0.6/0.4 · 호밀 0.3/0.7) = 20,402: 부동소수 점수의 등급 == 정수 산술의 등급 [P6 · 7eb0389 · I21]', () => {
    const rank = (g: string): number => (g === 'best' ? 2 : g === 'good' ? 1 : 0);
    const weights: Array<[number, number, number, number]> = [[BAKE_ACTIVITY_W, BAKE_SOUR_W, 60, 40], [...BAKE_WEIGHTS_BY_RECIPE.rye, 30, 70] as [number, number, number, number]];
    let n = 0;
    for (const [wa, ws, ia, is] of weights) {
      for (let k = 0; k <= 100; k++) for (let j = 0; j <= 100; j++) {
        n += 1;
        const exact = ia * k + is * j; // 점수 × 10000 (정수)
        const want = exact >= 8500 ? 'best' : exact >= 5500 ? 'good' : 'flat';
        expect(gradeOf(wa * (k / 100) + ws * (j / 100)), `w${wa} a${k} f${j}`).toBe(want);
        expect(rank(want)).toBeGreaterThanOrEqual(0);
      }
    }
    expect(n).toBe(20_402);
  });
});
