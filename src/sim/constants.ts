// 밸런스 상수 전부 이 파일 한 곳 — 수치 근거는 docs/GDD.md §3 (실제 르방 리듬)
import type { ClothId, FeedRatio, Flour, Location } from './types';

export const HOUR = 3_600_000;
export const DAY = 24 * HOUR;

/** 온도 배율 — 모든 수치의 뿌리. 배고픔 14h ÷ 0.08 ≈ 7.3일 = 냉장 주 1회 */
export const TEMP_MULT: Record<Location, number> = {
  room: 1.0,
  window: 1.3,
  fridge: 0.08,
};

export interface RatioDef {
  /** 급여 후 총량 g (씨앗+가루+물) */
  mass: number;
  /** 활성 곡선 시간축 (유효시간 h) */
  latentH: number;
  peakStartH: number;
  peakEndH: number;
  hungryH: number;
  /** 급여 시 산미 희석 배수 */
  dilute: number;
  /** 해금 성장 단계 */
  stage: number;
}

/** 1:5:5는 씨앗 40g(실제 고배율 관행) — 40+200+200=440 ≤ 병 상한 480 */
export const RATIOS: Record<FeedRatio, RatioDef> = {
  '1:1:1': { mass: 180, latentH: 0.75, peakStartH: 4.5, peakEndH: 6, hungryH: 14, dilute: 0.55, stage: 0 },
  '1:2:2': { mass: 300, latentH: 0.75, peakStartH: 7, peakEndH: 9, hungryH: 20, dilute: 0.4, stage: 3 },
  '1:5:5': { mass: 440, latentH: 1.0, peakStartH: 10, peakEndH: 12, hungryH: 30, dilute: 0.3, stage: 4 },
};

/**
 * 밀가루 종류 발효 배율 (확장기획 §7-2 — 통밀·호밀은 발효 가속, ×1.15~1.25는 튜닝 가설,
 * §19-2 "방향 확정 B/C·정량 TO VERIFY"). 산미 적립은 유효시간당이라 자동으로 같이 가속된다.
 * 균일 배율이 유효한 전제: flour는 **급여 시점에만** 바뀐다(effBaseMs=0으로 리셋) —
 * 사이클 중간에 바뀌면 접힌 effBaseMs가 옛 배율을 물고 있어 회계가 깨진다.
 */
export const FLOUR_TIME_MULT: Record<Flour, number> = {
  white: 1.0,
  wholewheat: 1.15,
  rye: 1.25,
};
/** 밀가루 선택(상세 펼치기) 해금 단계 — 성숙 4단계 (§7-1) */
export const FLOUR_STAGE = 4;
/** 레시피 flour 친화 보정 — 일치 시 sourFit 가산 (§7-2 "판정 가산점") */
export const FLOUR_AFFINITY_BONUS = 0.15;

/** 시큼·휴면은 배고픔 시점 기준 오프셋 (1:1:1이면 14h/36h/120h) */
export const SOUR_AFTER_HUNGRY_H = 22;
export const DORMANT_AFTER_HUNGRY_H = 106;
/** hooch(부유액) 시작: 배고픔 +34h (1:1:1이면 급여 후 48h) */
export const HOOCH_AFTER_HUNGRY_H = 34;

/**
 * 곰팡이 — 유일한 진짜 실패. 배고픔 기준 오프셋, 1:1:1 실온이면 급여 후 7일 반점 →
 * 10일 확산 → 14일 사망. 결정론(PRNG 금지) — 재정박이 간격을 보존해 시계 조작으로
 * 회피 불가. 창가는 더 이르고(더위가 곰팡이를 부른다), 냉장은 ≈175일로 밀린다.
 */
export const MOLD_SPOT_AFTER_HUNGRY_H = 154;   // 급여 후 168h = 7일 (휴면 +48h)
export const MOLD_SPREAD_AFTER_HUNGRY_H = 226; // 급여 후 240h = 10일 (휴면 +120h)
export const MOLD_DEAD_AFTER_HUNGRY_H = 322;   // 급여 후 336h = 14일 (휴면 +216h)

/** 건조 플레이크(죽음 보험): 3단계 해금, 활발 상태에서 -20g, 복원 시 maturity ×0.6 */
export const FLAKE_STAGE = 3;
export const FLAKE_COST_G = 20;
export const FLAKE_MATURITY_KEEP = 0.6;

/** 복귀 브리핑 최소 부재(wall-clock h) — 앱 전환 스팸 방지 */
export const BRIEFING_MIN_ABSENCE_H = 8;

/** 산미 누적 (유효시간당) */
export const ACID_RATE = { active: 0.3, hungry: 1.5, sour: 2.5, dormant: 0.5 } as const;
export const ACID_MAX = 100;

/** 냄새 구간 경계 (acidity) */
export const SMELL_BANDS: Array<[number, 'flour' | 'yogurt' | 'vinegar' | 'sharp' | 'acetone']> = [
  [15, 'flour'],
  [35, 'yogurt'],
  [60, 'vinegar'],
  [85, 'sharp'],
  [Infinity, 'acetone'],
];

/** maturity 적립 게이트: 직전 급여에서 유효 6h 이상 + phase가 활발·배고픔 */
export const MATURITY_MIN_GAP_H = 6;

/** 부활 의식: 1회차 급여 후 유효 8h 지나 2회차 급여 */
export const REVIVE_GAP_H = 8;

/** 병·씨앗 */
export const SEED_G = 60;
export const MASS_MAX = 480;
export const INITIAL_MASS = 180;

/**
 * 보관 통 (GDD §6-2) — 떼어낸 르방이 g으로 쌓이고 빵이 여기서 나간다.
 * SPLIT_MIN_G = 최저가 빵(플랫브레드 30g) 기준. 이보다 적으면 뗄 게 못 된다.
 * PANTRY_MAX는 밸런스 캡이 아니라 저장 가드다 — 도달 가능한 캡을 두면
 * "통이 꽉 차서 못 떼요"라는 막다른 상태와 그 문구가 생긴다.
 */
export const SPLIT_MIN_G = 30;
export const PANTRY_MAX = 1_000_000;

/**
 * 통 반죽 품질 레거시 씌움 (GDD §6-2 개정 2026-09-05) — 1.4.x 저장본에는 g만 있고
 * 로트 원장(shared.pantryLots)이 없다. 그 g을 이 품질의 로트 하나로 물질화해 착륙시킨다.
 *
 * 0.8은 "경계에 정확히 세운다"를 포기하고 **경계 위로 올린 값**이다: 0.75면 점수가
 * 0.6×0.75 + 0.4 = 0.85로 GRADE_BEST와 딱 같다. 이 조합은 마침 0.85로 맞아떨어지지만 같은 꼴의
 * 경계 점수가 늘 그렇지는 않다(activity 0.95 · 적합도 0.7은 0.8499999…로 내려앉는다).
 * 부동소수 한 칸에 구세이브 등급이 걸리게 두지 않는다(gradeOf의 1e-9 여유와 별개로).
 * 0.8 → 0.48 + 0.4 = 0.88로 안전하게 best. 호밀빵은 산미 25가 선호 범위(40~75) 밖이라
 * 여전히 good — 구세이브가 공짜 최고 등급을 받지도, 억울하게 납작해지지도 않는다.
 */
export const PANTRY_LEGACY_ACTIVITY = 0.8;
export const PANTRY_LEGACY_ACIDITY = 25;

/**
 * 보관 통 로트 상한 (GDD §6-2). 넘으면 가장 오래된 둘을 g 가중으로 병합한다 —
 * 떼기를 막지 않으면서 저장 크기를 묶는 유일한 방법. 가장 흐릿해진 기억부터 뭉갠다.
 * 12 = 하루 2회 떼기 기준 엿새치. 그 이상 거슬러 올라가는 로트는 이미 평균과 구분되지 않는다.
 */
export const PANTRY_LOT_MAX = 12;

/** 성장 단계 게이트: [요구 사이클, 요구 일수] — max(둘 다 충족) */
export const STAGES: Array<{ cycles: number; days: number }> = [
  { cycles: 0, days: 0 },   // 0 갓 반죽
  { cycles: 3, days: 3 },   // 1 잠잠기
  { cycles: 7, days: 5 },   // 2 첫 기포
  { cycles: 12, days: 8 },  // 3 어린 르방
  { cycles: 21, days: 15 }, // 4 성숙 르방
  { cycles: 45, days: 30 }, // 5 노포
];

/** 냉장 보관 해금 단계 */
export const FRIDGE_STAGE = 3;

/** 이름 짓기 해금 단계 — 5단계(노포) 보상 (GDD §4) */
export const LABEL_STAGE = 5;

/** 무료 르방 슬롯 수 (확장기획 §5-7 — 추가 슬롯은 경제 단계에서) */
export const STARTER_SLOTS_FREE = 3;

/** 굽기 판정 */
export const BAKE_ACTIVITY_W = 0.6;
export const BAKE_SOUR_W = 0.4;
/**
 * 레시피별 판정 가중 [activity, 산미 적합도] — 없으면 위 기본(0.6/0.4).
 * 호밀빵 = 시큼의 구원: 시어진 반죽(하루 1회 24h·호밀 시큼)이 good에 닿게 산미 쪽을 무겁게.
 * 다른 빵 등급은 한 칸도 안 바뀐다(감사 2026-11-12 T1 O5 실측).
 */
export const BAKE_WEIGHTS_BY_RECIPE: Readonly<Record<string, readonly [number, number]>> = {
  rye: [0.3, 0.7],
};
export const GRADE_BEST = 0.85;
/** 0.55 = 하루 2회(12h 간격) 떼기가 good, 배고픔 이후 떼기(≈0.52)는 flat (GDD §6-2 검산) */
export const GRADE_GOOD = 0.55;

/** 띄워보기(float test) 통과 활성도 */
export const FLOAT_OK_ACTIVITY = 0.7;

/** 시계 방어 */
export const REWIND_TOLERANCE_MS = 5 * 60_000; // 5분 이내 역행은 무시(0 경과 취급)
/**
 * (2026-11-19, 감사 A2-04) catch-up 상한을 없앴다 — 산미 적분은 경계 컷 최대 5개의 O(1) 식이라 구간 길이와 비용이 무관하고,
 * 상한은 부활+냉장(0.04/h)·restoreFlake 뒤 냉장에서 쪼개기 등가만 깼다.
 */

/** 부활 의식 중 activity 배율 — activityAt과 peakFill(피크 끝 이후 하강 시작값)이 같은 값을 써야 피크 끝에서 안 튄다 (A2-01) */
export const REVIVE_ACTIVITY_MULT = 0.3;
/** 피크가 끝나 배고픔 경계에 닿았을 때의 activity — 하강 곡선 1 → 이 값 (GDD §3-2). 브리핑 peaked 시각 역산도 같은 값 */
export const ACTIVITY_AT_HUNGRY = 0.2;

/** 브리핑 「한껏 부풀었다가 가라앉았어요」 = 피크 뒤 activity가 이 값 아래로 내려간 시각 (감사 A2-03) */
export const BRIEFING_PEAKED_ACTIVITY = 0.5;
/** 브리핑 「액체가 고였어요」 = hooch(0~1)가 눈에 보이는 이 양에 닿은 시각 (감사 A3-08) */
export const BRIEFING_HOOCH_VISIBLE = 0.3;

/** 알림 */
export const QUIET_START_H = 22; // 로컬 시각 — 클램프 전용
export const QUIET_END_H = 8;
export const NOTIFY_SLOT_FEED = 1;
export const NOTIFY_SLOT_DORMANT = 2;
export const NOTIFY_SLOT_MOLD = 3; // 곰팡이 임박 경고 — 정확히 1건
export const NOTIFY_SLOT_PEAK = 4; // 한창때 — 옵트인. 2026-09-03부터 설정 기본 on
// 확장 슬롯 3종(2026-09-03) — 전부 옵트인(설정 기본 on), 실온·창가 활발 분기에만 존재한다.
export const NOTIFY_SLOT_SOUR = 5;       // 시큼 진입 — 되돌릴 수 있는 상태라 알린다
export const NOTIFY_SLOT_STAGE = 6;      // 사이클은 찼고 일수만 남은 단계 승급 예정 시각
export const NOTIFY_SLOT_FIRSTWEEK = 7;  // 0단계 D2 가짜 부풀기 안내 — 첫 주 튜토리얼(GDD §4)
// 냉장 주간 — 원래 슬롯 1 재사용이었지만 멀티 르방 병합에서 실온 르방의 feedTime에 묻혀 사라졌다(감사 T2-11).
// 한 르방의 플랜에는 여전히 냉장 분기 1건뿐이라 르방당 슬롯 수는 7을 넘지 않는다.
export const NOTIFY_SLOT_FRIDGE = 8;
/** 하루 알림 상한 — GDD §7 "스팸 금지, 하루 최대 2건". 냉장 슬롯(원샷)도 같은 집계에 든다 */
export const NOTIFY_MAX_PER_DAY = 2;

// ── 보상형 광고 (확장기획 §10 — A/B 시작 가설값, 확정 아님) ──────────────────
// 전부 사용자 선택형. 슬롯별 하루 상한 + 전체 하루 상한. 세션 상한(2회)은 저장이 아니라
// 앱 세션 개념이라 platform/ads.ts 모듈 상태가 든다.
export const AD_SLOT_DAILY = {
  delivery: 3, // 재료 배송 — 광고 1회 = 재료 1개 (v1 유일 구현 슬롯)
  // recovery: 1, hint: 1, dryBoost: — §10의 나머지 슬롯은 sim 액션 신설이 필요해 후속 라운드
} as const;
export const AD_TOTAL_DAILY = 5;
export const AD_SESSION_CAP = 2;
export const AD_LEDGER_KEEP_D = 7; // 원장 보존 일수 — 상한 산수엔 오늘치만 필요, 여유 7일

/** 부피(fill) — 급여 시점=1.0 기준 */
export const FILL_MIN = 0.6;
export const FILL_MAX = 1.6;
export const FILL_PEAK_RISE = 0.6;   // 피크에서 1.0 + 0.6×stageFactor
export const FILL_HUNGRY = 0.8;
export const FILL_SOUR = 0.7;
export const FILL_DORMANT = 0.65;

/** 성장 단계별 부피 표현 계수 — 잠잠기(1단계)는 침묵기 억제 */
export const STAGE_FILL_FACTOR = [0.5, 0.3, 1.0, 1.0, 1.0, 1.0];
/** 0단계 D2 가짜 부풀기(실제 현상): 탄생 24~48h 구간의 부피 계수 */
export const FAKE_RISE_FACTOR = 1.2;

/**
 * 무료 경제 (확장기획 §9 — Phase 7). 재화 2종: 재료 + 교환 가루.
 * 유료 젬 없음, 만료 없음, 랜덤 없음 — 원하는 재료를 정가로 산다(도박·불운 배제).
 *
 * 잔액은 **저장하지 않는다** (닫힌 함수 모델, CLAUDE.md 규칙 3):
 * 잔액 = 누적 획득(급여·굽기·성장·도감·교환의 함수) − 누적 사용. 타임스탬프가 없어
 * 시계 조작 면역이고 재정박 목록(규칙 4)에도 들어가지 않는다.
 *
 * 도달 산술(수용 기준 "광고 0으로 전 변형 도달") — 재료 **30종** 확장(2026-08-26) 반영:
 * 변형 **160종** = 재료 160개, 온보딩 선물 1개를 빼면 159 × 12 = **1908 가루**.
 * 일회성 = 성장 5단계 60 + 베이스 레시피 10종 120 = 180. 나머지는 급여·굽기 미션이 메운다.
 * 실측 완주 = 급여 **1231회**(tests/economy.test.ts가 상한 MAX_FEEDS 1601 = 실측×1.3으로 강제).
 * 하루 2회면 ≈ **616일**.
 *
 * ★**상수를 안 건드린 건 사용자 확정이다**(2026-08-26): 페이싱은 그대로 두고 상한만 재측정해 올린다,
 * 가속은 과금이 판다(확장기획 §10 보상형 광고·IAP — **아직 미구현**이라 지금은 파는 가속이 없다).
 * 지난 40→72 확장 때 밟은 선례와 같은 방식.
 *
 * 이전 판: 12종·72종·521회·≈260일. 보관 통(GDD §6-2) 도입은 이 수치를 안 바꿨다 —
 * 사이클당 그램 예산이 그 주기에 굽는 양보다 커서 그램은 병목이 아니고, 병목은 여전히 재료다.
 */
export const INGREDIENT_SOFT_CAP = 9;
/** 재료 1개 → 가루 (자발 교환·소프트캡 초과분 자동 전환 공통 환율) */
export const FLOUR_PER_INGREDIENT = 4;
/** 가루 → 재료 1개 (종류 선택). 교환 환율의 3배 = 중복 정리가 이득이되 무한 회전은 손해 */
export const INGREDIENT_FLOUR_COST = 12;
/** 누적 미션 — 리셋 없음·연속 보너스 없음 (실패 개념 자체가 없다, §9) */
export const MISSION_FEED_STEP = 10;
export const MISSION_BAKE_STEP = 5;
export const MISSION_REWARD_FLOUR = 12;
/** 성장 단계 최초 도달 보상 — **집(계정) 최고 기록** 기준 1회 (새 르방으로 재수령 불가) */
export const STAGE_REWARD_FLOUR = 12;
/** 베이스 레시피 최초 완성 보상 — 도감 기록에서 파생(1종당 1회) */
export const RECIPE_REWARD_FLOUR = 12;
/** 솜씨 보상 (2026-11-17) — 빵 베이스마다(변형 포함 도감 최고 등급) good 이상 1회 · best면 추가 1회 */
export const SKILL_GOOD_FLOUR = 12;
export const SKILL_BEST_FLOUR = 24;

/** 「유난히 잘 나온 판」(변동 보상) — 「최고」로 구운 빵이 이 확률로 특별해진다. 가루 · 해금 없음, 도감에 따로 센다 */
export const SPECIAL_BAKE_CHANCE = 0.2;
/** 천장 — 「최고」인데 특별이 안 나온 굽기가 이만큼 이어지면 다음 「최고」는 반드시 특별(최대 6판에 한 번) */
export const SPECIAL_BAKE_PITY = 5;

// ── 천 덮개 무늬 (경제 싱크 · 2026-12-19) ──
// 앱을 열 때마다 처음 보는 것이 천이다(콜드 스타트 · 오랜 부재 복귀에 덮인다) — 꾸밈이 매번 보이는 자리.
// 값은 가루 단위(12)의 배수. 여섯 장 합 384 = 도감 절반 저장본(F4 · 가루 444)이 거의 다 쓰는 깊이.
/** 상점 진열 순서 — 앞이 싸다 */
export const CLOTH_IDS: readonly ClothId[] = ['linen', 'gingham', 'dot', 'stripe', 'indigo', 'waffle', 'hemp', 'flower', 'bojagi'];
export const CLOTH_PRICE: Record<ClothId, number> = {
  linen: 0, gingham: 36, dot: 40, stripe: 48, indigo: 48, waffle: 56, hemp: 60, flower: 72, bojagi: 120,
};
