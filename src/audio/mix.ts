// 소리 섞기 규칙 — 순수(WebAudio 없음). sounds.ts가 이 값으로 버스 게인 · 필터를 움직인다.
// 세 줄: reward(해금 · 굽기 결과) > action(밥 · 젓기 · 들기 · 탁) > ambient(혼자 터지는 기포).

export type Bus = 'reward' | 'action' | 'ambient';

/** 병이 놓인 자리 — 차폐 판정 재료 */
export interface Place {
  /** 냉장고 안 — 문 닫힌 칸 */
  fridge: boolean;
  /** 천 덮개가 덮여 있다 */
  covered: boolean;
}

/** 배경 기포의 차폐 — 천은 고역을 조금, 냉장고는 많이 깎는다. 둘 다면 겹친다(낮은 쪽 · 게인 곱) */
export function occlusion(p: Place): { hz: number; gain: number } {
  let hz = 3000;
  let gain = 1;
  if (p.covered) {
    hz = Math.min(hz, 1100);
    gain *= 0.7;
  }
  if (p.fridge) {
    hz = Math.min(hz, 650);
    gain *= 0.55;
  }
  return { hz, gain };
}

/** 더킹 — 큰 소리가 나는 동안 작은 줄을 눌러 둔다. 배율 · 유지(s). 풀 때는 sounds.ts가 0.25s로 되돌린다 */
export const DUCK: Record<'reward' | 'action', { action: number; ambient: number; holdS: number }> = {
  reward: { action: 0.55, ambient: 0.2, holdS: 0.9 },
  action: { action: 1, ambient: 0.5, holdS: 0.45 },
};

/** 이 배율 이하로 눌린 동안엔 배경 기포를 아예 내지 않는다 — 보상음 위에 뽀글이 얹히지 않게 */
export const AMBIENT_DROP_BELOW = 0.3;

/** 겹친 더킹은 더 깊고 더 긴 쪽을 따른다. 순수 — 새 상태를 돌려준다 */
export interface DuckState {
  action: number;
  ambient: number;
  /** 이 시각(ctx 초)까지 유지 */
  until: number;
}
export const DUCK_NONE: DuckState = { action: 1, ambient: 1, until: 0 };

export function applyDuck(cur: DuckState, kind: keyof typeof DUCK, now: number): DuckState {
  const d = DUCK[kind];
  const live = now < cur.until;
  return {
    action: live ? Math.min(cur.action, d.action) : d.action,
    ambient: live ? Math.min(cur.ambient, d.ambient) : d.ambient,
    until: Math.max(live ? cur.until : 0, now + d.holdS),
  };
}

/** 지금 배경 기포를 내도 되나 — 보상 더킹 한가운데면 안 낸다 */
export function admitAmbient(cur: DuckState, now: number): boolean {
  return !(now < cur.until && cur.ambient <= AMBIENT_DROP_BELOW);
}
