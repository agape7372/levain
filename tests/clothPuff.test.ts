import { describe, expect, it } from 'vitest';
import { clothPuff } from '../src/render/cloth';

describe('천 덮개 숨', () => {
  it('숨 진폭에 비례하고 위로만 부푼다', () => {
    let lo = Infinity;
    let hi = -Infinity;
    for (let t = 0; t < 8; t += 0.05) {
      const v = clothPuff(t, 0.04, 4, 0);
      lo = Math.min(lo, v);
      hi = Math.max(hi, v);
    }
    expect(lo).toBeGreaterThanOrEqual(0);
    expect(hi).toBeCloseTo(0.036, 3);
  });
  it('휴면처럼 숨이 작으면 거의 정지, 상한 0.05', () => {
    expect(clothPuff(1, 0.004, 7, 0)).toBeLessThan(0.004);
    expect(clothPuff(1, 1, 4, Math.PI / 2 - (Math.PI * 2) / 4)).toBeLessThanOrEqual(0.05);
  });
});
