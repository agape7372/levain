import { afterEach, describe, expect, it, vi } from 'vitest';
import { BEACON_FROM, beacon } from '../src/platform/beacon';

const native = (on: boolean): void => {
  (globalThis as unknown as { window: unknown }).window = { Capacitor: { isNativePlatform: () => on } };
};

describe('놀이 흔적', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('처리방침 시행 전 · 브라우저에서는 보내지 않고, 시행 뒤 앱에서만 이름 하나를 보낸다', () => {
    const f = vi.fn(() => Promise.resolve(new Response()));
    vi.stubGlobal('fetch', f);
    native(true);
    beacon('feed', BEACON_FROM - 1);
    native(false);
    beacon('feed', BEACON_FROM);
    expect(f).not.toHaveBeenCalled();
    native(true);
    beacon('feed', BEACON_FROM);
    expect(f).toHaveBeenCalledTimes(1);
    expect(f.mock.calls[0]).toEqual(['https://levain-ota.vercel.app/e/feed', expect.objectContaining({ mode: 'no-cors' })]);
  });
});
