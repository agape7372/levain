// 속성 시험 공용 생성기 — 정본 입력: INVARIANTS.md G0(상태)·G1(액션 열). 상수는 src/sim 실제 이름에 묶는다.
// 결정적: 모든 fc.assert는 고정 seed(SEED). 파일 전체 3초 안에 끝나게 numRuns를 낮게 둔다.
import fc from 'fast-check';
import {
  DAY, HOUR, RATIOS, STAGES, TEMP_MULT, FLOUR_TIME_MULT, SEED_G, effSinceFeedMs, initialState, rateMult,
} from '../../src/sim';
import type { Action, FeedRatio, Flour, Location, SimState } from '../../src/sim';
import { ACID_MAX, MASS_MAX } from '../../src/sim/constants';

export const T0 = 1_700_000_000_000;
export const SEED = 20261205;

/** 고정 seed 속성 실행 */
export const run = <Ts>(prop: fc.IRawProperty<Ts>, numRuns = 200): void => {
  fc.assert(prop, { numRuns, seed: SEED });
};

/** 부동소수 상대 오차 1e-9 */
export const near = (a: number, b: number, tol = 1e-9): boolean =>
  Math.abs(a - b) <= tol * Math.max(1, Math.abs(a), Math.abs(b));

export const RATIO_KEYS = Object.keys(RATIOS) as FeedRatio[];
export const FLOUR_KEYS = Object.keys(FLOUR_TIME_MULT) as Flour[];
export const LOC_KEYS = Object.keys(TEMP_MULT) as Location[];

export const arbRatio = fc.constantFrom(...RATIO_KEYS);
export const arbFlour = fc.constantFrom(...FLOUR_KEYS);
export const arbLoc = fc.constantFrom(...LOC_KEYS);

/** G0 — initialState에서 필드를 흩뿌린 상위집합(과대 근사). lastFedAt=locAnchorAt=lastSimulatedAt=T0 */
export const arbState: fc.Arbitrary<SimState> = fc
  .record({
    feedRatio: arbRatio,
    flour: arbFlour,
    location: arbLoc,
    reviveProgress: fc.constantFrom(0 as const, 1 as const),
    maturity: fc.integer({ min: 0, max: 60 }),
    acidity: fc.double({ min: 0, max: ACID_MAX, noNaN: true }),
    mass: fc.integer({ min: SEED_G, max: MASS_MAX }),
    age: fc.integer({ min: 0, max: 60 * DAY }),
    effBaseMs: fc.oneof(fc.constant(0), fc.integer({ min: 0, max: 30 * HOUR })),
    discardAgo: fc.option(fc.integer({ min: 0, max: 48 * HOUR }), { nil: null }),
    flakeAgo: fc.option(fc.integer({ min: 0, max: 20 * DAY }), { nil: null }),
  })
  .map((r): SimState => ({
    ...initialState(T0),
    feedRatio: r.feedRatio,
    flour: r.flour,
    location: r.location,
    reviveProgress: r.reviveProgress,
    maturity: r.maturity,
    acidity: r.acidity,
    mass: r.mass,
    createdAt: T0 - r.age,
    effBaseMs: r.effBaseMs,
    lastDiscardBakeAt: r.discardAgo === null ? null : T0 - r.discardAgo,
    flake: r.flakeAgo === null ? null : { madeAt: T0 - r.flakeAgo, maturity: Math.min(r.maturity, 30) },
  }));

/** 상태의 「한 바퀴」 길이(벽시계 ms) 근사 상한 — 냉장은 배율이 작아 경계가 멀다 */
const spanOf = (s: SimState): number => Math.floor((60 * DAY) / rateMult(s));

/** u ∈ [0,1] → lastSimulatedAt 이후 시각. u² 로 시간 단위(시~일)를 촘촘히 훑는다 */
export const nowOf = (s: SimState, u: number): number => s.lastSimulatedAt + Math.floor(u * u * spanOf(s));

export const arbU = fc.double({ min: 0, max: 1, noNaN: true });

/** (상태, now) 쌍 */
export const arbStateNow = fc.tuple(arbState, arbU).map(([s, u]): [SimState, number] => [s, nowOf(s, u)]);

/** 유효 경과(h) */
export const effH = (s: SimState, now: number): number => effSinceFeedMs(s, now) / HOUR;

// ── G1 — 액션 열 ───────────────────────────────────────────────────────────
const BREAD_IDS = ['flatbread', 'focaccia', 'loaf', 'baguette', 'campagne', 'rye', 'wholewheat'];
const DISCARD_IDS = ['pancake', 'cracker', 'scone'];

export const arbAction: fc.Arbitrary<Action> = fc.oneof(
  { weight: 4, arbitrary: fc.record({ type: fc.constant('feed' as const), ratio: arbRatio, flour: fc.option(arbFlour, { nil: undefined }) }) },
  { weight: 2, arbitrary: fc.record({ type: fc.constant('setLocation' as const), to: arbLoc }) },
  { weight: 2, arbitrary: fc.constant<Action>({ type: 'split' }) },
  { weight: 1, arbitrary: fc.constant<Action>({ type: 'makeFlake' }) },
  { weight: 1, arbitrary: fc.record({ type: fc.constant('bakeDiscard' as const), recipeId: fc.constantFrom(...DISCARD_IDS), houseStage: fc.constant(STAGES.length - 1) }) },
  { weight: 1, arbitrary: fc.record({ type: fc.constant('bake' as const), recipeId: fc.constantFrom(...BREAD_IDS), houseStage: fc.constant(STAGES.length - 1) }) },
  { weight: 1, arbitrary: fc.constant<Action>({ type: 'discardStarter' }) },
  { weight: 1, arbitrary: fc.constant<Action>({ type: 'restoreFlake' }) },
);

/** 시간 증분 — 대부분 반나절 안, 가끔 30h(곰팡이 쪽 도달) */
export const arbGap = fc.oneof({ weight: 3, arbitrary: fc.integer({ min: 0, max: 12 * HOUR }) }, { weight: 1, arbitrary: fc.integer({ min: 0, max: 30 * HOUR }) });

export const arbSteps = (max = 20) => fc.array(fc.tuple(arbGap, arbAction), { maxLength: max, size: 'max' });

/** G1 시작 상태 — 새 르방이지만 성숙·나이를 흩뿌려 단계 게이트(밀가루 4·냉장 3·떼기)를 넘나든다 */
export const arbSeed: fc.Arbitrary<SimState> = fc
  .record({ maturity: fc.integer({ min: 0, max: 60 }), age: fc.integer({ min: 0, max: 40 * DAY }) })
  .map(({ maturity, age }) => ({ ...initialState(T0), maturity, createdAt: T0 - age }));
