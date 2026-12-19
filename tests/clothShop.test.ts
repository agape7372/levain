// 천 덮개 상점 (경제 싱크 · 2026-12-19) — 값은 가진 천 목록에서 파생(spent 불변), 실패는 무차감,
// 저장 왕복 · 모르는 id · 롤백(키 부재)은 린넨만으로 읽힌다.
import { describe, it, expect } from 'vitest';
import { DAY, HOUR, initialState } from '../src/sim';
import { CLOTH_PRICE } from '../src/sim/constants';
import { FakeClock } from '../src/platform/clock';
import type { StorageAdapter } from '../src/platform/storage';
import { createGameStore, newEnvelope } from '../src/store/gameStore';
import { clothOf, load } from '../src/store/persistence';
import { emptyEconomy } from '../src/store/economy';

const T0 = 1_700_000_000_000;

const memStorage = (): StorageAdapter & { raw: () => string | null } => {
  let v: string | null = null;
  return {
    loadRaw: () => v,
    saveRaw: (json) => { v = json; return true; },
    mirror: () => undefined,
    loadMirror: async () => null,
    raw: () => v,
  };
};

function richStore(exchanged: number, storage = memStorage()) {
  const clock = new FakeClock(T0 + HOUR);
  const env = newEnvelope(T0);
  env.starters[0].sim = { ...initialState(T0), createdAt: T0 - DAY };
  env.shared.economy = { ...emptyEconomy(), exchanged }; // 교환 1회 = 가루 4
  return { store: createGameStore({ clock, storage }, env), storage };
}

describe('천 덮개 상점', () => {
  it('사면 값만큼 잔액이 줄고 바로 덮는다 — spent는 그대로', () => {
    const { store } = richStore(30);
    const before = store.getFlour();
    expect(before).toBeGreaterThanOrEqual(CLOTH_PRICE.gingham);
    expect(store.buyCloth('gingham')).toBe(true);
    expect(store.getFlour()).toBe(before - CLOTH_PRICE.gingham);
    expect(store.getEconomy().spent).toBe(0);
    expect(store.getCloth()).toEqual({ owned: ['gingham'], on: 'gingham' });
    expect(store.buyCloth('gingham')).toBe(false); // 두 번 사지 않는다
    expect(store.buyCloth('linen')).toBe(false);
  });

  it('잔액이 모자라면 무차감 · 무변화', () => {
    const { store } = richStore(0);
    const before = store.getFlour();
    expect(before).toBeLessThan(CLOTH_PRICE.bojagi);
    expect(store.buyCloth('bojagi')).toBe(false);
    expect(store.getFlour()).toBe(before);
    expect(store.getCloth()).toEqual({ owned: [], on: 'linen' });
  });

  it('가진 천만 바꿔 덮는다 — 린넨은 늘 있다', () => {
    const { store } = richStore(30);
    expect(store.wearCloth('indigo')).toBe(false);
    store.buyCloth('indigo');
    expect(store.wearCloth('linen')).toBe(true);
    expect(store.getCloth().on).toBe('linen');
    expect(store.wearCloth('indigo')).toBe(true);
    expect(store.getCloth().on).toBe('indigo');
  });

  it('저장 왕복 — 다시 열어도 같은 천 · 같은 잔액', async () => {
    const storage = memStorage();
    const { store } = richStore(30, storage);
    store.buyCloth('stripe');
    const flour = store.getFlour();
    const back = await load(storage);
    expect(back?.envelope.shared.cloth).toEqual({ owned: ['stripe'], on: 'stripe' });
    const again = createGameStore({ clock: new FakeClock(T0 + 2 * HOUR), storage }, back!.envelope);
    expect(again.getFlour()).toBe(flour);
  });

  it('손상 · 롤백 — 모르는 id · 중복 · 린넨은 버리고, 목록 밖을 덮고 있으면 린넨', () => {
    expect(clothOf(undefined)).toEqual({ owned: [], on: 'linen' });
    expect(clothOf({ owned: ['gingham', 'gingham', 'silk', 'linen', 3], on: 'silk' })).toEqual({ owned: ['gingham'], on: 'linen' });
    expect(clothOf({ owned: ['hemp'], on: 'hemp' })).toEqual({ owned: ['hemp'], on: 'hemp' });
  });
});
