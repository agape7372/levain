// 밥 비율 결과 예고 — 시계 시각 문구(로컬 시각 기준)
import { describe, it, expect } from 'vitest';
import { clockText } from '../src/ui/format';

const at = (d: number, h: number, m = 0): number => new Date(2026, 11, d, h, m).getTime();

describe('clockText', () => {
  it('같은 날 · 다음 날 · 하루 때 · 반', () => {
    expect(clockText(at(19, 19, 40), at(19, 9))).toBe('오늘 저녁 7시 반쯤');
    expect(clockText(at(20, 3, 10), at(19, 21))).toBe('내일 새벽 3시쯤');
    expect(clockText(at(20, 12, 0), at(19, 21))).toBe('내일 낮 12시쯤');
    expect(clockText(at(19, 22, 50), at(19, 9))).toBe('오늘 밤 11시쯤');
  });
  it('모레를 넘으면 상대 시간', () => {
    expect(clockText(at(23, 9), at(19, 9))).toBe('4일');
  });
});
