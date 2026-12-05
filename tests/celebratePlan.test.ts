// 획득 연출 빵 스트립 차례 착지 (src/ui/components/celebrate.ts stripPlan, 전리품 창 규칙 2026-12-06).
// 계약: 칸은 0.15s 간격으로 내려앉고, 「한 단 더」는 해금 단계가 홀로 가장 높은 빵 하나뿐이다.
import { describe, it, expect } from 'vitest';
import { stripPlan } from '../src/ui/components/celebrate';

describe('stripPlan', () => {
  it('0.15s 간격 차례 착지', () => {
    expect(stripPlan([1, 2, 3]).delays).toEqual([250, 400, 550]);
  });
  it('홀로 가장 높은 단계만 귀하다', () => {
    expect(stripPlan([1, 5, 4]).precious).toBe(1);
  });
  it('꼭대기가 둘 이상이거나 칸이 하나면 아무도 아니다', () => {
    expect(stripPlan([4, 4, 3]).precious).toBe(-1);
    expect(stripPlan([5]).precious).toBe(-1);
  });
});
