// 시간대 창빛 (2026-12-19) — 부엌 빛이 하루를 따라 돈다: 아침 왼쪽 낮은 햇살 → 한낮 위 → 저녁 오른쪽 호박빛 →
// 밤엔 병 둘레 등불. 글 없이 「지금이 언제인지」를 말하는 디제틱 시간 단서이자, 저녁에 열면 낮과 달라 보이는 이유.
// 3D 조명(HOME_LIGHT)은 손대지 않는다(SceneHost 주석) — 무대 배경(#stage)에 빛 웅덩이 하나만 얹는다.
// 밝은 색을 더하기만 하므로 배경이 어두워지지 않는다 → 글자 대비(--ink-faint AA)는 그대로거나 오른다.

import type { Location } from '../sim';

export interface Daylight { x: number; y: number; rgb: [number, number, number]; a: number }

// [시각, x%, y%, rgb, 세기] — 사이는 선형 보간, 24시 = 0시
const KEYS: [number, number, number, [number, number, number], number][] = [
  [0, 50, 58, [255, 214, 160], 0.2],
  [5, 50, 58, [255, 214, 160], 0.2],
  [7, 12, 16, [255, 226, 186], 0.34],
  [12, 45, 6, [255, 248, 232], 0.3],
  [17, 86, 18, [255, 196, 128], 0.42],
  [20, 62, 44, [255, 206, 150], 0.3],
  [22, 50, 58, [255, 214, 160], 0.2],
  [24, 50, 58, [255, 214, 160], 0.2],
];

const lerp = (a: number, b: number, t: number): number => a + (b - a) * t;

/**
 * 계절 — 벽시계 시각을 KEYS의 하루(해 뜸 6시 · 해 짐 18시 반)로 늘였다 줄인다(2026-12-19).
 * 해 뜸 6.3 − 1.2c · 해 짐 18.6 + 1.3c, c = cos(2π(날 − 172)/365)(하지 1 · 동지 −1).
 * 서울 실측과 몇 분 안: 12월 7:43 / 17:16 → 7.5 / 17.3, 6월 5:11 / 19:57 → 5.1 / 19.9. 북반구 기준.
 */
export function seasonHour(h: number, doy: number): number {
  const c = Math.cos((2 * Math.PI * (doy - 172)) / 365);
  const rise = 6.3 - 1.2 * c;
  const set = 18.6 + 1.3 * c;
  const hh = ((h % 24) + 24) % 24;
  if (hh < rise) return (hh * 6) / rise;
  if (hh < set) return 6 + ((hh - rise) * 12.5) / (set - rise);
  return 18.5 + ((hh - set) * 5.5) / (24 - set);
}

/**
 * h = 그날 시각(0~24, 소수). place = 병을 둔 자리(시스템 간 상호작용) —
 * 창가는 낮에 햇살이 1.5배 · 밤엔 0.6배(창밖이 어둡다), 냉장고 안엔 해가 들지 않는다.
 * doy = 그해 며칠째(1~366) — 주면 계절에 맞춰 해 뜨고 지는 때가 움직인다. 없으면 고정 하루.
 */
export function daylight(h: number, place: Location = 'room', doy?: number): Daylight {
  const m = doy === undefined ? h : seasonHour(h, doy);
  const base = sunAt(m);
  if (place === 'fridge') return { ...base, a: 0 };
  if (place !== 'window') return base;
  const hh = ((m % 24) + 24) % 24;
  return { ...base, a: Math.min(0.6, base.a * (hh >= 6 && hh < 20 ? 1.5 : 0.6)) };
}

function sunAt(h: number): Daylight {
  const hh = ((h % 24) + 24) % 24;
  let i = 0;
  while (i < KEYS.length - 2 && KEYS[i + 1][0] <= hh) i++;
  const [h0, x0, y0, c0, a0] = KEYS[i];
  const [h1, x1, y1, c1, a1] = KEYS[i + 1];
  const t = (hh - h0) / (h1 - h0);
  return {
    x: lerp(x0, x1, t),
    y: lerp(y0, y1, t),
    rgb: [0, 1, 2].map((k) => Math.round(lerp(c0[k], c1[k], t))) as [number, number, number],
    a: lerp(a0, a1, t),
  };
}

/** 무대에 빛을 입히고 5분마다 · 앱으로 돌아올 때마다 갱신. 돌려준 함수 = 지금 다시 칠하기(자리를 옮겼을 때) */
export function startDaylight(stage: HTMLElement, now: () => number, place: () => Location): () => void {
  const paint = (): void => {
    const d = new Date(now());
    const doy = Math.floor((d.getTime() - new Date(d.getFullYear(), 0, 0).getTime()) / 86_400_000);
    const l = daylight(d.getHours() + d.getMinutes() / 60, place(), doy);
    stage.style.setProperty('--sun-x', `${l.x.toFixed(1)}%`);
    stage.style.setProperty('--sun-y', `${l.y.toFixed(1)}%`);
    stage.style.setProperty('--sun-rgb', l.rgb.join(' '));
    stage.style.setProperty('--sun-a', l.a.toFixed(3));
  };
  paint();
  setInterval(paint, 5 * 60_000);
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') paint();
  });
  return paint;
}
