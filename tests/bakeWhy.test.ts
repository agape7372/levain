import { describe, expect, it } from 'vitest';
import { bakeWhy, recipeById } from '../src/sim/recipes';

describe('bakeWhy — 최고가 아닐 때 더 깎인 쪽', () => {
  const baguette = recipeById('baguette')!; // sourRange [10, 35]
  it('최고면 이유가 없다', () => {
    expect(bakeWhy(baguette, 1, 20)).toBeNull();
  });
  it('기운이 모자라면 부풀기', () => {
    expect(bakeWhy(baguette, 0.3, 20)).toBe('rise');
  });
  it('산미가 범위 밖이면 그 방향', () => {
    expect(bakeWhy(baguette, 1, 80)).toBe('sour');
    expect(bakeWhy(baguette, 1, 0)).toBe('mild');
  });
});
