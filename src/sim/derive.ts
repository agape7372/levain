// 닫힌 함수 파생 — 저장값(타임스탬프+누적)에서 모든 표시 상태를 계산한다.
// 정본: docs/GDD.md §3. 순수 함수만.
import type { MoldStage, Phase, SimState, SmellBand, Snapshot } from './types';
import {
  DAY,
  DORMANT_AFTER_HUNGRY_H,
  ACTIVITY_AT_HUNGRY,
  FAKE_RISE_FACTOR,
  REVIVE_ACTIVITY_MULT,
  FILL_DORMANT,
  FILL_HUNGRY,
  FILL_MAX,
  FILL_MIN,
  FILL_PEAK_RISE,
  FILL_SOUR,
  HOOCH_AFTER_HUNGRY_H,
  HOUR,
  MOLD_DEAD_AFTER_HUNGRY_H,
  MOLD_SPOT_AFTER_HUNGRY_H,
  MATURITY_MIN_GAP_H,
  MOLD_SPREAD_AFTER_HUNGRY_H,
  RATIOS,
  SEED_G,
  SPLIT_MIN_G,
  SMELL_BANDS,
  FLOUR_TIME_MULT,
  SOUR_AFTER_HUNGRY_H,
  STAGES,
  STAGE_FILL_FACTOR,
  TEMP_MULT,
} from './constants';

/**
 * 유효시간 배율 = 온도(위치) × 밀가루. flour는 급여 시점에만 바뀌므로(effBaseMs=0 리셋)
 * 사이클 내 균일 배율이 성립한다 — 위치 접기(actions.setLocation)와 예측(wallFor)도
 * 반드시 이 함수를 쓸 것 (타이머·게이트 드리프트 방지).
 */
export const rateMult = (state: Pick<SimState, 'location' | 'flour'>): number =>
  TEMP_MULT[state.location] * FLOUR_TIME_MULT[state.flour];

export const clamp = (v: number, lo: number, hi: number): number => Math.min(hi, Math.max(lo, v));

export const smoothstep = (edge0: number, edge1: number, x: number): number => {
  const t = clamp((x - edge0) / (edge1 - edge0), 0, 1);
  return t * t * (3 - 2 * t);
};

/** smoothstep(edge0, edge1, x) = s가 되는 x — 이분법(단조 증가라 안전). 브리핑이 「곡선이 어느 값 아래로 내려간 시각」을 구할 때 쓴다 */
export const smoothstepInv = (edge0: number, edge1: number, s: number): number => {
  let lo = 0;
  let hi = 1;
  for (let i = 0; i < 40; i++) {
    const m = (lo + hi) / 2;
    if (m * m * (3 - 2 * m) < s) lo = m;
    else hi = m;
  }
  return edge0 + ((lo + hi) / 2) * (edge1 - edge0);
};

const lerp = (a: number, b: number, t: number): number => a + (b - a) * t;

/** 유효 경과 ms — 위치 앵커 회계(types.ts SimState 주석 참조) */
export function effSinceFeedMs(state: SimState, now: number): number {
  return state.effBaseMs + Math.max(0, now - state.locAnchorAt) * rateMult(state);
}

/** 현재 비율의 상태 전이 경계 (유효시간 h) */
export function boundariesH(state: SimState): {
  latent: number; peakStart: number; peakEnd: number;
  hungry: number; sour: number; dormant: number; hooch: number;
  moldSpot: number; moldSpread: number; moldDead: number;
} {
  const r = RATIOS[state.feedRatio];
  return {
    latent: r.latentH,
    peakStart: r.peakStartH,
    peakEnd: r.peakEndH,
    hungry: r.hungryH,
    sour: r.hungryH + SOUR_AFTER_HUNGRY_H,
    dormant: r.hungryH + DORMANT_AFTER_HUNGRY_H,
    hooch: r.hungryH + HOOCH_AFTER_HUNGRY_H,
    moldSpot: r.hungryH + MOLD_SPOT_AFTER_HUNGRY_H,
    moldSpread: r.hungryH + MOLD_SPREAD_AFTER_HUNGRY_H,
    moldDead: r.hungryH + MOLD_DEAD_AFTER_HUNGRY_H,
  };
}

export function phaseAt(state: SimState, now: number): Phase {
  const b = boundariesH(state);
  const effH = effSinceFeedMs(state, now) / HOUR;
  // moldy 판정이 부활 의식 오버라이드보다 먼저 — 의식 1회차 후 방치해도 곰팡이는 온다
  if (effH >= b.moldDead) return 'moldy';
  if (state.reviveProgress === 1) return 'dormant'; // 부활 의식 중 — 아직 잠에서 깨는 중
  if (effH < b.hungry) return 'active';
  if (effH < b.sour) return 'hungry';
  if (effH < b.dormant) return 'sour';
  return 'dormant';
}

/** 곰팡이 단계 — 휴면의 파생 하위단계 2개(예고) + 사망 */
export function moldStageAt(state: SimState, now: number): MoldStage {
  const b = boundariesH(state);
  const effH = effSinceFeedMs(state, now) / HOUR;
  if (effH >= b.moldDead) return 'dead';
  if (effH >= b.moldSpread) return 'spread';
  if (effH >= b.moldSpot) return 'spot';
  return 'none';
}

/** 활성 곡선 (GDD §3-2): 잠복 → 상승 → 피크 → 하강 → 잔불 */
export function activityAt(state: SimState, now: number): number {
  const b = boundariesH(state);
  const effH = effSinceFeedMs(state, now) / HOUR;
  let a: number;
  if (effH < b.latent) a = lerp(0, 0.15, effH / b.latent);
  else if (effH < b.peakStart) a = lerp(0.15, 1, smoothstep(b.latent, b.peakStart, effH));
  else if (effH < b.peakEnd) a = 1;
  else if (effH < b.hungry) a = lerp(1, ACTIVITY_AT_HUNGRY, smoothstep(b.peakEnd, b.hungry, effH));
  else if (effH < b.sour) a = lerp(ACTIVITY_AT_HUNGRY, 0.08, (effH - b.hungry) / (b.sour - b.hungry));
  else if (effH < b.dormant) a = lerp(0.08, 0.01, (effH - b.sour) / (b.dormant - b.sour));
  else a = 0.01;
  if (state.reviveProgress === 1) a *= REVIVE_ACTIVITY_MULT; // 깨어나는 중 — 희미한 생기만
  return a;
}

/**
 * 떼기 게이트(유효시간 h). 기본은 급여 간격 게이트와 같은 6h인데, 한창때가 그보다 먼저 오는
 * 비율(1:1:1 — 4.5h)은 한창때부터 연다. 「한창 부풀어 있어요」라고 말하는 한 시간 반 동안
 * 떼기가 막혀 있던 모순을 없앤다(감사 T8-03). 연타 방지 목적은 그대로다 — 급여가 유효시간을
 * 0으로 되돌리므로 한 번 떼려면 여전히 4.5h를 기다려야 한다.
 * actions.split · canSplit · splitReadyAt 셋이 이 함수 하나를 쓴다.
 */
export const splitGateH = (state: Pick<SimState, 'feedRatio'>): number =>
  Math.min(MATURITY_MIN_GAP_H, RATIOS[state.feedRatio].peakStartH);

export function stageOf(state: SimState, now: number): number {
  const ageDays = (now - state.createdAt) / DAY;
  let stage = 0;
  for (let i = 0; i < STAGES.length; i++) {
    if (state.maturity >= STAGES[i].cycles && ageDays >= STAGES[i].days) stage = i;
  }
  return stage;
}

/** D2 가짜 부풀기 구간 — 갓 반죽(0단계)의 둘째 날 (GDD §4) */
const inFakeRise = (state: SimState, now: number, stage: number): boolean => {
  const age = now - state.createdAt;
  return stage === 0 && age >= DAY && age < 2 * DAY;
};

/** 부피 표현 계수 — 잠잠기 억제 + D2 가짜 부풀기(실제 현상) */
function stageFillFactor(state: SimState, now: number, stage: number): number {
  if (inFakeRise(state, now, stage)) return FAKE_RISE_FACTOR;
  return STAGE_FILL_FACTOR[stage] ?? 1.0;
}

/** 다음 단계까지 남은 것 — 마지막 단계면 null (stageOf와 같은 두 조건을 뒤집어 읽는다) */
function nextStageOf(state: SimState, now: number, stage: number): Snapshot['nextStage'] {
  const next = STAGES[stage + 1];
  if (!next) return null;
  return {
    feeds: Math.max(0, next.cycles - state.maturity),
    days: Math.max(0, Math.ceil(next.days - (now - state.createdAt) / DAY)),
  };
}

function smellOf(acidity: number): SmellBand {
  for (const [limit, band] of SMELL_BANDS) if (acidity < limit) return band;
  return 'acetone';
}

export function deriveSnapshot(state: SimState, now: number): Snapshot {
  const b = boundariesH(state);
  const effMs = effSinceFeedMs(state, now);
  const effH = effMs / HOUR;
  const phase = phaseAt(state, now);
  const activity = activityAt(state, now);
  const stage = stageOf(state, now);
  // 부피 계수는 **사이클 시작(마지막 밥) 시점**의 단계·나이로 정한다(2026-11-19, 감사 A2-05).
  // now로 읽으면 생후 24h·48h·단계 일수 게이트를 지나는 순간 밥 없이 반죽 높이가 계단처럼 튄다.
  // 밥 직후 maturity가 이미 반영돼 있으므로 stageOf(state, lastFedAt) = 그 밥 직후의 단계다
  const stageAtFeed = stageOf(state, state.lastFedAt);
  const sf = stageFillFactor(state, state.lastFedAt, stageAtFeed);

  // riseFill: 급여 시점 = 1.0 기준, 피크에서 넘고 지치면 그 아래로 꺼진다(질량 무관 곡선)
  let riseFill: number;
  // 부활 의식 중 activity는 ×0.3이라 상승·피크 구간(activity 곱)은 이미 눌려 있다. 피크 끝 이후(하강)가 쓰는
  // peakFill에만 같은 ×0.3을 곱해야 유효 피크 끝에서 안 튄다(A2-01 — 기반 커밋은 sf에 곱해 두 번 눌렀다)
  const peakFill = 1.0 + FILL_PEAK_RISE * sf * (state.reviveProgress === 1 ? REVIVE_ACTIVITY_MULT : 1);
  if (effH < b.peakEnd) riseFill = 1.0 + FILL_PEAK_RISE * sf * activity;
  else if (effH < b.hungry) riseFill = lerp(peakFill, FILL_HUNGRY, smoothstep(b.peakEnd, b.hungry, effH));
  else if (effH < b.sour) riseFill = lerp(FILL_HUNGRY, FILL_SOUR, (effH - b.hungry) / (b.sour - b.hungry));
  else if (effH < b.dormant) riseFill = lerp(FILL_SOUR, FILL_DORMANT, (effH - b.sour) / (b.dormant - b.sour));
  else riseFill = FILL_DORMANT;
  // 질량비 — 떼어내면 병이 실제로 줄어야 한다. 급여 직후엔 mass === RATIOS[feedRatio].mass라
  // 계수가 정확히 1.0이고, 위 곡선의 "급여 시점 = 1.0" 캘리브레이션이 그대로 보존된다.
  const massRatio = clamp(state.mass / RATIOS[state.feedRatio].mass, 0, 1);
  const fill = clamp(riseFill * massRatio, FILL_MIN, FILL_MAX);

  const hunger = smoothstep(b.peakEnd, b.sour, effH);
  const hooch = smoothstep(b.hooch, b.dormant, effH);
  let dormancy = smoothstep(b.sour + (b.dormant - b.sour) * 0.6, b.dormant, effH);
  if (phase === 'dormant') dormancy = state.reviveProgress === 1 ? 0.6 : 1;

  const mult = rateMult(state);
  const wallFor = (h: number): number =>
    state.locAnchorAt + Math.max(0, h * HOUR - state.effBaseMs) / mult;

  const moldStage = moldStageAt(state, now);
  // kahm 막 — 창가(더위)×시큼 이후, 곰팡이 반점 전. 무해하지만 곰팡이로 오판하기 쉬운 상태
  const kahm = state.location === 'window' && effH >= b.sour && effH < b.moldSpot;

  return {
    phase,
    activity,
    hunger,
    sourness: clamp(state.acidity / 100, 0, 1),
    dormancy,
    fill,
    riseFill,
    peakFill,
    massRatio,
    hooch,
    smell: smellOf(state.acidity),
    stage,
    mass: state.mass,
    flour: state.flour,
    location: state.location,
    nextFeedAt: wallFor(b.hungry),
    peakAt: wallFor(b.peakStart),
    peakEndAt: wallFor(b.peakEnd), // 피크는 구간 — UI는 범위로 말한다 (§19-1 "정답 시간" 단정 금지)
    effSinceFeedMs: effMs,
    moldStage,
    mold01: smoothstep(b.moldSpot, b.moldDead, effH),
    moldDeadAt: wallFor(b.moldDead),
    kahm,
    hasFlake: state.flake !== null,
    // applyAction의 곰팡이 차단 + actions.split의 게이트와 같은 식 — 어긋나면 눌리는데 막히는 버튼이 된다
    canSplit: phase !== 'moldy' && state.mass - SEED_G >= SPLIT_MIN_G && effMs >= splitGateH(state) * HOUR,
    splitReadyAt: wallFor(splitGateH(state)),
    // recipes.canBakeDiscard의 쿨다운 항과 같은 식
    discardReady: state.lastDiscardBakeAt === null || state.lastDiscardBakeAt < state.lastFedAt,
    nextStage: nextStageOf(state, now, stage),
    // 부피(sf)와 같은 사이클 기준 — 마지막 밥 시점의 나이·단계로 정한다(2026-11-19, R-M1). 카드 행과 반죽이 같은 사이클에 뜬다
    fakeRise: inFakeRise(state, state.lastFedAt, stageAtFeed),
  };
}
