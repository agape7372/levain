// 덮개 걷기 관용 — 빠른 플릭만이 아니라 느린 들어 올리기 · 흔들린 탭도 걷는다
import { describe, it, expect } from 'vitest';
import { uncoverIntent } from '../src/render/input';

describe('uncoverIntent', () => {
  it('위로 40px 넘게 — 빠르든 느리든 걷는다', () => {
    expect(uncoverIntent(-60, 60, 120)).toBe(true);
    expect(uncoverIntent(-60, 62, 900)).toBe(true);
  });
  it('넉넉한 탭 — 조금 흔들리거나 조금 길어도 걷는다', () => {
    expect(uncoverIntent(-2, 12, 420)).toBe(true);
  });
  it('아래로 끌기 · 길게 누르기는 걷지 않는다', () => {
    expect(uncoverIntent(50, 50, 300)).toBe(false);
    expect(uncoverIntent(0, 4, 1200)).toBe(false);
  });
});
