// 저장 envelope 직렬화·버전·복구 (ARCHITECTURE §3).
// 복구 사다리 2계층: 주 파싱+범위 가드 → 실패 시 미러 → 실패 시 null(호출자가 새 게임).
// NaN·범위 밖 숫자는 버리지 않고 clamp로 살린다 — 필드 하나 때문에 기록 전체를 잃지 않는다.
// 파싱 순서: JSON.parse → migrate(raw) → validateAndClamp(현행 스키마) — 마이그레이션이
// 검증보다 먼저다. 구버전 저장본이 신버전 가드에 걸려 null(새 게임)이 되는 사고 방지.
import type {
  AdGrant, BakeGrade, ClothId, CollectionEntry, FeedRatio, Flour, Location, PantryLot, SimState,
} from '../sim';
import { RATIOS, TEMP_MULT, capLots, lotsSum, trimOldest } from '../sim';
// MASS_MAX·ACID_MAX는 sim/index.ts가 재수출하지 않는데 sim/**는 M2 범위 밖(수정 금지)이다.
// 범위 수치를 여기에 하드코딩하지 않기 위해(CLAUDE.md 규칙 9) constants에서 직접 가져온다.
import {
  ACID_MAX, CLOTH_IDS, MASS_MAX, PANTRY_MAX, PANTRY_LEGACY_ACIDITY, PANTRY_LEGACY_ACTIVITY, SEED_G, STAGES,
} from '../sim/constants';
import { INGREDIENTS } from '../sim/ingredients';
import type { IngredientId } from '../sim/ingredients';
import type { StorageAdapter } from '../platform/storage';
import type { EconomyState } from './economy';
import { emptyEconomy } from './economy';

/** v2: 멀티 르방 — starters[] + 전역 도감(shared). 확장기획 2026-08-24 §5 */
export const SCHEMA_VERSION = 2;

export interface SaveSettings {
  muted: boolean;
  haptics: boolean;
  notifyEnabled: boolean;
  /** "한창때" 옵트인 알림 — v2 무버전 추가 키(2026-08-30). 2026-09-03부터 기본 on */
  notifyPeak: boolean;
  /** "시큼해질 때" 옵트인 알림 — v2 무버전 추가 키(2026-09-03). 기본 on */
  notifySour: boolean;
  /** "단계가 오를 때" 옵트인 알림 — v2 무버전 추가 키(2026-09-03). 기본 on */
  notifyStage: boolean;
  /** "첫 주 안내" 옵트인 알림 — v2 무버전 추가 키(2026-09-03). 기본 on */
  notifyFirstWeek: boolean;
  /** 조용시간(로컬 시각, 시 단위) — v2 무버전 추가 키. start===end면 조용시간 없음 */
  quietStartH: number;
  quietEndH: number;
}

export interface PendingBake {
  recipeId: string;
  grade: string;
  /** 변형을 구웠을 때만 — 키 부재 = 베이스 (무버전 선택 키) */
  variantId?: string;
}

export interface SaveFlags {
  onboarded: boolean;
  /** 굽기 연출 도중 앱이 죽어도 결과를 다시 보여주기 위한 자리 */
  pendingBake: PendingBake | null;
  /** 더는 쓰지 않는다(2026-11-12 재탭 힌트 삭제) — 옛 저장과 모양을 맞추려고 자리만 남긴다. 키 부재 = 0 */
  retapHints: number;
  /** 개발자 도구 허용 — 기록 불러오기로만 켜진다(화면에 켜는 길 없음). 키 부재 = false (무버전 선택 키) */
  dev?: boolean;
}

/**
 * 르방 1개 = 물리(sim) + 정체성(id·name·ordinal). 개체 시드는 sim.createdAt에서 파생
 * (uMoldSeed 관행) — 파생 가능한 값은 저장하지 않는다.
 */
export interface StarterRecord {
  id: string;
  /** null이면 표시 시점에 "르방이 {ordinal}"로 파생 (저장하지 않는다) */
  name: string | null;
  /** 생성 순번 — 삭제해도 재사용 안 함 (nextStarterOrdinal이 보증) */
  ordinal: number;
  sim: SimState;
}

/** 집(계정) 소유 — 특정 르방이 죽거나 삭제돼도 남는 기록 */
export interface SharedState {
  collection: Record<string, CollectionEntry>;
  /** 재료함 (§8-2) — 전역, 형태 무관 재료 단위 수량. 키 부재 = {} (v2 내 무버전 추가 키) */
  inventory: Record<IngredientId, number>;
  /** 무료 경제 카운터 (§9 Phase 7) — 키 부재 = 전부 0 (inventory와 같은 무버전 착륙) */
  economy: EconomyState;
  /** 광고 지급 원장 (확장기획 §10) — 키 부재 = [] (무버전 추가 키, 2026-08-30) */
  ads: AdGrant[];
  /**
   * 보관 통 (GDD §6-2) — 떼어낸 르방의 총 그램. 빵 원가가 여기서 나간다.
   * 전역인 이유: 도감·재료와 같은 층이라 르방을 바꿔도 같은 통이다.
   * 키 부재 = 0 (inventory·economy와 같은 무버전 착륙).
   */
  pantry: number;
  /**
   * 보관 통 로트 원장 (GDD §6-2 개정 2026-09-05) — 등급이 화면의 르방이 아니라 통에서
   * 나가는 반죽으로 결정되면서 생겼다. 스칼라 평균이 아니라 **덩이의 줄**로 든다:
   * 떼면 뒤에 붙고, 구울 때는 그 빵에 가장 잘 맞는 로트부터 나간다(sim/pantry.ts pickDough).
   * 평균으로 뭉개면 "어떤 반죽을 언제 떼어 두었나"가 통째로 사라진다.
   * 순서 자체가 데이터다 — 앞이 오래된 것이고, 동점일 때의 우선순위이자 병합 대상이다.
   *
   * `pantry`(스칼라 g)는 이 원장의 **미러**다 — Σ lots.g와 항상 같게 유지한다.
   * 미러를 남겨 두는 이유는 롤백: 1.4.0 번들은 `pantryLots`를 모르고 g만 읽는다.
   * 키 부재 = 1.4.x 저장본 → PANTRY_LEGACY_* 품질의 로트 하나로 물질화(lotsOf 주석).
   */
  pantryLots: PantryLot[];
  /**
   * 천 덮개 (경제 싱크 · 2026-12-19) — 산 무늬와 지금 덮는 무늬. 키 부재 = 린넨만(무버전 추가 키).
   * 선택적인 이유: 기존 픽스처·옛 저장본이 모두 "린넨만"으로 읽히면 되고, 값은 파생이라(economy.clothSpent) 따로 셀 게 없다.
   */
  cloth?: ClothState;
}

export interface ClothState {
  /** 산 무늬 — 린넨은 넣지 않는다(처음부터 있다). 순서 = 산 순서 */
  owned: ClothId[];
  /** 지금 덮는 무늬 — 린넨이거나 owned 안의 것 */
  on: ClothId;
}

export const emptyCloth = (): ClothState => ({ owned: [], on: 'linen' });

/** 모르는 id · 중복 · 린넨은 버린다. 덮는 무늬가 목록 밖이면 린넨으로 */
export function clothOf(v: unknown): ClothState {
  if (!isObject(v)) return emptyCloth();
  const valid = new Set<string>(CLOTH_IDS);
  const owned: ClothId[] = [];
  if (Array.isArray(v.owned)) {
    for (const id of v.owned) {
      if (typeof id === 'string' && valid.has(id) && id !== 'linen' && !owned.includes(id as ClothId)) owned.push(id as ClothId);
    }
  }
  const on = typeof v.on === 'string' && owned.includes(v.on as ClothId) ? (v.on as ClothId) : 'linen';
  return { owned, on };
}

export const emptyLots = (): PantryLot[] => [];

export interface SaveEnvelope {
  schemaVersion: number;
  savedAt: number;
  starters: StarterRecord[];
  activeStarterId: string;
  nextStarterOrdinal: number;
  shared: SharedState;
  settings: SaveSettings;
  flags: SaveFlags;
}

export type LoadSource = 'primary' | 'mirror';

export interface LoadResult {
  envelope: SaveEnvelope;
  source: LoadSource;
}

export const defaultSettings = (): SaveSettings => ({
  muted: false,
  haptics: true,
  notifyEnabled: true,
  // 2026-09-03 기본 on 승격 — 하루 상한 2건(notifyPlan.capPerDay)이 스팸을 막으므로
  // 옵트인 슬롯을 꺼둘 이유가 없어졌다. 기존 저장본에 남은 false는 그대로 존중한다
  // (settingsOf가 키가 있으면 그 값을 쓴다 — 기본값은 키 부재일 때만 적용된다).
  notifyPeak: true,
  notifySour: true,
  notifyStage: true,
  notifyFirstWeek: true,
  quietStartH: 22, // sim/constants QUIET_START_H와 같은 값 — 저장엔 값으로 굳는다
  quietEndH: 8,
});

export const defaultFlags = (): SaveFlags => ({ onboarded: false, pendingBake: null, retapHints: 0 });

// ── 가드 원자 ────────────────────────────────────────────────────────────────
// 규칙 두 줄: 키가 없으면 복구 불가(null) / 있는데 불량이면 clamp·기본값.

const isObject = (v: unknown): v is Record<string, unknown> =>
  typeof v === 'object' && v !== null && !Array.isArray(v);

/** lib이 ES2020이라 Object.hasOwn을 못 쓴다. 프로토타입 오염 방지 겸 자체 구현 */
const has = (o: object, k: string): boolean => Object.prototype.hasOwnProperty.call(o, k);

/** 타임스탬프는 유한성만 검사한다 — 범위를 모르니 clamp할 수 없다 */
const finite = (v: unknown): number | null =>
  typeof v === 'number' && Number.isFinite(v) ? v : null;

/** 존재하지만 불량인 수치 살리기: 비유한 → fallback, 범위 밖 → 경계로 접기 */
const num = (v: unknown, lo: number, hi: number, fallback = lo): number => {
  if (typeof v !== 'number' || !Number.isFinite(v)) return fallback;
  return Math.min(hi, Math.max(lo, v));
};

const bool = (v: unknown, fallback: boolean): boolean => (typeof v === 'boolean' ? v : fallback);

const GRADES: readonly BakeGrade[] = ['best', 'good', 'flat'];

function collectionOf(v: unknown): Record<string, CollectionEntry> {
  if (!isObject(v)) return {};
  const out: Record<string, CollectionEntry> = {};
  for (const [id, raw] of Object.entries(v)) {
    if (id === '__proto__' || !isObject(raw)) continue; // __proto__ 대입은 기록이 아니라 프로토타입을 바꾼다
    const firstAt = finite(raw.firstAt);
    if (firstAt === null) continue; // 시각을 모르는 기록은 살릴 방법이 없다
    const grade = raw.bestGrade;
    out[id] = {
      bestGrade: GRADES.includes(grade as BakeGrade) ? (grade as BakeGrade) : null,
      count: Math.max(1, Math.round(num(raw.count, 1, Number.MAX_SAFE_INTEGER, 1))),
      firstAt,
      // 어느 르방이 처음 구웠나 — 없어도 기록은 산다 (v1 이월분은 마이그레이션이 채움)
      ...(typeof raw.starterId === 'string' && raw.starterId ? { starterId: raw.starterId } : {}),
      ...(num(raw.special, 0, Number.MAX_SAFE_INTEGER, 0) >= 1 ? { special: Math.round(num(raw.special, 0, Number.MAX_SAFE_INTEGER, 0)) } : {}),
    };
  }
  return out;
}

export const emptyInventory = (): Record<IngredientId, number> =>
  Object.fromEntries(INGREDIENTS.map((i) => [i.id, 0])) as Record<IngredientId, number>;

function inventoryOf(v: unknown): Record<IngredientId, number> {
  const out = emptyInventory();
  if (!isObject(v)) return out;
  for (const ing of INGREDIENTS) {
    out[ing.id] = Math.round(num(v[ing.id], 0, 999, 0)); // 소프트캡 9는 경제(Phase 7) 소관 — 저장은 관대
  }
  return out;
}

/**
 * 경제 카운터 — 전부 단조 증가 정수. 잔액은 여기 없다(파생, economy.ts 주석).
 * 스키마 v3를 올리지 않는 이유는 flour·inventory와 동일: 1.1.0~1.2.x 클라이언트가 이
 * 저장본을 읽을 때 미지 키만 조용히 버리게 해서 OTA 롤백이 전멸이 되지 않게 한다.
 */
function economyOf(v: unknown): EconomyState {
  const d = emptyEconomy();
  if (!isObject(v)) return d;
  const int = (x: unknown): number => Math.round(num(x, 0, Number.MAX_SAFE_INTEGER, 0));
  return {
    feeds: int(v.feeds),
    bakes: int(v.bakes),
    stageMax: Math.round(num(v.stageMax, 0, STAGES.length - 1, 0)),
    exchanged: int(v.exchanged),
    spent: int(v.spent),
    gifted: bool(v.gifted, d.gifted),
    luckMiss: Math.round(num(v.luckMiss, 0, 99, 0)),
  };
}

const FLOURS: readonly Flour[] = ['white', 'wholewheat', 'rye'];

function lotOf(v: unknown): PantryLot | null {
  if (!isObject(v)) return null;
  const g = Math.round(num(v.g, 0, PANTRY_MAX, 0));
  if (g <= 0) return null; // 0g 로트는 자리만 차지한다
  return {
    g,
    act: num(v.act, 0, 1, 0),
    acid: num(v.acid, 0, ACID_MAX, 0),
    flour: FLOURS.includes(v.flour as Flour) ? (v.flour as Flour) : 'white',
  };
}

/**
 * 로트 원장 착륙 (GDD §6-2 개정 2026-09-05). pantry(미러 g)를 이미 clamp한 뒤에 부른다 —
 * 1.4.0 번들이 읽고 쓰는 건 그 스칼라뿐이라 **미러가 기준**이고 원장을 거기에 맞춘다.
 *
 * 키 부재 = 1.4.x 저장본 → 레거시 품질 로트 하나로 **물질화**한다. 읽는 즉시 env에 실려
 * 다음 persist에 저장되므로, 첫 떼기부터 가중 평균이 정상 누적된다
 * (320g 구세이브 + 90g 새 반죽 = (320×0.8 + 90×act)/410). 매번 다시 씌우는 임시 처리가 아니다.
 * 키가 있으면 로트별로 관대 파싱(불량 로트만 폐기) 후 미러에 정합시킨다:
 *   Σg < pantry — 옛 번들이 g만 늘리고 롤백된 경로 → 부족분을 레거시 로트로 **맨 앞**에 넣는다
 *                 (가장 오래된 반죽 자리 = 다음 빵에 먼저 나간다)
 *   Σg > pantry — 손상·불일치 → 앞(오래된 것)부터 잘라 맞춘다
 */
function lotsOf(v: Record<string, unknown>, pantry: number): PantryLot[] {
  if (pantry <= 0) return emptyLots(); // 빈 통에 로트는 없다
  const legacyLot = (g: number): PantryLot => ({
    g,
    act: PANTRY_LEGACY_ACTIVITY,
    acid: PANTRY_LEGACY_ACIDITY,
    flour: 'white',
  });
  if (!has(v, 'pantryLots') || !Array.isArray(v.pantryLots)) return [legacyLot(pantry)];

  const lots: PantryLot[] = [];
  for (const raw of v.pantryLots) {
    const lot = lotOf(raw);
    if (lot !== null) lots.push(lot); // 불량 로트는 개별로 버린다 (ads 원장 선례)
  }
  const sum = lotsSum(lots);
  if (sum < pantry) return capLots([legacyLot(pantry - sum), ...lots]);
  if (sum > pantry) return capLots(trimOldest(lots, sum - pantry));
  return capLots(lots);
}

/** 전역(집) 소유 상태 — 하위 키가 없으면 기본값 (inventory가 예고대로 무이행 착륙, flour 패턴) */
function sharedOf(v: unknown): SharedState {
  if (!isObject(v)) {
    return {
      collection: {}, inventory: emptyInventory(), economy: emptyEconomy(),
      pantry: 0, ads: [], pantryLots: emptyLots(),
    };
  }
  // 보관 통 — economy와 같은 등급의 무버전 추가 키. 부재 = 0으로 착륙시켜
  // 옛 클라이언트가 이 저장본을 읽어도 미지 키만 버리고 살아남게 한다(위 economyOf 주석).
  // 선물 적립을 안 하는 이유: mass가 "아직 안 뗀 예치금"이라 떼어내기 한 번이면 그대로 들어온다.
  const pantry = Math.round(num(v.pantry, 0, PANTRY_MAX, 0));
  return {
    collection: collectionOf(v.collection),
    inventory: inventoryOf(v.inventory),
    economy: economyOf(v.economy),
    pantry,
    // 광고 지급 원장 — 같은 등급의 무버전 추가 키(2026-08-30, 확장기획 §10 멱등성).
    // 불량 줄은 개별로 버린다 — 원장이 깨져도 상한 산수가 0에서 다시 시작할 뿐이다.
    ads: adsOf(v.ads),
    // 반죽 로트 원장 — pantry(미러) clamp 뒤에 (lotsOf 주석)
    pantryLots: lotsOf(v, pantry),
    // 천 — 있을 때만 싣는다: 키 부재 = 린넨만이라 채워 넣으면 검증 고정점(읽기 → 쓰기 → 읽기 = 같음)이 깨진다
    ...(v.cloth !== undefined ? { cloth: clothOf(v.cloth) } : {}),
  };
}

function adsOf(v: unknown): AdGrant[] {
  if (!Array.isArray(v)) return [];
  const out: AdGrant[] = [];
  for (const g of v) {
    if (!isObject(g)) continue;
    if (typeof g.slot !== 'string' || g.slot.length === 0 || g.slot.length > 32) continue;
    const at = num(g.at, 0, Number.MAX_SAFE_INTEGER, -1);
    if (at < 0) continue;
    out.push({ slot: g.slot, at });
  }
  return out.slice(-200); // 폭주 방어 — 상한 산수엔 최근분이면 충분
}

function settingsOf(v: unknown): SaveSettings {
  const d = defaultSettings();
  if (!isObject(v)) return d;
  return {
    muted: bool(v.muted, d.muted),
    haptics: bool(v.haptics, d.haptics),
    notifyEnabled: bool(v.notifyEnabled, d.notifyEnabled),
    notifyPeak: bool(v.notifyPeak, d.notifyPeak),
    notifySour: bool(v.notifySour, d.notifySour),
    notifyStage: bool(v.notifyStage, d.notifyStage),
    notifyFirstWeek: bool(v.notifyFirstWeek, d.notifyFirstWeek),
    quietStartH: Math.round(num(v.quietStartH, 0, 23, d.quietStartH)),
    quietEndH: Math.round(num(v.quietEndH, 0, 23, d.quietEndH)),
  };
}

/**
 * flags 복원. 여기 오는 저장본은 르방이 1마리 이상 살아 있다(validateAndClamp가 0이면 null) —
 * flags가 없거나 onboarded가 깨졌으면 onboarded=true로 착륙한다. false로 두면 온보딩 완료가
 * 기존 르방·도감을 지웠다(T2-02). 진짜 온보딩 전 저장본은 boolean false라 그대로 남는다.
 */
function flagsOf(v: unknown): SaveFlags {
  const d = defaultFlags();
  if (!isObject(v)) return { ...d, onboarded: true };
  const pb = v.pendingBake;
  return {
    onboarded: bool(v.onboarded, true),
    pendingBake:
      isObject(pb) && typeof pb.recipeId === 'string' && pb.recipeId.length <= 64 && typeof pb.grade === 'string'
        ? { recipeId: pb.recipeId, grade: pb.grade, ...(typeof pb.variantId === 'string' ? { variantId: pb.variantId } : {}) }
        : null,
    retapHints: Math.round(num(v.retapHints, 0, 9, 0)),
    ...(v.dev === true ? { dev: true } : {}),
  };
}

/** sim 필드는 하나라도 키가 없으면 복구 불가 — 파생 모델이라 빠진 값을 지어낼 수 없다 */
const SIM_KEYS = [
  'createdAt', 'lastFedAt', 'lastSimulatedAt', 'feedRatio', 'location',
  'locAnchorAt', 'effBaseMs', 'acidity', 'maturity', 'mass',
  'reviveProgress',
] as const;

function simOf(v: unknown): SimState | null {
  if (!isObject(v)) return null;
  for (const k of SIM_KEYS) if (!has(v, k)) return null;

  // 타임스탬프 4종 — 유한하지 않으면 시간축이 무너진다
  const createdAt = finite(v.createdAt);
  const lastFedAt = finite(v.lastFedAt);
  const lastSimulatedAt = finite(v.lastSimulatedAt);
  const locAnchorAt = finite(v.locAnchorAt);
  if (createdAt === null || lastFedAt === null || lastSimulatedAt === null || locAnchorAt === null) {
    return null;
  }

  const ratio = v.feedRatio;
  const loc = v.location;
  const revive = v.reviveProgress;

  return {
    createdAt,
    lastFedAt,
    lastSimulatedAt,
    feedRatio: typeof ratio === 'string' && has(RATIOS, ratio) ? (ratio as FeedRatio) : '1:1:1',
    // v2 내 무버전 추가 필드 — 키 부재 = white (label 패턴, §7-2. 스키마 v3 안 올림:
    // 1.1.0 클라이언트가 이 저장본을 읽을 때 미지 키만 조용히 버리게 — 롤백 = 전멸 방지)
    flour: v.flour === 'wholewheat' || v.flour === 'rye' ? (v.flour as Flour) : 'white',
    location: typeof loc === 'string' && has(TEMP_MULT, loc) ? (loc as Location) : 'room',
    locAnchorAt,
    effBaseMs: num(v.effBaseMs, 0, Number.MAX_SAFE_INTEGER, 0),
    acidity: num(v.acidity, 0, ACID_MAX, 0),
    maturity: Math.round(num(v.maturity, 0, Number.MAX_SAFE_INTEGER, 0)),
    mass: num(v.mass, SEED_G, MASS_MAX, SEED_G),
    reviveProgress: revive === 1 ? 1 : 0,
    // null이 정상 도메인 값이라 키 부재도 null로 받는다
    lastDiscardBakeAt: finite(v.lastDiscardBakeAt),
    flake: flakeOf(v.flake), // 키 부재도 null — 구세이브(flake 이전)가 그대로 산다
  };
}

/** 르방 이름 — 12자로 자른 뒤 끝 공백까지 지운다. trim 뒤 slice 만 하면 'abcdefghijk '가 남아 저장→읽기 왕복에서 바뀐다(C1) */
export function cleanStarterName(raw: string): string {
  return raw.trim().slice(0, 12).trimEnd();
}

/** starter 항목 단위 관대 처리 — sim이 죽었으면 항목만 폐기 (collection 항목 관행) */
function starterOf(v: unknown, fallbackOrdinal: number): StarterRecord | null {
  if (!isObject(v)) return null;
  const sim = simOf(v.sim);
  if (sim === null) return null;
  const ordinal = Math.max(1, Math.round(num(v.ordinal, 1, Number.MAX_SAFE_INTEGER, fallbackOrdinal)));
  const id = typeof v.id === 'string' && v.id ? v.id : `s${ordinal}`;
  const rawName = typeof v.name === 'string' ? cleanStarterName(v.name) : '';
  return { id, name: rawName || null, ordinal, sim };
}

function flakeOf(v: unknown): SimState['flake'] {
  if (!isObject(v)) return null;
  const madeAt = finite(v.madeAt);
  if (madeAt === null) return null; // 시각을 모르는 백업은 살릴 방법이 없다
  return { madeAt, maturity: Math.round(num(v.maturity, 0, Number.MAX_SAFE_INTEGER, 0)) };
}

/**
 * 손으로 쓴 타입·범위 가드 — **현행(v2) 스키마 전용**. migrate가 항상 선행되므로
 * 구버전 모양은 여기 도달하지 않는다 (v1 시절 주석이 예고한 순서 반전, 2026-08-24 시행).
 */
export function validateAndClamp(raw: unknown): SaveEnvelope | null {
  if (!isObject(raw)) return null;

  const schemaVersion = finite(raw.schemaVersion);
  if (schemaVersion !== SCHEMA_VERSION) return null; // 미래·과거 모양 모두 migrate 책임

  const savedAt = finite(raw.savedAt);
  if (savedAt === null) return null;

  // starters — 항목 단위 관대(불량 항목만 폐기). 0개가 되면 복구 불가(새 게임)
  if (!Array.isArray(raw.starters)) return null;
  const starters: StarterRecord[] = [];
  const seen = new Set<string>();
  for (let i = 0; i < raw.starters.length; i++) {
    const rec = starterOf(raw.starters[i], i + 1);
    if (rec === null) continue;
    let id = rec.id;
    while (seen.has(id)) id = `${id}+`; // 방어적 유일화 — 정상 저장본에선 발생 0
    seen.add(id);
    starters.push(id === rec.id ? rec : { ...rec, id });
  }
  if (starters.length === 0) return null;

  const activeRaw = raw.activeStarterId;
  const activeStarterId =
    typeof activeRaw === 'string' && seen.has(activeRaw) ? activeRaw : starters[0].id;
  const maxOrdinal = starters.reduce((m, s) => Math.max(m, s.ordinal), 0);
  const nextStarterOrdinal = Math.max(
    Math.round(num(raw.nextStarterOrdinal, 1, Number.MAX_SAFE_INTEGER, 1)),
    maxOrdinal + 1, // 순번 재사용 금지의 마지막 방어선
  );

  return {
    schemaVersion,
    savedAt,
    starters,
    activeStarterId,
    nextStarterOrdinal,
    shared: sharedOf(raw.shared),
    settings: settingsOf(raw.settings),
    flags: flagsOf(raw.flags),
  };
}

// ── 마이그레이션 ─────────────────────────────────────────────────────────────
// 규약: MIGRATIONS[v]는 v → v+1 변환, **raw(검증 전) 대상** — 필드 존재를 가정하지
// 말 것. 깨진 값은 통과시키고 v2 검증이 항목 단위로 걷어낸다(결과: v1 쓰레기 저장본은
// 이전과 동일하게 새 게임). 반환값의 schemaVersion은 루프가 채운다.

const MIGRATIONS: Record<number, (e: Record<string, unknown>) => Record<string, unknown>> = {
  // v1(단일 sim, sim 안 label·collection) → v2(starters[] + 전역 도감). 확장기획 §5-2.
  1: (e) => {
    const simRaw = isObject(e.sim) ? { ...e.sim } : {};
    const label = typeof simRaw.label === 'string' ? simRaw.label : null;
    const collectionRaw = isObject(simRaw.collection) ? simRaw.collection : {};
    delete simRaw.label;
    delete simRaw.collection;

    const id = 's1';
    const collection: Record<string, unknown> = {};
    for (const [rid, entry] of Object.entries(collectionRaw)) {
      // 기존 빵 기록에 starterId 없음 → 첫(유일) 르방을 기본값으로 (§5-2)
      collection[rid] = isObject(entry) ? { ...entry, starterId: id } : entry;
    }

    const out: Record<string, unknown> = {
      ...e,
      starters: [{ id, name: label, ordinal: 1, sim: simRaw }], // 이름을 잃지 않는다
      activeStarterId: id,
      nextStarterOrdinal: 2,
      shared: { collection },
    };
    delete out.sim;
    return out;
  },
};

/**
 * raw → 현행 스키마 raw. null = 읽을 수 없음(미래 버전·체인 끊김·버전 없음) →
 * 호출자는 새 게임. 검증은 하지 않는다 — validateAndClamp가 뒤따른다.
 */
export function migrate(raw: unknown): Record<string, unknown> | null {
  if (!isObject(raw)) return null;
  const v0 = finite(raw.schemaVersion);
  if (v0 === null) return null;
  if (v0 > SCHEMA_VERSION) return null; // 다운그레이드 불가 — 미래 저장본은 읽지 않는다
  let cur: Record<string, unknown> = raw;
  for (let v = v0; v < SCHEMA_VERSION; v++) {
    const step = MIGRATIONS[v];
    if (!step) return null; // 체인이 끊겼다 — 조용히 새 게임이 낫다
    cur = { ...step(cur), schemaVersion: v + 1 };
  }
  return cur;
}

// ── 입출력 ───────────────────────────────────────────────────────────────────

export function save(env: SaveEnvelope, storage: StorageAdapter): boolean {
  let json: string;
  try {
    json = JSON.stringify(env);
  } catch {
    return false;
  }
  let ok = false;
  try {
    ok = storage.saveRaw(json);
  } catch {
    return false;
  }
  if (!ok) return false;
  try {
    storage.mirror(json); // fire-and-forget — 미러 실패가 저장 성공을 뒤집지 않는다
  } catch {
    /* 미러는 보험일 뿐 */
  }
  return true;
}

function parseEnvelope(raw: string | null): SaveEnvelope | null {
  if (raw === null) return null;
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return null;
  }
  const migrated = migrate(parsed); // 마이그레이션 먼저 — 검증은 현행 스키마만 안다
  return migrated === null ? null : validateAndClamp(migrated);
}

export async function load(storage: StorageAdapter): Promise<LoadResult | null> {
  return (await loadDetailed(storage)).result;
}

/**
 * load + 「읽을 수 없는 저장본이 있었나」. 주·미러 둘 다 못 읽었는데 원문이 있었으면 broken=true이고,
 * 그 원문은 새 게임 저장이 덮기 전에 storage.keepBroken으로 따로 남긴다(감사 T2-03 — 잘린 파일·
 * 더 새 버전의 저장본이 안내 없이 사라졌다).
 */
export async function loadDetailed(
  storage: StorageAdapter,
): Promise<{ result: LoadResult | null; broken: boolean }> {
  let primaryRaw: string | null = null;
  try {
    primaryRaw = storage.loadRaw();
  } catch {
    primaryRaw = null;
  }
  const primary = parseEnvelope(primaryRaw);

  let mirrorRaw: string | null = null;
  try {
    mirrorRaw = await storage.loadMirror();
  } catch {
    mirrorRaw = null;
  }
  const mirror = parseEnvelope(mirrorRaw);
  // 둘 다 읽히면 더 새 판(savedAt 큰 쪽). WebView localStorage는 5초~1분 뒤에야 디스크에 내려가고
  // Preferences(apply)는 그보다 빨리 내려간다 — 굽기 직후 밀어 닫으면 주는 옛 판, 미러는 새 판으로 남는다
  // (2026-11-18 어뷰징 점검: 주가 읽히기만 하면 미러를 안 봐서 마지막 진행이 사라졌다). 같으면 주.
  if (primary && (!mirror || mirror.savedAt <= primary.savedAt)) {
    return { result: { envelope: primary, source: 'primary' }, broken: false };
  }
  if (mirror) return { result: { envelope: mirror, source: 'mirror' }, broken: false };

  const raw = primaryRaw ?? mirrorRaw;
  if (!raw) return { result: null, broken: false };
  try {
    storage.keepBroken?.(raw);
  } catch {
    /* 보관 실패가 부팅을 막지 않는다 */
  }
  return { result: null, broken: true };
}
