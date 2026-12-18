import { describe, expect, it } from 'vitest';
import { luck01, rollSpecial } from '../src/store/luck';
import { SPECIAL_BAKE_CHANCE, SPECIAL_BAKE_PITY } from '../src/sim/constants';

describe('유난히 잘 나온 판 — 변동 보상 · 천장', () => {
  it('같은 입력이면 같은 값(다시 불러와도 결과가 바뀌지 않는다)', () => {
    expect(luck01(1794452400000, 1790000000000, 7)).toBe(luck01(1794452400000, 1790000000000, 7));
  });
  it('1ms씩 옮긴 2만 판에서 확률이 공표값 ±1.5%p 안', () => {
    let hit = 0;
    const N = 20000;
    for (let i = 0; i < N; i++) if (luck01(1794452400000 + i * 61, 1790000000000, i % 40) < SPECIAL_BAKE_CHANCE) hit++;
    expect(Math.abs(hit / N - SPECIAL_BAKE_CHANCE)).toBeLessThan(0.015);
  });
  it('천장 — 놓친 수가 천장에 닿으면 운과 상관없이 나온다', () => {
    expect(rollSpecial(SPECIAL_BAKE_PITY, 0.999)).toBe(true);
    expect(rollSpecial(SPECIAL_BAKE_PITY - 1, 0.999)).toBe(false);
  });
  it('어떤 운 줄이든 「최고」 굽기 연속 천장+1판 안에 반드시 한 번', () => {
    for (let s = 0; s < 500; s++) {
      let miss = 0;
      let got = false;
      for (let k = 0; k <= SPECIAL_BAKE_PITY; k++) {
        if (rollSpecial(miss, luck01(1794452400000 + s * 997 + k * 3_600_000, s, k))) {
          got = true;
          break;
        }
        miss++;
      }
      expect(got).toBe(true);
    }
  });
});

// ── 저장소 — 굽기 이벤트 · 도감 · 천장 셈이 한 델타에 ──
import { FakeClock } from '../src/platform/clock';
import type { StorageAdapter } from '../src/platform/storage';
import { createGameStore, newEnvelope } from '../src/store/gameStore';
import { load } from '../src/store/persistence';
import { initialState } from '../src/sim';

describe('유난히 잘 나온 판 — 저장소', () => {
  const T0 = 1_700_000_000_000;
  const HOUR = 3_600_000;
  const mem = (): StorageAdapter & { raw: () => string | null } => {
    let v: string | null = null;
    return { loadRaw: () => v, saveRaw: (j) => { v = j; return true; }, mirror: () => undefined, loadMirror: async () => null, raw: () => v };
  };
  it('「최고」 굽기가 이어지면 천장 안에 반드시 나오고, 도감 · 저장 왕복에 남는다', async () => {
    const storage = mem();
    const clock = new FakeClock(T0 + 5 * HOUR);
    const env = newEnvelope(T0);
    env.starters[0].sim = { ...initialState(T0), createdAt: T0 - 40 * 86_400_000, maturity: 45, mass: 480 };
    const store = createGameStore({ clock, storage }, env);
    let specials = 0;
    for (let i = 0; i <= SPECIAL_BAKE_PITY; i++) {
      store.grantPantry(30); // 레거시 품질 = best
      const ev = store.dispatch({ type: 'bake', recipeId: 'flatbread' });
      const baked = ev.find((e) => e.type === 'baked');
      expect(baked && baked.type === 'baked' && baked.grade).toBe('best');
      if (baked && baked.type === 'baked' && baked.special) specials++;
      clock.advance(37_000);
    }
    expect(specials).toBeGreaterThanOrEqual(1);
    expect(store.getCollection().flatbread.special).toBe(specials);
    expect(store.getEconomy().luckMiss).toBeLessThan(SPECIAL_BAKE_PITY + 1);
    const back = await load(storage);
    expect(back?.envelope.shared.collection.flatbread.special).toBe(specials);
    expect(back?.envelope.shared.economy.luckMiss).toBe(store.getEconomy().luckMiss);
  });
});
