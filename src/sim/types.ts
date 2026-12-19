// 르방이 시뮬레이션 타입 — 정본: docs/GDD.md §2·§3
// sim은 순수: three/DOM/Capacitor import 0, Date.now() 호출 0. now는 항상 인자.

export type FeedRatio = '1:1:1' | '1:2:2' | '1:5:5';
/** 밀가루 종류 (§7-2 — v2 신규 축). 급여 시점에만 바뀐다 (constants.FLOUR_TIME_MULT 주석) */
export type Flour = 'white' | 'wholewheat' | 'rye';
export type Location = 'room' | 'window' | 'fridge';
export type Phase = 'active' | 'hungry' | 'sour' | 'dormant' | 'moldy';
export type MoldStage = 'none' | 'spot' | 'spread' | 'dead';
export type SmellBand = 'flour' | 'yogurt' | 'vinegar' | 'sharp' | 'acetone';
export type BakeGrade = 'best' | 'good' | 'flat';
/** 최고가 아닐 때 더 크게 깎인 쪽 — 부풀기 · 이 빵엔 시큼 · 이 빵엔 순함 (recipes.bakeWhy) */
export type BakeWhy = 'rise' | 'sour' | 'mild';

/** 복귀 브리핑 항목 — 부재 중 넘은 경계, 시간순 (briefing.ts) */
export type BriefingKey =
  | 'peaked' | 'becameHungry' | 'hoochAppeared' | 'becameSour'
  | 'wentDormant' | 'moldSpotted' | 'moldSpread' | 'moldDied';

/**
 * 빵 도감 항목 — v2에서 전역(집의 기록)으로 승격돼 sim 밖(SaveEnvelope.shared)에 산다.
 * 타입은 도메인 어휘라 sim에 남긴다. 갱신은 store가 baked/bakedDiscard 이벤트로 수행.
 */
export interface CollectionEntry {
  /** 빵 레시피 최고 등급. discard 레시피는 판정이 없어 null */
  bestGrade: BakeGrade | null;
  count: number;
  firstAt: number;
  /** 처음 구운 르방 id — v1 이월분은 starters[0] (확장기획 §5-4) */
  starterId?: string;
  /** 「유난히 잘 나온 판」 횟수 — 부재 = 0 (store/luck.ts) */
  special?: number;
}

export interface SimState {
  createdAt: number;
  /** 마지막 급여 wall-clock — 표시·유효시간 계산의 원점 */
  lastFedAt: number;
  /** advance()가 마지막으로 반영한 시각 — 시계 역행 방어 기준 */
  lastSimulatedAt: number;
  feedRatio: FeedRatio;
  /** 마지막 급여에 쓴 밀가루 — 발효·산미 가속과 색 톤의 축. 구세이브 키 부재 → white */
  flour: Flour;
  location: Location;
  /**
   * 위치 변경 물리 보존 앵커(회중시계):
   * 유효 경과 = effBaseMs + (now − locAnchorAt) × 온도배율(location).
   * 급여 시 effBaseMs=0·locAnchorAt=now, 위치 변경 시 지금까지의 유효시간을
   * effBaseMs로 접어 넣고 locAnchorAt=now. 과거 구간이 새 배율로 재해석되는 것을 막는다.
   */
  locAnchorAt: number;
  effBaseMs: number;
  /** 산미 누적 0~100 */
  acidity: number;
  /** 건강 급여 사이클 수 — 성장·해금 축 */
  maturity: number;
  /** 병 속 총량 g (60~480). 씨앗 60g은 소모 불가 */
  mass: number;
  /** 부활 의식: 0=정상, 1=휴면 중 1회차 급여 완료(2회차 대기) */
  reviveProgress: 0 | 1;
  /** discard 레시피 "급여당 1회" 쿨다운 — lastFedAt과 비교 */
  lastDiscardBakeAt: number | null;
  /**
   * 건조 플레이크 백업(죽음 보험) 1슬롯 — 말린 시점 maturity 스냅.
   * 곰팡이 사망 후 restoreFlake로 계보를 잇는다. madeAt은 재정박 목록(advance.reanchor).
   */
  flake: { madeAt: number; maturity: number } | null;
}

/**
 * 통에 든 반죽의 품질 — g 가중 평균 (GDD §6-2 개정 2026-09-05: 등급은 화면의 르방이 아니라
 * 통에서 나가는 반죽이 정한다). store가 shared.pantryLots(아래 PantryLot)에서 파생해 bake
 * 액션에 `dough`로 주입한다 — 이번 굽기로 실제 나갈 조각들의 평균이지 통 전체 평균이 아니다.
 * sim은 통을 모르므로(순수) 값으로만 받는다.
 */
export interface DoughQuality {
  /** 뗀 순간들의 activity g 가중 평균 0~1 */
  activity: number;
  /** 뗀 순간들의 acidity g 가중 평균 0~100 */
  acidity: number;
  /** 통에서 g이 가장 많은 밀가루 — flourAffinity 판정용 */
  flour: Flour;
}

/**
 * 보관 통의 로트 한 덩이 — "언제 뗀 반죽인지"를 뭉개지 않고 통째로 기억한다
 * (GDD §6-2 개정 2026-09-05). 저장 위치는 shared.pantryLots, 타입만 도메인 어휘라 여기 산다
 * (CollectionEntry 선례). sim은 통을 모른다 — 이 타입을 읽는 것은 store뿐이다.
 *
 * **타임스탬프가 없는 것이 핵심**이다: 의미를 갖는 건 순서(앞 = 오래된 것)뿐이라
 * 시계 역행 재정박 목록(CLAUDE.md 규칙 4)에 들어가지 않는다. 순서는 "오래된 것 → 최근"이고
 * 동점 타이브레이크·상한 병합 대상을 정하는 데 쓰인다. 굽기가 어느 로트를 쓸지는 순서가 아니라
 * 레시피 적합도가 정한다 — sim/pantry.ts pickDough(그 파일 머리에 이유).
 */
export interface PantryLot {
  /** 이 로트에 남은 그램 — 정수 */
  g: number;
  /** 뗀 순간의 발효 활성도 0~1 */
  act: number;
  /** 뗀 순간의 산미 0~100 */
  acid: number;
  /** 뗀 순간 르방이가 먹고 있던 밀가루 */
  flour: Flour;
}

export type Action =
  | { type: 'feed'; ratio: FeedRatio; flour?: Flour } // flour 생략 = 이전 것 유지
  | { type: 'setLocation'; to: Location }
  // variantId(§8-2) = 도감 기록 키 패스스루 — sim은 해석하지 않는다(재료 sim 무영향).
  // 재료 검증·차감은 store 소관 (gameStore.bakeVariant)
  // houseStage·dough(2026-09-05, GDD §6-2 개정) = **store가 doDispatch에서 주입**하는 집 기준 값.
  // 해금은 집 최고 단계(economy.stageMax), 등급은 통 반죽 품질로 판정한다 — 어느 르방이 화면에
  // 떠 있는지는 굽기와 무관. 부재 = 활성 르방 자기 상태로 판정(후방 호환·기존 테스트 무수정).
  // UI가 직접 채우지 않는다 — store 한 곳(gameStore.doDispatch)만.
  | { type: 'bake'; recipeId: string; variantId?: string; houseStage?: number; dough?: DoughQuality }
  | { type: 'bakeDiscard'; recipeId: string; variantId?: string; houseStage?: number } // variantId 규약은 bake와 동일
  | { type: 'split' }           // 떼어내기 — 씨앗만 남기고 보관 통으로 (GDD §6-2, 적립은 store 소관)
  | { type: 'makeFlake' }       // 얇게 펴 말리기 — 죽음 보험 (3단계 해금, 활발, -20g)
  | { type: 'discardStarter' }  // 곰팡이 확정 후 폐기 — 새 개체 (도감은 전역이라 자동 보존)
  | { type: 'restoreFlake' };   // 곰팡이 확정 후 플레이크 복원 — 같은 계보 (부활 의식 경유)

export type SimEvent =
  // counted = 급여 미션 계수 대상(직전 급여에서 유효 6h↑). maturityGained와 달리 시큼·부활 급여도 센다
  | { type: 'fed'; ratio: FeedRatio; maturityGained: boolean; counted: boolean }
  | { type: 'stageUp'; stage: number }
  | { type: 'reviveStarted' }
  | { type: 'reviveTooSoon' }
  | { type: 'revived' }
  | { type: 'needRoom' }        // 휴면 급여인데 냉장/창가 — UI가 먼저 막지만 백스톱
  | { type: 'ratioLocked'; ratio: FeedRatio }
  | { type: 'moved'; to: Location }
  | { type: 'locationLocked' }  // 냉장 미해금
  // special = 「유난히 잘 나온 판」 — sim이 아니라 store가 붙인다(flourEarned와 같은 선례, store/luck.ts)
  // why = 최고가 아닐 때 더 크게 깎인 쪽(키 부재 = 최고). 결과 화면의 한 줄 이유
  | { type: 'baked'; recipeId: string; grade: BakeGrade; variantId?: string; special?: boolean; why?: BakeWhy }
  // counted = 굽기 미션 계수 대상(직전 discard 굽기에서 벽시계 6h↑, 처음이면 참)
  | { type: 'bakedDiscard'; recipeId: string; variantId?: string; counted: boolean }
  // reason 'pantry' = 보관 통 부족. sim은 통을 모르므로 이 사유만 store가 낸다 (gameStore.doDispatch)
  | { type: 'bakeBlocked'; reason: 'pantry' | 'stage' | 'cooldown' | 'unknownRecipe' | 'ingredient' }
  | { type: 'split'; amount: number }
  | { type: 'splitBlocked'; reason: 'mass' | 'tooSoon' }
  | { type: 'labeled' }
  | { type: 'labelLocked' }
  // 경제(§9) — sim이 아니라 store가 낸다. labeled/labelLocked와 같은 선례:
  // 타입은 도메인 어휘라 여기 살지만 applyAction은 이 이벤트를 만들지 않는다.
  | { type: 'flourEarned'; amount: number }
  | { type: 'flakeMade' }
  | { type: 'flakeBlocked'; reason: 'stage' | 'phase' | 'mass' }
  | { type: 'starterDiscarded' }
  | { type: 'flakeRestored' }
  | { type: 'moldBlocked' }; // 곰팡이 확정 — 폐기·복원 외 전 액션 차단

/** UI·렌더가 읽는 파생 뷰 — deriveSnapshot(state, now)의 반환. 전부 계산값 */
export interface Snapshot {
  phase: Phase;
  /** 발효 활성도 0~1 */
  activity: number;
  /** 배고픔 0~1 (비주얼 구동) */
  hunger: number;
  /** 산미 0~1 (= acidity/100) */
  sourness: number;
  /** 휴면 깊이 0~1 */
  dormancy: number;
  /** 반죽 높이 — 마지막 밥 시점 기준 1.0, 범위 0.6~1.6 (= clamp(riseFill × massRatio)) */
  fill: number;
  /** 질량 무관 부풀기 곡선 — 밥 시점 1.0, 피크 peakFill, 지치면 0.65까지. 렌더가 높이로 옮긴다 */
  riseFill: number;
  /** 이번 사이클의 피크 높이(riseFill 단위) — 사이클 시작 단계·가짜 부풀기·부활 계수 반영. 유리 최고 수위 자국용 */
  peakFill: number;
  /** 병 속 질량 / 마지막 비율의 급여 직후 질량 (0~1) — 떼어내면 줄고 밥 주면 1 */
  massRatio: number;
  /** 부유액 층 0~1 */
  hooch: number;
  smell: SmellBand;
  stage: number;
  mass: number;
  /** 마지막 급여의 밀가루 — 렌더 색 톤 시프트용 패스스루 */
  flour: Flour;
  /** 병 위치 — 렌더 유리 톤(냉장 김서림)용 패스스루 */
  location: Location;
  /** 배고픔 진입 예측 wall-clock (알림·안내) */
  nextFeedAt: number;
  /** 피크 진입 예측 wall-clock — 피크는 구간이라 peakEndAt과 짝으로 범위 표현 */
  peakAt: number;
  /** 피크 구간 끝 예측 wall-clock */
  peakEndAt: number;
  /** 유효시간 기준 마지막 밥으로부터의 경과 ms */
  effSinceFeedMs: number;
  /** 곰팡이 단계 (예고 2단 → 사망) */
  moldStage: MoldStage;
  /** 곰팡이 확산 연속값 0~1 — 렌더 전용 */
  mold01: number;
  /** 곰팡이 사망 확정 예측 wall-clock — 정직한 예고 */
  moldDeadAt: number;
  /** kahm 효모 막(무해 — 오판 유발) — 창가×시큼 구간 파생 */
  kahm: boolean;
  hasFlake: boolean;
  /** 떼어내기 가능 — 떼기 게이트(derive.splitGateH: 유효 6h, 1:1:1은 한창때 4.5h) 경과 + 씨앗 위로 최소량 이상 남음 (GDD §6-2) */
  canSplit: boolean;
  /** 떼기 게이트가 열리는 예측 wall-clock — 잠긴 항아리가 남은 시간을 말할 때 쓴다 */
  splitReadyAt: number;
  /** discard 굽기 가능(마지막 급여 뒤 아직 안 구움) — 빵 시트가 굽기 단추를 미리 잠근다 */
  discardReady: boolean;
  /** 다음 단계까지 남은 급여 사이클·날 수 — 마지막 단계면 null. 둘 다 0이어야 오른다 */
  nextStage: { feeds: number; days: number } | null;
  /** D2 가짜 부풀기 구간(갓 반죽의 둘째 날) — 관찰 카드가 「곧 가라앉는다」를 미리 말한다 */
  fakeRise: boolean;
}

export interface NotifySlot {
  id: number;
  at: number;
  /** copy.ts 키 — sim은 문구를 모른다 */
  copyKey:
    | 'feedTime' | 'fridgeWeek' | 'dormant' | 'reviveSecond' | 'moldWarn' | 'peak' | 'peakSplit'
    | 'sour' | 'stageUp' | 'firstWeek';
  /** 냉장 슬롯 표식 — 원샷 예약이며 반복이 아니다(하루 상한 집계에도 든다) */
  weekly: boolean;
  /** 멀티 르방 병합 수(§5-6) — 2 이상이면 집계 문구. 플랜 일시값, 저장 안 함 */
  count?: number;
  /** stageUp 전용 — 오를 단계 번호(문구에 단계 이름이 든다). 플랜 일시값, 저장 안 함 */
  stage?: number;
  /**
   * 이 슬롯이 가리키는 르방의 표시 이름(있을 때만) — 알림 본문에 실린다(2026-09-03).
   * 병합 슬롯(count ≥ 2)엔 없다(한 마리를 지목할 수 없다). 플랜 일시값, 저장 안 함.
   * ★활성 르방 이름을 쓰면 안 된다 — 슬롯은 다른 르방 것일 수 있다(멀티 르방).
   */
  label?: string;
}

export interface NotifyPlan {
  slots: NotifySlot[];
}

export interface RecipeDef {
  id: string;
  kind: 'bread' | 'discard';
  /** 빵: mass 소모 g. discard는 0 */
  cost: number;
  /** 해금 성장 단계 */
  stage: number;
  /** 산미 선호 [lo, hi] — discard는 null */
  sourRange: [number, number] | null;
  /** 감점 기울기: 선호 범위 밖 산미 1당 적합도 감소량 */
  slope: number;
  /** 같은 밀가루로 밥을 준 상태면 sourFit 가산 (§7-2 — 호밀빵·통밀만) */
  flourAffinity?: Flour;
}

/** 천 덮개 무늬 (경제 싱크 — 가루로 사는 꾸밈. 2026-12-19) — 린넨은 처음부터 있다 */
export type ClothId = 'linen' | 'gingham' | 'indigo' | 'stripe' | 'hemp' | 'flower' | 'bojagi' | 'dot' | 'waffle';
