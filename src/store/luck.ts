// 「유난히 잘 나온 판」(변동 보상 + 천장) — 순수. 가루 · 해금 없이 기쁨과 도감 기록만 준다.
// 결정적: 같은 굽기 순간 · 같은 르방 · 같은 누적이면 같은 결과(다시 불러와도 결과가 바뀌지 않는다).
import { SPECIAL_BAKE_CHANCE, SPECIAL_BAKE_PITY } from '../sim/constants';

/** 정수 셋 → 0~1. 32비트 섞기(murmur fmix 결) — 시각 차이 1ms에도 고르게 흩어진다 */
export function luck01(a: number, b: number, c: number): number {
  let h = 0x9e3779b9 ^ Math.floor(a % 4294967296);
  h = Math.imul(h ^ Math.floor(b % 4294967296), 0x85ebca6b);
  h ^= h >>> 13;
  h = Math.imul(h ^ Math.floor(c), 0xc2b2ae35);
  h ^= h >>> 16;
  h = Math.imul(h, 0x27d4eb2f);
  h ^= h >>> 15;
  return (h >>> 0) / 4294967296;
}

/** miss = 「최고」인데 특별이 안 나온 굽기가 이어진 수. 천장에 닿으면 반드시 */
export function rollSpecial(miss: number, r: number): boolean {
  return miss >= SPECIAL_BAKE_PITY || r < SPECIAL_BAKE_CHANCE;
}
