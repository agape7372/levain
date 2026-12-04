// platform · ui · render 순수 함수 속성 시험 (fast-check) — P9 OTA · P10 ui/format · P12 renderParams · P13 입력 판정.
// 규칙: 고정 seed, 파일 3초 안. 진짜 반례는 it.fails + 바로 위 주석에 최소 반례(「반례 — 코드 판단 필요」).
// P9 범위: 내부 가드(fetchManifest)·compareVersions는 export가 없다 → 공개 함수 signedOk·otaMessage와 initOta(플러그인 목업) 경유로만 본다.
// P13 범위: StirJudge·isSwipeCommit·isUpward(DOM 없이 되는 범위). attachInput(포인터 시퀀스·옆벽 스냅)은 jsdom 필요라 제외.
import fc from 'fast-check';
import { afterAll, beforeEach, describe, expect, it, vi } from 'vitest';

const h = vi.hoisted(() => ({
  calls: [] as string[],
  manifest: null as unknown,
}));
vi.mock('@capgo/capacitor-updater', () => ({
  CapacitorUpdater: {
    notifyAppReady: async () => { h.calls.push('notifyAppReady'); },
    getFailedUpdate: async () => null,
    current: async () => ({ bundle: { version: 'builtin', id: 'builtin' }, native: '1.0.0' }),
    list: async () => ({ bundles: [] }),
    download: async (o: { version: string; url: string }) => { h.calls.push(`download ${o.version} ${o.url}`); return { id: `id-${o.version}`, version: o.version }; },
    next: async (o: { id: string }) => { h.calls.push(`next ${o.id}`); },
    delete: async () => undefined,
  },
}));
vi.mock('@capacitor/preferences', () => ({
  Preferences: { get: async () => ({ value: null }), set: async () => undefined },
}));
vi.mock('../../src/platform/native', () => ({ isNative: () => true }));

import {
  DAY, FIRST_BREAD_STAGE, FLOAT_OK_ACTIVITY, HOUR, RATIOS, SEED_G, SPLIT_MIN_G, TEMP_MULT,
  deriveSnapshot, initialState, planNotifications,
} from '../../src/sim';
import type { FeedRatio, Flour, Location, MoldStage, Phase, SimState, Snapshot } from '../../src/sim';
import { ACID_MAX, MASS_MAX } from '../../src/sim/constants';
import { initOta, otaKeys, otaMessage, signedOk } from '../../src/platform/ota';
import { APP_VERSION } from '../../src/version';
import { copy } from '../../src/ui/copy';
import {
  afterText, agoText, floatText, inPeakBand, peakRangeText, peakUntilText, seasonRow, splitAdvised, statusKey, untilText,
} from '../../src/ui/format';
import { PEAK_CAP, doughHeight, smoothParams, toRenderParams } from '../../src/render/renderParams';
import type { RenderParams } from '../../src/render/renderParams';
import { StirJudge, isSwipeCommit, isUpward } from '../../src/render/input';

// 탐색용: PROPS_SEED·PROPS_SCALE 환경변수로 seed·횟수를 키울 수 있다. 기본(CI)은 고정 seed 20261205, 3초 안.
const SEED = Number(process.env.PROPS_SEED ?? 20261205);
const SCALE = Number(process.env.PROPS_SCALE ?? 1);
const T0 = 1_700_000_000_000;
const MIN = 60_000;
const cfg = (numRuns: number): fc.Parameters<unknown> => ({ seed: SEED, numRuns: Math.ceil(numRuns * SCALE) });

// ════════════════════════════════════════════════════════════════════════════
// P9 OTA 판 목록 서명 · 주소·체크섬 가드 (a16828f · 7eb0389)
// ════════════════════════════════════════════════════════════════════════════
const b64 = (b: ArrayBuffer): string => btoa(String.fromCharCode(...new Uint8Array(b)));
async function pair(): Promise<{ spki: string; priv: CryptoKey }> {
  const k = await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify']);
  return { spki: b64(await crypto.subtle.exportKey('spki', k.publicKey)), priv: k.privateKey };
}
type M = { version: string; url: string; checksum: string };
async function sign(m: M, priv: CryptoKey): Promise<string> {
  return b64(await crypto.subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, priv, new TextEncoder().encode(otaMessage(m))));
}
const shippedKeys = [...otaKeys];
const mine = await pair(); // 평시
const spare = await pair(); // 예비
const theirs = await pair(); // 목록 밖(남의 키)
otaKeys.splice(0, otaKeys.length, mine.spki, spare.spki);
afterAll(() => void otaKeys.splice(0, otaKeys.length, ...shippedKeys));

const OTA_BASE = 'https://levain-ota.vercel.app';
const hex64 = fc.stringMatching(/^[0-9a-f]{64}$/);
const semver = fc.tuple(fc.nat({ max: 99 }), fc.nat({ max: 99 }), fc.nat({ max: 99 })).map((t) => t.join('.'));
const manifestArb: fc.Arbitrary<M> = fc.record({ version: semver, url: fc.stringMatching(/^[a-z0-9./_-]{1,40}$/).map((s) => `${OTA_BASE}/bundles/${s}`), checksum: hex64 });
const field = fc.constantFrom<'version' | 'url' | 'checksum'>('version', 'url', 'checksum');
/** 서명 뒤에 한 필드만 바꾼다 — 원래 값과 다른 값으로 */
const alt = (f: 'version' | 'url' | 'checksum', orig: string): fc.Arbitrary<string> =>
  (f === 'version' ? fc.string({ maxLength: 12 }) : f === 'url' ? fc.stringMatching(/^[a-z0-9./_-]{0,30}$/) : fc.stringMatching(/^[0-9a-f]{0,70}$/)).filter((v) => v !== orig);

describe('P9 OTA 판 목록 서명 (a16828f · 7eb0389)', () => {
  it('평시·예비 키로 서명한 판은 signedOk true [P9 · a16828f]', async () => {
    await fc.assert(
      fc.asyncProperty(manifestArb, fc.boolean(), async (m, usePrimary) => {
        const sig = await sign(m, usePrimary ? mine.priv : spare.priv);
        expect(await signedOk({ ...m, sig })).toBe(true);
      }),
      cfg(25),
    );
  });

  it('version·url·checksum 중 하나라도 바꾸면 signedOk false [P9 · a16828f · 7eb0389]', async () => {
    await fc.assert(
      fc.asyncProperty(
        manifestArb, field, fc.nat({ max: 1000 }),
        async (m, f, pick) => {
          const sig = await sign(m, mine.priv);
          const [other] = fc.sample(alt(f, m[f]), { seed: SEED + pick, numRuns: 1 });
          expect(await signedOk({ ...m, [f]: other, sig })).toBe(false);
        },
      ),
      cfg(40),
    );
  });

  it('sig를 바꾸거나 없애면 false: 한 글자 변조 · 빈·비문자열 · 목록 밖 키 서명 [P9 · a16828f]', async () => {
    const B64 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';
    await fc.assert(
      fc.asyncProperty(manifestArb, fc.nat({ max: 79 }), fc.nat({ max: 63 }), fc.constantFrom<unknown>(undefined, null, '', 1, true, {}, []), async (m, pos, c, junk) => {
        const sig = await sign(m, mine.priv);
        const ch = B64[c];
        const tampered = ch === sig[pos] ? `${sig.slice(0, pos)}${B64[(c + 1) % 64]}${sig.slice(pos + 1)}` : `${sig.slice(0, pos)}${ch}${sig.slice(pos + 1)}`;
        expect(await signedOk({ ...m, sig: tampered })).toBe(false);
        expect(await signedOk({ ...m, sig: junk })).toBe(false);
        expect(await signedOk({ ...m, sig: await sign(m, theirs.priv) })).toBe(false);
      }),
      cfg(30),
    );
  });

  // ── initOta 경유(플러그인 목업): 서명이 맞아도 url·checksum 가드가 막는다 ──
  const bump = (n: number): string => {
    const [a, b, c] = APP_VERSION.split('.').map(Number);
    return `${a}.${b}.${c + n}`;
  };
  async function boot(until?: () => boolean): Promise<void> {
    vi.useFakeTimers();
    initOta();
    await vi.advanceTimersByTimeAsync(3500);
    vi.useRealTimers();
    for (let i = 0; i < 100 && until && !until(); i++) await new Promise((r) => setTimeout(r, 5));
    if (!until) await new Promise((r) => setTimeout(r, 45));
  }
  const downloads = (): string[] => h.calls.filter((c) => c.startsWith('download'));
  beforeEach(() => {
    h.calls.length = 0;
    vi.stubGlobal('fetch', async () => ({ ok: true, json: async () => h.manifest }));
  });

  it('정상 판(서명·주소·체크섬 통과)은 정확히 그 주소로 받고 다음 시작에 예약한다 [P9 · 7eb0389 · a16828f]', async () => {
    await fc.assert(
      fc.asyncProperty(fc.integer({ min: 1, max: 40 }), hex64, fc.stringMatching(/^[a-z0-9]{1,12}$/), async (n, sum, name) => {
        h.calls.length = 0;
        const m: M = { version: bump(n), url: `${OTA_BASE}/bundles/${name}.zip`, checksum: sum };
        h.manifest = { ...m, sig: await sign(m, mine.priv) };
        await boot(() => h.calls.some((c) => c.startsWith('next')));
        expect(downloads()).toEqual([`download ${m.version} ${m.url}`]);
      }),
      cfg(6),
    );
  });

  it('서명이 맞아도 OTA_BASE/bundles/ 밖 주소 · 64자 소문자 hex 아닌 체크섬은 거부 [P9 · 7eb0389 · T2-20]', async () => {
    const badUrl = fc.oneof(
      fc.constantFrom('http://evil.example/x.zip', `${OTA_BASE}/x.zip`, `${OTA_BASE}/bundle/x.zip`, `${OTA_BASE}.evil.com/bundles/x.zip`, 'https://levain-ota.vercel.app/bundles', '', 'x'),
      fc.stringMatching(/^[a-z0-9:/.]{0,30}$/).filter((s) => !s.startsWith(`${OTA_BASE}/bundles/`)),
    );
    const badSum = fc.oneof(
      fc.constantFrom('', 'a'.repeat(63), 'a'.repeat(65), 'A'.repeat(64), `${'a'.repeat(63)}g`, `${'a'.repeat(64)}\n`, ` ${'a'.repeat(63)}`),
      fc.stringMatching(/^[0-9a-fA-F]{0,80}$/).filter((s) => !/^[0-9a-f]{64}$/.test(s)),
    );
    await fc.assert(
      fc.asyncProperty(fc.boolean(), badUrl, badSum, fc.stringMatching(/^[a-z0-9]{1,8}$/), async (breakUrl, url, sum, name) => {
        h.calls.length = 0;
        const m: M = {
          version: bump(1),
          url: breakUrl ? url : `${OTA_BASE}/bundles/${name}.zip`,
          checksum: breakUrl ? 'b'.repeat(64) : sum,
        };
        h.manifest = { ...m, sig: await sign(m, mine.priv) }; // 서명은 유효하다 — 거부 사유가 가드뿐이다
        await boot();
        expect(h.calls.filter((c) => c !== 'notifyAppReady')).toEqual([]);
      }),
      cfg(10),
    );
  });

  it('서명 뒤 판 번호·주소·체크섬 바꿔치기는 initOta도 받지 않는다(가드는 통과하는 값으로) [P9 · a16828f]', async () => {
    await fc.assert(
      fc.asyncProperty(fc.integer({ min: 1, max: 20 }), fc.constantFrom<'version' | 'url' | 'checksum'>('version', 'url', 'checksum'), hex64, async (n, f, sum2) => {
        h.calls.length = 0;
        const m: M = { version: bump(n), url: `${OTA_BASE}/bundles/${n}.zip`, checksum: 'a'.repeat(64) };
        const sig = await sign(m, mine.priv);
        const swapped = { ...m, ...(f === 'version' ? { version: bump(n + 1) } : f === 'url' ? { url: `${OTA_BASE}/bundles/${n}x.zip` } : { checksum: sum2 === m.checksum ? 'c'.repeat(64) : sum2 }) };
        h.manifest = { ...swapped, sig };
        await boot();
        expect(h.calls.filter((c) => c !== 'notifyAppReady')).toEqual([]);
      }),
      cfg(8),
    );
  });
});

// ════════════════════════════════════════════════════════════════════════════
// P10 ui/format.ts 시간·문구 규칙 (9d55b93 · 887195c · 75f2586 · 8cb58ec · 97ebfbc)
// ════════════════════════════════════════════════════════════════════════════
/** 시간 문구 → 분. 「방금」 · 「곧」 = 0. 알 수 없는 꼴이면 NaN */
function minutesOf(text: string): number {
  if (text === copy.time.justNow || text === copy.time.soon) return 0;
  let m = /^(\d+)분$/.exec(text);
  if (m) return Number(m[1]);
  m = /^(\d+)시간( 반)?$/.exec(text);
  if (m) return Number(m[1]) * 60 + (m[2] ? 30 : 0);
  m = /^(\d+)일( 반)?$/.exec(text);
  if (m) return Number(m[1]) * 1440 + (m[2] ? 720 : 0);
  return NaN;
}
/** spanText가 말하는 칸의 크기(분) — 내림 오차 상한 */
const granMin = (min: number): number => (min < 2 ? 2 : min < 60 ? 1 : min < 600 ? 30 : min < 2880 ? 60 : 720);

describe('P10 시간 문구 (9d55b93 R-04/R-05 · 887195c A3-14 · 75f2586 L1)', () => {
  const diffArb = fc.integer({ min: 0, max: 60 * DAY });

  it('agoText: 실제보다 길게 말하지 않고(내림) 오차는 칸 크기 안, 「방금」은 2분 아래만, 「곧」은 말하지 않는다 [P10 · 887195c · 9d55b93 · A3-14]', () => {
    fc.assert(
      fc.property(diffArb, (diff) => {
        const text = agoText(T0 - diff, T0);
        const min = minutesOf(text);
        expect(Number.isNaN(min)).toBe(false);
        expect(min).toBeLessThanOrEqual(diff / MIN + 1e-3); // 내림: 실제보다 길게 말하지 않는다
        expect(diff / MIN - min).toBeLessThan(granMin(min <= 0 ? 0 : Math.max(min, diff / MIN)) + 1e-3);
        expect(text === copy.time.justNow).toBe(diff < 2 * MIN);
        expect(text).not.toBe(copy.time.soon);
      }),
      cfg(500),
    );
  });

  it('agoText: 시간이 지날수록 줄지 않고, 미래 시각(시계 어긋남)은 「방금」이다 [P10 · 887195c]', () => {
    fc.assert(
      fc.property(diffArb, diffArb, fc.integer({ min: 1, max: 30 * DAY }), (a, b, future) => {
        const [lo, hi] = a <= b ? [a, b] : [b, a];
        expect(minutesOf(agoText(T0 - lo, T0))).toBeLessThanOrEqual(minutesOf(agoText(T0 - hi, T0)));
        expect(agoText(T0 + future, T0)).toBe(copy.time.justNow);
      }),
      cfg(300),
    );
  });

  it('untilText·afterText: 2분 안 미래는 「곧」 하나, 그 밖은 시간 문구 — 「방금」·「곧 뒤쯤」·「방금 뒤쯤」 없음 [P10 · 75f2586 · 9d55b93 · L1]', () => {
    fc.assert(
      fc.property(fc.integer({ min: 0, max: 30 * DAY }), (diff) => {
        const u = untilText(T0 + diff, T0);
        const a = afterText(T0 + diff, T0);
        expect(u).not.toBe(copy.time.justNow);
        expect(a).not.toContain(copy.time.justNow);
        expect(a).not.toContain(`${copy.time.soon} 뒤쯤`);
        if (diff < 2 * MIN) {
          expect(u).toBe(copy.time.soon);
          expect(a).toBe(copy.time.soon);
        } else {
          expect(u).not.toBe(copy.time.soon);
          expect(a).toBe(copy.observe.after(u));
          const min = minutesOf(u);
          expect(min).toBeLessThanOrEqual(diff / MIN + 1e-3);
          expect(diff / MIN - min).toBeLessThan(granMin(Math.max(min, 2)) + 1e-3);
        }
      }),
      cfg(500),
    );
  });

  it('untilText는 남은 시간이 늘어도 줄지 않는다(단조) [P10 · 887195c]', () => {
    fc.assert(
      fc.property(fc.integer({ min: 0, max: 30 * DAY }), fc.integer({ min: 0, max: 30 * DAY }), (a, b) => {
        const [lo, hi] = a <= b ? [a, b] : [b, a];
        expect(minutesOf(untilText(T0 + lo, T0))).toBeLessThanOrEqual(minutesOf(untilText(T0 + hi, T0)));
      }),
      cfg(300),
    );
  });

  it('peakUntilText: 15분 이상은 30분 단위 반올림(오차 ≤15분, 길게든 짧게든), 그 아래는 분 내림·2분 안은 「곧」 [P10 · 9d55b93 · R-04]', () => {
    fc.assert(
      fc.property(fc.integer({ min: 0, max: 9 * HOUR + 29 * MIN }), (diff) => {
        const text = peakUntilText(T0 + diff, T0);
        const min = minutesOf(text);
        if (diff < 2 * MIN) expect(text).toBe(copy.time.soon);
        else if (diff < 15 * MIN) {
          expect(min).toBeLessThanOrEqual(diff / MIN + 1e-3);
          expect(diff / MIN - min).toBeLessThan(1 + 1e-3);
        } else {
          expect(min % 30).toBe(0);
          expect(Math.abs(min - diff / MIN)).toBeLessThanOrEqual(15 + 1e-3);
        }
      }),
      cfg(500),
    );
  });

  it('peakUntilText: 어떤 간격에서도 단조 · 반올림이 실제보다 15분 넘게 길어지지 않는다 [P10 · 9d55b93 · R-04]', () => {
    fc.assert(
      fc.property(fc.integer({ min: 0, max: 30 * DAY }), fc.integer({ min: 0, max: 30 * DAY }), (a, b) => {
        const [lo, hi] = a <= b ? [a, b] : [b, a];
        const mLo = minutesOf(peakUntilText(T0 + lo, T0));
        const mHi = minutesOf(peakUntilText(T0 + hi, T0));
        expect(mLo).toBeLessThanOrEqual(mHi);
        expect(mHi).toBeLessThanOrEqual(hi / MIN + 15 + 1e-3);
      }),
      cfg(300),
    );
  });

  it('peakRangeText: 시작이 2분 안이면 「곧 한창때예요」, 아니면 「A~B 뒤쯤」이고 A ≤ B에 「곧」·「방금」이 안 낀다 [P10 · 9d55b93 · 75f2586 · L1]', () => {
    fc.assert(
      fc.property(fc.integer({ min: -DAY, max: 2 * DAY }), fc.integer({ min: 0, max: 12 * HOUR }), (a, len) => {
        const peakAt = T0 + a;
        const text = peakRangeText(peakAt, peakAt + len, T0);
        if (a < 2 * MIN) {
          expect(text).toBe(copy.observe.peakSoon);
          return;
        }
        const m = /^(.+)~(.+) 뒤쯤 가장 부풀어요$/.exec(text);
        expect(m).not.toBeNull();
        const [, from, to] = m!;
        for (const t of [from, to]) {
          expect(t).not.toBe(copy.time.soon);
          expect(t).not.toBe(copy.time.justNow);
          expect(Number.isNaN(minutesOf(t))).toBe(false);
        }
        expect(minutesOf(from)).toBeLessThanOrEqual(minutesOf(to));
      }),
      cfg(400),
    );
  });
});

const phaseArb = fc.constantFrom<Phase>('active', 'hungry', 'sour', 'dormant', 'moldy');
const moldArb = fc.constantFrom<MoldStage>('none', 'spot', 'spread', 'dead');

describe('P10 문구 게이트 (75f2586 · 8cb58ec · 97ebfbc · 0526a94)', () => {
  it('floatText: 이미 뗄 수 있거나 한창때가 지났거나 뗄 몫이 없거나 빵 전 집이면 「곧」을 말하지 않는다 [P10 · 75f2586 · N-M1]', () => {
    const snap = fc.record({
      activity: fc.double({ min: 0, max: 1, noNaN: true }),
      canSplit: fc.boolean(),
      mass: fc.integer({ min: SEED_G, max: MASS_MAX }),
      peakAt: fc.integer({ min: -20 * HOUR, max: 20 * HOUR }),
      len: fc.integer({ min: 0, max: 10 * HOUR }),
    });
    fc.assert(
      fc.property(snap, fc.integer({ min: -2 * HOUR, max: 40 * HOUR }), fc.integer({ min: 0, max: 5 }), (p, now, hs) => {
        const s = { activity: p.activity, canSplit: p.canSplit, mass: p.mass, peakAt: T0 + p.peakAt, peakEndAt: T0 + p.peakAt + p.len };
        const text = floatText(s, T0 + now, hs);
        if (text === copy.observe.floatSoon) {
          expect(s.canSplit).toBe(false);
          expect(T0 + now).toBeLessThan(s.peakEndAt);
          expect(s.mass - SEED_G).toBeGreaterThanOrEqual(SPLIT_MIN_G);
          expect(splitAdvised(hs)).toBe(true);
        }
        if (text === copy.observe.floatOk) {
          expect(s.canSplit && inPeakBand(s, T0 + now) && splitAdvised(hs)).toBe(true);
        }
        expect(text === copy.observe.floatNotYet).toBe(s.activity < FLOAT_OK_ACTIVITY);
      }),
      cfg(500),
    );
  });

  it('seasonRow: 휴면·시큼·반점·곰팡이가 하나라도 있으면 가짜 부풀기·잠잠기 안심 말을 하지 않는다 [P10 · 8cb58ec · 97ebfbc]', () => {
    fc.assert(
      fc.property(phaseArb, moldArb, fc.boolean(), fc.integer({ min: 0, max: 5 }), (phase, moldStage, fakeRise, stage) => {
        const r = seasonRow({ phase, moldStage, fakeRise, stage });
        const calm = moldStage === 'none' && (phase === 'active' || phase === 'hungry');
        if (!calm) expect(r).toBeNull();
        if (r === 'fakeRise') expect(fakeRise && calm).toBe(true);
        if (r === 'quiet') expect(stage === 1 && calm && !fakeRise).toBe(true);
        if (calm && fakeRise) expect(r).toBe('fakeRise');
      }),
      cfg(300),
    );
  });

  it('splitAdvised: 빵 전 집은 false, 단조이며 알림의 peak/peakSplit 선택과 같은 값이다 [P10 · 887195c · A3-07]', () => {
    fc.assert(
      fc.property(fc.integer({ min: 0, max: 5 }), (hs) => {
        expect(splitAdvised(hs)).toBe(hs >= FIRST_BREAD_STAGE);
        if (hs > 0) expect(splitAdvised(hs - 1) && !splitAdvised(hs)).toBe(false);
        // 알림: 한창때 슬롯의 문구 키가 같은 기준을 쓴다(조용시간 없음 → 슬롯이 살아 있다)
        const plan = planNotifications(initialState(T0), T0, { peakOptIn: true, splitAdvised: splitAdvised(hs), quietStartH: 0, quietEndH: 0 });
        const slot = plan.slots.find((s) => s.copyKey === 'peak' || s.copyKey === 'peakSplit');
        expect(slot).toBeDefined();
        expect(slot!.copyKey).toBe(splitAdvised(hs) ? 'peakSplit' : 'peak');
      }),
      cfg(12),
    );
  });

  it('statusKey: 한창(peak)은 활발 + 피크 밴드 안에서만, 휴면 중 반점은 반점 문구, 모든 키는 copy.phase에 있다 [P10 · 75f2586 · 0526a94 · S-M1]', () => {
    fc.assert(
      fc.property(
        phaseArb, moldArb, fc.double({ min: 0, max: 1, noNaN: true }), fc.constantFrom('flour', 'yogurt', 'vinegar', 'sharp', 'acetone') as fc.Arbitrary<Snapshot['smell']>,
        fc.integer({ min: -5 * HOUR, max: 5 * HOUR }), fc.integer({ min: 0, max: 5 * HOUR }), fc.integer({ min: -6 * HOUR, max: 6 * HOUR }),
        (phase, moldStage, dormancy, smell, peakAt, len, now) => {
          const s = { phase, dormancy, moldStage, smell, peakAt: T0 + peakAt, peakEndAt: T0 + peakAt + len };
          const key = statusKey(s, T0 + now);
          expect(Object.keys(copy.phase)).toContain(key);
          if (key === 'peak') expect(phase === 'active' && inPeakBand(s, T0 + now)).toBe(true);
          if (phase === 'active') expect(key).toBe(inPeakBand(s, T0 + now) ? 'peak' : 'active');
          if (phase === 'dormant' && moldStage === 'spot') expect(key).toBe('moldSpot');
          if (phase === 'dormant' && moldStage === 'spread') expect(key).toBe('moldSpread');
          expect(inPeakBand(s, T0 + now)).toBe(s.peakAt <= T0 + now && T0 + now < s.peakEndAt);
        },
      ),
      cfg(400),
    );
  });
});

// ════════════════════════════════════════════════════════════════════════════
// P12 render/renderParams.ts (8cb58ec · dd6c1e9 · 60dd683 · 10f5c3a)
// ════════════════════════════════════════════════════════════════════════════
const ratioKeys = Object.keys(RATIOS) as FeedRatio[];
const locKeys = Object.keys(TEMP_MULT) as Location[];
const stateArb: fc.Arbitrary<SimState> = fc
  .record({
    feedRatio: fc.constantFrom(...ratioKeys),
    flour: fc.constantFrom<Flour>('white', 'wholewheat', 'rye'),
    location: fc.constantFrom(...locKeys),
    reviveProgress: fc.constantFrom<0 | 1>(0, 1),
    maturity: fc.integer({ min: 0, max: 60 }),
    acidity: fc.double({ min: 0, max: ACID_MAX, noNaN: true }),
    mass: fc.integer({ min: SEED_G, max: MASS_MAX }),
    createdAt: fc.integer({ min: T0 - 60 * DAY, max: T0 }),
    effBaseMs: fc.oneof(fc.constant(0), fc.integer({ min: 0, max: 30 * HOUR })),
  })
  .map((p) => ({ ...initialState(T0), ...p }));
/** 현실 분포: 급여 직후부터 60일(냉장 ×10), 휴면·곰팡이 사망까지 */
const snapArb: fc.Arbitrary<Snapshot> = fc
  .tuple(stateArb, fc.integer({ min: 0, max: 60 * DAY }))
  .map(([s, d]) => deriveSnapshot(s, T0 + (s.location === 'fridge' ? d * 10 : d)));

const unit = (v: number): boolean => v >= 0 && v <= 1;
const RANGES: Array<[keyof RenderParams, number, number]> = [
  ['breatheAmp', 0, 0.055], ['breathePeriod', 2.6, 7.0], ['noiseSpeed', 0, 1.6], ['bubbleDensity', 0, 1],
  ['bubbleScale', 0.3, 1.5], ['specStr', 0.1, 1.0], ['crust', 0, 0.8], ['height', 0, PEAK_CAP], ['hoochAmt', 0, 1],
  ['wet', 0, 1], ['ripe', 0, 1], ['collapse', 0, 1], ['mold', 0, 1], ['kahm', 0, 1], ['levelness', 0, 1],
  ['fluidity', 0, 1], ['cohesion', 0, 1], ['elasticity', 0, 1], ['pull', 0, 0.028], ['wallCells', 0, 1],
  ['cellFreq', 34, 80], ['markHeight', 0, PEAK_CAP], ['residue', 0, 1], ['vigor', 0, 1], ['pinholes', 0, 1],
  ['foam', 0, 1], ['sink', 0, 1], ['stir', 0, 1], ['chill', 0, 1], ['warm', 0, 1],
  ['grabMax', 0.06, 0.62], ['grabCreepGain', 0, 1], ['grabReturnZeta', 0.94, 1.07],
];
/** 범위 밖 항목 목록(비면 통과) — 핫루프에서 expect를 쓰지 않으려고 모아서 한 번에 단언한다. loose = 말이 안 되는 Snapshot 조합도 받는 직접 fuzz용 */
function rangeProblems(p: RenderParams, loose = false): string[] {
  const bad: string[] = [];
  for (const [k, v] of Object.entries(p)) {
    if (Array.isArray(v)) for (const c of v) { if (!(Number.isFinite(c) && unit(c))) bad.push(`color ${k}=${c}`); }
    else if (!Number.isFinite(v)) bad.push(`${k}=${v}`);
  }
  for (const [k, lo, hi0] of RANGES) {
    // grabMax 상한 0.62는 현실 조합에서의 값 — 직접 fuzz(활발 0.6 + 배고픔 1 같은 불가능 조합)는 식의 상한 0.92까지 본다
    const hi = loose && k === 'grabMax' ? 0.92 : hi0;
    const v = p[k] as number;
    if (!(v >= lo - 1e-9 && v <= hi + 1e-9)) bad.push(`${k}=${v} ∉ [${lo},${hi}]`);
  }
  return bad;
}

describe('P12 toRenderParams (8cb58ec · dd6c1e9 · 60dd683 · 10f5c3a)', () => {
  it('실제 sim 분포의 모든 스냅샷에서 전 스칼라가 유한하고 정의 범위 안이다 [P12 · 60dd683 · 10f5c3a]', () => {
    fc.assert(fc.property(snapArb, (s) => { expect(rangeProblems(toRenderParams(s))).toEqual([]); }), cfg(500));
  });

  it('Snapshot 필드를 직접 흔들어도(경계 포함) 범위가 깨지지 않는다 [P12 · 60dd683]', () => {
    fc.assert(
      fc.property(
        snapArb,
        fc.record({
          activity: fc.double({ min: 0, max: 1, noNaN: true }), hunger: fc.double({ min: 0, max: 1, noNaN: true }),
          sourness: fc.double({ min: 0, max: 1, noNaN: true }), dormancy: fc.double({ min: 0, max: 1, noNaN: true }),
          hooch: fc.double({ min: 0, max: 1, noNaN: true }), mold01: fc.double({ min: 0, max: 1, noNaN: true }),
          riseFill: fc.double({ min: 0.5, max: 2, noNaN: true }), peakFill: fc.double({ min: 1, max: 2, noNaN: true }),
          massRatio: fc.double({ min: 0, max: 1, noNaN: true }),
          stage: fc.integer({ min: 0, max: 5 }), kahm: fc.boolean(), fakeRise: fc.boolean(), moldStage: moldArb, phase: phaseArb,
        }),
        (base, patch) => { expect(rangeProblems(toRenderParams({ ...base, ...patch }), true)).toEqual([]); },
      ),
      cfg(400),
    );
  });

  it('곰팡이 반점 이상이면 mold ≥ 0.25(예고는 보여야 한다), 곰팡이 없음이면 0 [P12 · dd6c1e9]', () => {
    fc.assert(
      fc.property(snapArb, (s) => {
        const p = toRenderParams(s);
        if (s.moldStage === 'none') expect(p.mold).toBe(0);
        else expect(p.mold).toBeGreaterThanOrEqual(0.25);
      }),
      cfg(600),
    );
  });

  it('죽은 분기와 살아 있는 표면 신호는 상호배타: 휴면 끝·kahm·곰팡이 확정이면 기공·바늘구멍·거품·꺼짐·물결이 0 [P12 · 60dd683 · 8cb58ec]', () => {
    fc.assert(
      fc.property(snapArb, (s) => {
        const p = toRenderParams(s);
        if (s.dormancy >= 1 || s.kahm || s.phase === 'moldy') {
          for (const k of ['wallCells', 'pinholes', 'foam', 'sink', 'stir'] as const) expect(p[k], k).toBe(0);
        }
        if (s.phase === 'moldy') {
          expect(p.breatheAmp).toBe(0);
          expect(p.noiseSpeed).toBe(0);
          expect(p.bubbleDensity).toBe(0);
          expect(p.crust).toBeCloseTo(0.8, 12);
        }
        expect(p.crust).toBeCloseTo(0.8 * Math.min(1, Math.max(s.dormancy, s.phase === 'moldy' ? 1 : 0)), 12);
        expect(p.kahm).toBe(s.kahm ? 1 : 0);
      }),
      cfg(600),
    );
  });

  it('doughHeight: riseFill·massRatio에 단조, ≤ PEAK_CAP, 가짜 부풀기 사이클은 정상 피크보다 낮다 [P12 · 60dd683]', () => {
    const rf = fc.double({ min: 0.4, max: 2.2, noNaN: true });
    const mr = fc.double({ min: 0, max: 1.2, noNaN: true });
    const st = fc.integer({ min: 0, max: 5 });
    const pf = fc.double({ min: 1, max: 2, noNaN: true });
    fc.assert(
      fc.property(rf, rf, mr, mr, st, pf, (r1, r2, m1, m2, stage, peak) => {
        const [rLo, rHi] = r1 <= r2 ? [r1, r2] : [r2, r1];
        const [mLo, mHi] = m1 <= m2 ? [m1, m2] : [m2, m1];
        const hRise = [doughHeight(rLo, m1, stage, peak), doughHeight(rHi, m1, stage, peak)];
        const hMass = [doughHeight(r1, mLo, stage, peak), doughHeight(r1, mHi, stage, peak)];
        expect(hRise[0]).toBeLessThanOrEqual(hRise[1] + 1e-12);
        expect(hMass[0]).toBeLessThanOrEqual(hMass[1] + 1e-12);
        for (const v of [...hRise, ...hMass]) expect(v >= 0 && v <= PEAK_CAP).toBe(true);
        expect(doughHeight(r1, m1, stage, 1.75)).toBeLessThanOrEqual(doughHeight(r1, m1, stage, 1) + 1e-12);
      }),
      cfg(500),
    );
    for (const bad of [NaN, Infinity, -Infinity]) expect(Number.isFinite(doughHeight(bad, bad, 0, 1))).toBe(true);
  });

  it('smoothParams: 모든 키를 보간하고(빠뜨린 키 없음) 목표와 현재 사이에 머문다, 충분히 길면 목표로 간다 [P12 · 60dd683]', () => {
    fc.assert(
      fc.property(snapArb, snapArb, fc.double({ min: 0, max: 6, noNaN: true }), (a, b, dt) => {
        const cur = toRenderParams(a);
        const target = toRenderParams(b);
        const out = smoothParams(cur, target, dt);
        expect(Object.keys(out).sort()).toEqual(Object.keys(target).sort());
        for (const k of Object.keys(target) as (keyof RenderParams)[]) {
          const tv = target[k];
          const cv = cur[k];
          const ov = out[k];
          const pairs: Array<[number, number, number]> = Array.isArray(tv)
            ? tv.map((t, i): [number, number, number] => [t, (cv as number[])[i], (ov as number[])[i]])
            : [[tv, cv as number, ov as number]];
          for (const [t, c, o] of pairs) {
            expect(Number.isFinite(o), String(k)).toBe(true);
            expect(o >= Math.min(t, c) - 1e-9 && o <= Math.max(t, c) + 1e-9, `${String(k)} 범위 밖`).toBe(true);
          }
        }
        // 충분히 길면 모든 키가 목표에 닿는다 — 보간 목록에서 빠진 키는 여기서 걸린다
        const far = smoothParams(cur, target, 1e9);
        for (const k of Object.keys(target) as (keyof RenderParams)[]) {
          const f = far[k];
          if (Array.isArray(f)) f.forEach((v, i) => expect(v, String(k)).toBeCloseTo((target[k] as number[])[i], 12));
          else expect(f as number, String(k)).toBeCloseTo(target[k] as number, 12);
        }
        // 같은 값이면 목표 객체 자체를 돌려준다(매 프레임 할당 정지, A1-20)
        expect(smoothParams(target, target, dt)).toBe(target);
      }),
      cfg(200),
    );
  });

  it('smoothParams: dt를 쪼개도 합친 것과 같다(스냅 허용오차 안) [P12 · 60dd683]', () => {
    fc.assert(
      fc.property(snapArb, snapArb, fc.double({ min: 0.001, max: 3, noNaN: true }), fc.double({ min: 0.001, max: 3, noNaN: true }), (a, b, d1, d2) => {
        const cur = toRenderParams(a);
        const target = toRenderParams(b);
        const split = smoothParams(smoothParams(cur, target, d1), target, d2);
        const whole = smoothParams(cur, target, d1 + d2);
        for (const k of Object.keys(target) as (keyof RenderParams)[]) {
          const x = split[k];
          const y = whole[k];
          if (Array.isArray(x)) x.forEach((v, i) => expect(Math.abs(v - (y as number[])[i])).toBeLessThan(3e-4));
          else expect(Math.abs((x as number) - (y as number)), String(k)).toBeLessThan(3e-4);
        }
      }),
      cfg(200),
    );
  });
});

describe('P3 한창때 정의 일치 (0526a94)', () => {
  it('피크 밴드 안의 어느 시각이든 활발 단계이고 inPeakBand가 참이다(홈 「한창」 = 밴드) [P3 · 0526a94 · M2]', () => {
    fc.assert(
      fc.property(stateArb.filter((s) => s.reviveProgress === 0), fc.double({ min: 0, max: 0.999999, noNaN: true }), (s, u) => {
        const s0 = deriveSnapshot(s, s.lastSimulatedAt);
        fc.pre(s0.peakEndAt > s0.peakAt); // 이미 지난 피크(유효시간이 밴드를 넘김)는 밴드가 비어 있다
        const t = s0.peakAt + (s0.peakEndAt - s0.peakAt) * u;
        const snap = deriveSnapshot(s, t);
        expect(snap.peakAt).toBe(s0.peakAt);
        expect(inPeakBand(snap, t)).toBe(true);
        expect(snap.phase).toBe('active');
        expect(statusKey(snap, t)).toBe('peak');
      }),
      cfg(400),
    );
  });
});

// ════════════════════════════════════════════════════════════════════════════
// P13 입력 판정 (a9250b0 · bf59c16 · fcd83cd) — DOM 없이 되는 범위
// ════════════════════════════════════════════════════════════════════════════
type Pt = [number, number];
const polyline = (pts: Pt[]): StirJudge => {
  const j = new StirJudge(pts[0][0], pts[0][1]);
  return j;
};
/** 점열을 먹이고 처음 true가 난 칸(없으면 -1) */
function firstTrue(pts: Pt[], judge = polyline(pts)): number {
  for (let i = 1; i < pts.length; i++) if (judge.push(pts[i][0], pts[i][1])) return i;
  return -1;
}
const coord = fc.integer({ min: -300, max: 300 });

describe('P13 입력 판정 (a9250b0 · bf59c16)', () => {
  it('isSwipeCommit: 좌우 대칭 · 누적 48px 미만이면 방향비와 무관하게 false(8px 방향 비교만으로 잠금 금지) · 늘려도 유지 [P13 · bf59c16]', () => {
    fc.assert(
      fc.property(fc.integer({ min: -400, max: 400 }), fc.integer({ min: -400, max: 400 }), fc.integer({ min: 1, max: 5 }), (dx, dy, k) => {
        const r = isSwipeCommit(dx, dy);
        expect(isSwipeCommit(-dx, dy)).toBe(r);
        expect(isSwipeCommit(dx, -dy)).toBe(r);
        if (Math.abs(dx) < 48) expect(r).toBe(false);
        if (r) expect(isSwipeCommit(dx * k, dy * k)).toBe(true);
        expect(isSwipeCommit(dx, dy)).toBe(r); // 결정론
      }),
      cfg(500),
    );
  });

  it('위로 당김(grab)과 가로 스와이프는 상호배타 — 스와이프이면 위쪽이 아니고, 위쪽 ±35° 안이면 스와이프가 아니다 [P13 · bf59c16]', () => {
    fc.assert(
      fc.property(fc.integer({ min: -400, max: 400 }), fc.integer({ min: -400, max: 400 }), (dx, dy) => {
        if (isSwipeCommit(dx, dy)) expect(isUpward(dx, dy)).toBe(false);
      }),
      cfg(500),
    );
    fc.assert(
      fc.property(fc.double({ min: -35, max: 35, noNaN: true }), fc.double({ min: 32, max: 400, noNaN: true }), (deg, r) => {
        const a = (deg * Math.PI) / 180;
        const dx = r * Math.sin(a);
        const dy = -r * Math.cos(a);
        expect(isUpward(dx, dy)).toBe(true);
        expect(isSwipeCommit(dx, dy)).toBe(false);
      }),
      cfg(400),
    );
    fc.assert(
      fc.property(fc.double({ min: 41, max: 180, noNaN: true }), fc.boolean(), fc.double({ min: 1, max: 400, noNaN: true }), (deg, left, r) => {
        const a = ((left ? -deg : deg) * Math.PI) / 180;
        expect(isUpward(r * Math.sin(a), -r * Math.cos(a))).toBe(false);
      }),
      cfg(300),
    );
  });

  it('StirJudge: 같은 점열은 같은 판정(결정론) · path는 줄지 않고 선분 길이를 넘지 않는다 [P13 · a9250b0]', () => {
    fc.assert(
      fc.property(fc.array(fc.tuple(coord, coord), { minLength: 2, maxLength: 60 }), (pts) => {
        const a = polyline(pts);
        const b = polyline(pts);
        let prev = 0;
        let poly = 0;
        for (let i = 1; i < pts.length; i++) {
          poly += Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]);
          const ra = a.push(pts[i][0], pts[i][1]);
          expect(b.push(pts[i][0], pts[i][1])).toBe(ra);
          expect(a.straight()).toBe(b.straight());
          expect(a.path).toBe(b.path);
          expect(a.path).toBeGreaterThanOrEqual(prev);
          expect(a.path).toBeLessThanOrEqual(poly + 1e-9);
          prev = a.path;
        }
      }),
      cfg(300),
    );
  });

  it('StirJudge: 어느 방향이든 곧은 당김(옆 ±2px · 앞뒤 ±1px 떨림)은 젓기로 넘기지 않는다 [P13 · a9250b0 · M1]', () => {
    fc.assert(
      fc.property(
        fc.double({ min: 0, max: 360, noNaN: true }), fc.double({ min: 2, max: 8, noNaN: true }), fc.integer({ min: 20, max: 120 }),
        fc.array(fc.tuple(fc.double({ min: -2, max: 2, noNaN: true }), fc.double({ min: -1, max: 1, noNaN: true })), { minLength: 121, maxLength: 121 }),
        (deg, step, n, noise) => {
          const a = (deg * Math.PI) / 180;
          const ux = Math.cos(a);
          const uy = Math.sin(a);
          const pts: Pt[] = Array.from({ length: n + 1 }, (_, i): Pt => [
            200 + ux * step * i + (-uy * noise[i][0] + ux * noise[i][1]),
            200 + uy * step * i + (ux * noise[i][0] + uy * noise[i][1]),
          ]);
          expect(firstTrue(pts)).toBe(-1);
        },
      ),
      cfg(400),
    );
  });

  it('StirJudge: 원을 그리면 한 바퀴 안에 젓기로 넘기고, 같은 길 왕복(3구간)도 넘긴다 [P13 · a9250b0 · M1]', () => {
    fc.assert(
      fc.property(fc.integer({ min: 30, max: 120 }), fc.integer({ min: 24, max: 80 }), fc.boolean(), fc.double({ min: 0, max: 6.28, noNaN: true }), (r, steps, cw, phase) => {
        const pts: Pt[] = Array.from({ length: steps + 1 }, (_, i): Pt => {
          const a = phase + (cw ? 1 : -1) * (i / steps) * Math.PI * 2;
          return [200 + Math.cos(a) * r, 200 + Math.sin(a) * r];
        });
        expect(firstTrue(pts)).toBeGreaterThan(0);
      }),
      cfg(200),
    );
    fc.assert(
      fc.property(fc.double({ min: 0, max: 360, noNaN: true }), fc.integer({ min: 30, max: 150 }), (deg, len) => {
        const a = (deg * Math.PI) / 180;
        const at = (s: number): Pt => [200 + Math.cos(a) * s, 200 + Math.sin(a) * s];
        const path: Pt[] = [];
        for (let s = 0; s <= len; s += 4) path.push(at(s));
        for (let s = len; s >= 0; s -= 4) path.push(at(s));
        for (let s = 0; s <= len; s += 4) path.push(at(s));
        expect(firstTrue(path)).toBeGreaterThan(0);
      }),
      cfg(200),
    );
  });
});
