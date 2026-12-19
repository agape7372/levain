// 보이지 않는 튜토리얼 판정 — 항아리 손짓 · 레시피 탭 점의 참/거짓 경계 (src/ui/beckon.ts)
import { describe, it, expect } from 'vitest';
import { RECIPES } from '../src/sim';
import type { CollectionEntry } from '../src/sim';
import { beckonJar, recipesDot } from '../src/ui/beckon';

const entry = (): CollectionEntry => ({ bestGrade: 'good', count: 1, firstAt: 0, starterId: 's' });
const ready = { canSplit: true, phase: 'active' } as const;
const cheapest = (stage: number): number =>
  Math.min(...RECIPES.filter((r) => r.kind === 'bread' && r.stage <= stage).map((r) => r.cost));

describe('beckonJar — 첫 떼어 두기 손짓', () => {
  it('떼어 둘 수 있고 통이 비었고 빵이 없으면 참', () => {
    expect(beckonJar(ready, 0, {})).toBe(true);
  });
  it('canSplit이 거짓이면 거짓', () => {
    expect(beckonJar({ ...ready, canSplit: false }, 0, {})).toBe(false);
  });
  it('휴면 · 곰팡이면 거짓', () => {
    expect(beckonJar({ ...ready, phase: 'dormant' }, 0, {})).toBe(false);
    expect(beckonJar({ ...ready, phase: 'moldy' }, 0, {})).toBe(false);
  });
  it('통에 1g이라도 있으면(이미 떼어 둠) 거짓', () => {
    expect(beckonJar(ready, 1, {})).toBe(false);
  });
  it('빵을 구운 적 있으면(통은 다 썼어도) 거짓 — 변형 키 포함', () => {
    expect(beckonJar(ready, 0, { flatbread: entry() })).toBe(false);
    expect(beckonJar(ready, 0, { 'flatbread--honey-loaf': entry() })).toBe(false);
  });
  it('discard 굽기(팬케이크)만 있으면 통을 안 썼으니 참', () => {
    expect(beckonJar(ready, 0, { pancake: entry() })).toBe(true);
  });
});

describe('recipesDot — 첫 굽기 점', () => {
  const stage = 3;
  const need = cheapest(stage);
  it('통이 가장 싼 열린 빵 값 이상이고 빵이 없으면 참', () => {
    expect(recipesDot(stage, need, {})).toBe(true);
    expect(recipesDot(stage, need + 50, {})).toBe(true);
  });
  it('한 칸 모자라면 거짓', () => {
    expect(recipesDot(stage, need - 1, {})).toBe(false);
  });
  it('열린 빵이 없으면(단계 미달) 통이 가득해도 거짓', () => {
    expect(recipesDot(0, 9999, {})).toBe(false);
  });
  it('빵을 한 번 구우면 거짓', () => {
    expect(recipesDot(stage, need, { flatbread: entry() })).toBe(false);
  });
  it('discard만 구웠으면 아직 참', () => {
    expect(recipesDot(stage, need, { pancake: entry() })).toBe(true);
  });
  it('단계가 오르면 더 싼 빵이 열려도 기준은 열린 것 중 최저가', () => {
    expect(recipesDot(5, cheapest(5), {})).toBe(true);
    expect(recipesDot(5, cheapest(5) - 1, {})).toBe(false);
  });
});
