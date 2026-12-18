import { describe, expect, it } from 'vitest';
import { feedOneTap } from '../src/ui/feedFlow';

describe('밥 주기 한 번에', () => {
  it('고를 것이 하나뿐이고 배고프면 창 없이 준다', () => {
    expect(feedOneTap(0, 'hungry')).toBe(true);
    expect(feedOneTap(2, 'sour')).toBe(true);
  });
  it('아직 이를 때(한창 · 부풂 중)는 창이 확인을 겸한다', () => {
    expect(feedOneTap(0, 'active')).toBe(false);
  });
  it('비율 · 냉장 준비가 열리면 언제나 창', () => {
    expect(feedOneTap(3, 'hungry')).toBe(false);
    expect(feedOneTap(5, 'hungry')).toBe(false);
  });
  it('휴면 · 곰팡이는 이 길이 아니다', () => {
    expect(feedOneTap(0, 'dormant')).toBe(false);
    expect(feedOneTap(0, 'moldy')).toBe(false);
  });
});
