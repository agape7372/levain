// 시간대 창빛 — 하루를 이어서 돈다(끊김 없음), 저녁이 가장 진하고 밤은 해가 없다
import { describe, it, expect } from 'vitest';
import { daylight, seasonHour } from '../src/ui/daylight';

describe('daylight', () => {
  it('자정 앞뒤가 같은 빛이고 한 시간에 크게 튀지 않는다', () => {
    expect(daylight(24)).toEqual(daylight(0));
    for (let h = 0; h < 24; h += 0.25) {
      const a = daylight(h);
      const b = daylight(h + 0.25);
      expect(Math.abs(a.x - b.x)).toBeLessThan(10);
      expect(Math.abs(a.a - b.a)).toBeLessThan(0.05);
    }
  });
  it('아침은 왼쪽 · 저녁은 오른쪽 · 저녁이 가장 진하다', () => {
    expect(daylight(7).x).toBeLessThan(30);
    expect(daylight(17).x).toBeGreaterThan(70);
    expect(daylight(17).a).toBeGreaterThan(daylight(12).a);
    expect(daylight(2).a).toBeLessThan(daylight(12).a);
  });
});

describe('daylight × 자리', () => {
  it('냉장고 안엔 해가 없고, 창가는 낮엔 더 밝고 밤엔 더 어둡다', () => {
    expect(daylight(12, 'fridge').a).toBe(0);
    expect(daylight(12, 'window').a).toBeGreaterThan(daylight(12, 'room').a);
    expect(daylight(1, 'window').a).toBeLessThan(daylight(1, 'room').a);
  });
});

describe('daylight × 계절', () => {
  it('하루를 이어서 늘였다 줄인다 — 0 · 24는 그대로, 해 뜸 · 해 짐은 6 · 18.5로', () => {
    for (const doy of [1, 172, 355]) {
      expect(seasonHour(0, doy)).toBe(0);
      for (let h = 0; h < 23.75; h += 0.25) expect(seasonHour(h + 0.25, doy)).toBeGreaterThan(seasonHour(h, doy));
    }
    expect(seasonHour(7.5, 355)).toBeCloseTo(6, 1); // 동지 무렵 해 뜸
  });
  it('겨울 아침 7시는 아직 어둑하고 여름 저녁 6시는 아직 노을이다', () => {
    expect(daylight(7, 'room', 172).x).toBeLessThan(daylight(7, 'room', 355).x);
    expect(daylight(18, 'room', 172).a).toBeGreaterThan(daylight(18, 'room', 355).a);
  });
});
