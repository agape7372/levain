// 레시피 데이터·해금·판정 — 정본: docs/GDD.md §6
import type { BakeGrade, BakeWhy, CollectionEntry, Flour, RecipeDef, SimState } from './types';
import {
  BAKE_ACTIVITY_W, BAKE_SOUR_W, BAKE_WEIGHTS_BY_RECIPE, FLOUR_AFFINITY_BONUS, GRADE_BEST, GRADE_GOOD,
} from './constants';
import { clamp, stageOf } from './derive';

/** 감점 기울기: 관대 0.015 / 보통 0.025 / 엄격 0.04 (선호 범위 밖 산미 1당) */
const LENIENT = 0.015;
const NORMAL = 0.025;
const STRICT = 0.04;

export const RECIPES: readonly RecipeDef[] = [
  // discard — 판정 없음, "마지막 급여 후 1회"
  // 팬케이크 1단계(2026-11-17, 이전 판 2단계) — 첫 굽기를 5일차에서 3일차로 당긴다
  { id: 'pancake', kind: 'discard', cost: 0, stage: 1, sourRange: null, slope: 0 },
  { id: 'cracker', kind: 'discard', cost: 0, stage: 2, sourRange: null, slope: 0 },
  { id: 'scone', kind: 'discard', cost: 0, stage: 3, sourRange: null, slope: 0 },
  // 빵 — 보관 통 그램(cost) 소모 + 판정. cost는 통에서 나간다(르방이의 mass가 아니다)
  { id: 'flatbread', kind: 'bread', cost: 30, stage: 3, sourRange: [0, 60], slope: LENIENT },
  { id: 'focaccia', kind: 'bread', cost: 50, stage: 3, sourRange: [0, 40], slope: LENIENT },
  { id: 'loaf', kind: 'bread', cost: 80, stage: 4, sourRange: [0, 30], slope: NORMAL },
  { id: 'baguette', kind: 'bread', cost: 60, stage: 4, sourRange: [10, 35], slope: STRICT },
  { id: 'campagne', kind: 'bread', cost: 100, stage: 4, sourRange: [15, 45], slope: STRICT },
  // 호밀빵 = 시큼의 구원 — 방치돼 시어진 르방이 오히려 적기 (실제 호밀 사워도우)
  { id: 'rye', kind: 'bread', cost: 80, stage: 5, sourRange: [40, 75], slope: NORMAL, flourAffinity: 'rye' },
  { id: 'wholewheat', kind: 'bread', cost: 120, stage: 5, sourRange: [20, 50], slope: STRICT, flourAffinity: 'wholewheat' },
];

/** 통의 반죽을 쓰는 첫 빵이 열리는 단계 — 떼기 권유(홈·관찰 카드·한창때 알림)의 기준. ui/format이 다시 내보낸다 */
export const FIRST_BREAD_STAGE = Math.min(...RECIPES.filter((r) => r.kind === 'bread').map((r) => r.stage));

export const recipeById = (id: string): RecipeDef | undefined => RECIPES.find((r) => r.id === id);

/** 산미 적합도 0~1 — 선호 범위 안 1.0, 벗어난 만큼 기울기 감점. flour 일치 시 가산 (§7-2) */
export function sourFit(recipe: RecipeDef, acidity: number, flour?: Flour): number {
  if (!recipe.sourRange) return 1;
  const [lo, hi] = recipe.sourRange;
  const dist = acidity < lo ? lo - acidity : acidity > hi ? acidity - hi : 0;
  const bonus = recipe.flourAffinity !== undefined && recipe.flourAffinity === flour ? FLOUR_AFFINITY_BONUS : 0;
  return clamp(1 - recipe.slope * dist + bonus, 0, 1);
}

/** 판정 점수 = 0.6×activity + 0.4×산미적합도 (GDD §6-2). 호밀빵만 0.3/0.7 (BAKE_WEIGHTS_BY_RECIPE) */
export function bakeScore(recipe: RecipeDef, activity: number, acidity: number, flour?: Flour): number {
  const [wa, ws] = BAKE_WEIGHTS_BY_RECIPE[recipe.id] ?? [BAKE_ACTIVITY_W, BAKE_SOUR_W];
  return wa * activity + ws * sourFit(recipe, acidity, flour);
}

/**
 * 최고가 아니면 어느 쪽이 더 깎였나 — 결과 화면이 「다음엔 이렇게」를 한 줄로 말한다(2026-12-19, AI 디렉터식 맞춤 귀띔).
 * 감점 = 가중치 × (1 − 축 점수). 같으면 부풀기(손댈 길이 더 분명하다). 최고면 null.
 */
export function bakeWhy(recipe: RecipeDef, activity: number, acidity: number, flour?: Flour): BakeWhy | null {
  if (gradeOf(bakeScore(recipe, activity, acidity, flour)) === 'best') return null;
  const [wa, ws] = BAKE_WEIGHTS_BY_RECIPE[recipe.id] ?? [BAKE_ACTIVITY_W, BAKE_SOUR_W];
  if (wa * (1 - activity) >= ws * (1 - sourFit(recipe, acidity, flour))) return 'rise';
  return recipe.sourRange && acidity > recipe.sourRange[1] ? 'sour' : 'mild';
}

export function gradeOf(score: number): BakeGrade {
  // 1e-9 여유 — 0.6×0.95 + 0.4×0.7 같은 경계 점수가 0.8499999…로 내려앉아 한 등급 떨어지지 않게
  if (score + 1e-9 >= GRADE_BEST) return 'best';
  if (score + 1e-9 >= GRADE_GOOD) return 'good';
  return 'flat'; // "조금 납작해요. 그래도 맛있어요" — 실패 없음
}

const GRADE_ORDER: Record<BakeGrade, number> = { flat: 0, good: 1, best: 2 };
export const betterGrade = (a: BakeGrade | null, b: BakeGrade): BakeGrade =>
  a !== null && GRADE_ORDER[a] >= GRADE_ORDER[b] ? a : b;

/**
 * 솜씨 — 빵 베이스마다 도감의 그 베이스 키 + 변형 키(`<base>--…`)를 통틀은 최고 등급 (GDD §6-5, 2026-11-17).
 * good = good 이상인 종 수, best = best인 종 수, total = 빵 베이스 수. 도감 파생이라 새 저장 키가 없다.
 */
export function breadSkill(collection: Record<string, CollectionEntry>):
  { good: number; best: number; total: number } {
  let good = 0;
  let best = 0;
  let total = 0;
  for (const r of RECIPES) {
    if (r.kind !== 'bread') continue;
    total += 1;
    let top: BakeGrade | null = null;
    for (const [k, e] of Object.entries(collection)) {
      if (e.bestGrade && (k === r.id || k.startsWith(`${r.id}--`))) top = betterGrade(top, e.bestGrade);
    }
    if (top === 'good' || top === 'best') good += 1;
    if (top === 'best') best += 1;
  }
  return { good, best, total };
}

/**
 * 굽기 게이트: 단계만. 그램 원가는 보관 통(집 소유·전역)에서 나가므로 sim이 모른다 —
 * 통 잔량 게이트는 store(gameStore.doDispatch) 소관이다. 이 분리 덕에 굽기는 르방이의
 * mass를 아예 건드리지 않고, "어떤 액션도 르방이를 죽일 수 없다"가 더 단단해진다 (GDD §6-2).
 *
 * houseStage (GDD §6-2 개정 2026-09-05) = 집 최고 성장 단계(economy.stageMax). 통이 집 것이면
 * 해금도 집 것이다 — 어린 르방으로 넘겼다고 성숙 르방이 채운 통으로 굽던 빵이 잠기지 않는다.
 * sim은 집을 모르므로(순수) 숫자로만 받는다. 기본값 0 = 활성 르방 단독 판정(기존 동작).
 */
export function canBakeBread(state: SimState, recipe: RecipeDef, now: number, houseStage = 0):
  'ok' | 'stage' {
  if (Math.max(stageOf(state, now), houseStage) < recipe.stage) return 'stage';
  return 'ok';
}

/** discard 게이트: 단계(집 기준 — canBakeBread 주석) + 마지막 급여 후 1회 쿨다운 */
export function canBakeDiscard(state: SimState, recipe: RecipeDef, now: number, houseStage = 0):
  'ok' | 'stage' | 'cooldown' {
  if (Math.max(stageOf(state, now), houseStage) < recipe.stage) return 'stage';
  if (state.lastDiscardBakeAt !== null && state.lastDiscardBakeAt >= state.lastFedAt) return 'cooldown';
  return 'ok';
}
