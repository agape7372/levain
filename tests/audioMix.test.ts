import { describe, expect, it } from 'vitest';
import { AMBIENT_DROP_BELOW, DUCK, DUCK_NONE, admitAmbient, applyDuck, occlusion } from '../src/audio/mix';

describe('소리 섞기 — 차폐', () => {
  it('열린 실온 병은 깎지 않는다', () => {
    expect(occlusion({ fridge: false, covered: false })).toEqual({ hz: 3000, gain: 1 });
  });
  it('냉장고가 천보다 많이 깎고, 둘이면 겹친다', () => {
    const cloth = occlusion({ fridge: false, covered: true });
    const fridge = occlusion({ fridge: true, covered: false });
    const both = occlusion({ fridge: true, covered: true });
    expect(fridge.hz).toBeLessThan(cloth.hz);
    expect(fridge.gain).toBeLessThan(cloth.gain);
    expect(both.hz).toBe(fridge.hz);
    expect(both.gain).toBeCloseTo(cloth.gain * fridge.gain);
  });
});

describe('소리 섞기 — 더킹 · 우선순위', () => {
  it('보상음 한가운데엔 배경 기포를 내지 않고, 유지가 끝나면 낸다', () => {
    const d = applyDuck(DUCK_NONE, 'reward', 10);
    expect(d.ambient).toBeLessThanOrEqual(AMBIENT_DROP_BELOW);
    expect(admitAmbient(d, 10.5)).toBe(false);
    expect(admitAmbient(d, 10 + DUCK.reward.holdS + 0.01)).toBe(true);
  });
  it('밥 소리는 배경을 줄이기만 하고 막지는 않는다', () => {
    const d = applyDuck(DUCK_NONE, 'action', 0);
    expect(d.ambient).toBeGreaterThan(AMBIENT_DROP_BELOW);
    expect(admitAmbient(d, 0.1)).toBe(true);
  });
  it('겹친 더킹은 더 깊고 더 긴 쪽을 따른다(밥 바로 뒤 승급)', () => {
    const fed = applyDuck(DUCK_NONE, 'action', 0);
    const both = applyDuck(fed, 'reward', 0.2);
    expect(both.ambient).toBe(DUCK.reward.ambient);
    expect(both.action).toBe(DUCK.reward.action);
    expect(both.until).toBeCloseTo(0.2 + DUCK.reward.holdS);
    // 보상 뒤 짧은 밥 소리가 와도 보상의 깊이 · 길이를 줄이지 않는다
    const after = applyDuck(both, 'action', 0.3);
    expect(after.ambient).toBe(DUCK.reward.ambient);
    expect(after.until).toBeCloseTo(0.2 + DUCK.reward.holdS);
  });
  it('끝난 더킹은 새 더킹에 깊이를 물려주지 않는다', () => {
    const old = applyDuck(DUCK_NONE, 'reward', 0);
    const later = applyDuck(old, 'action', 5);
    expect(later.ambient).toBe(DUCK.action.ambient);
  });
});
