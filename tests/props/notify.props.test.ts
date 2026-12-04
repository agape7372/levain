// 알림 계획 속성 시험 (fast-check) — 정본 입력: BUGS.md P7 · INVARIANTS.md I23~I27.
// 조용시간·하루 상한은 로컬 시각이라 시간대를 Asia/Seoul 로 고정한다(DST 없음).
// C3(미국 동부 3/8 같은 DST 공백 시각에 clampQuiet 이 비멱등 — 끝 시각 02시가 03:00 으로 밀림)는 한국에선 일어나지 않아 시험하지 않는다.
// C4(window·fridge·flour 배율이면 at 이 비정수 ms → new Date(at) 가 최대 1ms 절삭)도 at > now 불변과 무관한 표시 문제라 단언하지 않는다.
// 각 it 제목 끝 = [속성 ID · 버그 커밋 · 불변 ID].
process.env.TZ = 'Asia/Seoul';

import { describe, it, expect } from 'vitest';
import fc from 'fast-check';
import { initialState, planNotifications, planNotificationsAll, capPerDay, clampQuiet, phaseAt, stageOf, boundariesH, rateMult, HOUR, DAY, STAGES, NOTIFY_MAX_PER_DAY, REVIVE_GAP_H } from '../../src/sim';
import type { NotifySlot, SimState } from '../../src/sim';
import type { NotifyOpts } from '../../src/sim/notifyPlan';
import {
  QUIET_START_H, QUIET_END_H, NOTIFY_SLOT_FRIDGE, NOTIFY_SLOT_FEED, NOTIFY_SLOT_DORMANT, NOTIFY_SLOT_MOLD, NOTIFY_SLOT_PEAK,
  NOTIFY_SLOT_SOUR, NOTIFY_SLOT_STAGE, NOTIFY_SLOT_FIRSTWEEK,
} from '../../src/sim/constants';
import { T0, run, arbState, arbStateNow, arbU, nowOf, effH } from './gen';

type CopyKey = NotifySlot['copyKey'];
const ALL_KEYS: CopyKey[] = ['feedTime', 'fridgeWeek', 'dormant', 'reviveSecond', 'moldWarn', 'peak', 'peakSplit', 'sour', 'stageUp', 'firstWeek'];

const wallFor = (s: SimState, h: number): number => s.locAnchorAt + Math.max(0, h * HOUR - s.effBaseMs) / rateMult(s);
const dayKey = (at: number): string => { const d = new Date(at); return `${d.getFullYear()}-${d.getMonth()}-${d.getDate()}`; };
const inQuiet = (at: number, start: number = QUIET_START_H, end: number = QUIET_END_H): boolean => {
  if (start === end) return false;
  const h = new Date(at).getHours();
  return start > end ? h >= start || h < end : h >= start && h < end;
};
const perDay = (slots: readonly NotifySlot[]): Map<string, number> => {
  const m = new Map<string, number>();
  for (const s of slots) m.set(dayKey(s.at), (m.get(dayKey(s.at)) ?? 0) + 1);
  return m;
};

const arbHour = fc.integer({ min: 0, max: 23 });
const arbOpts: fc.Arbitrary<NotifyOpts> = fc.record({
  peakOptIn: fc.option(fc.boolean(), { nil: undefined }),
  splitAdvised: fc.option(fc.boolean(), { nil: undefined }),
  sourOptIn: fc.option(fc.boolean(), { nil: undefined }),
  stageOptIn: fc.option(fc.boolean(), { nil: undefined }),
  firstWeekOptIn: fc.option(fc.boolean(), { nil: undefined }),
  quietStartH: fc.option(arbHour, { nil: undefined }),
  quietEndH: fc.option(arbHour, { nil: undefined }),
});
/** 옵트인을 전부 켠 경우를 더 자주 — 슬롯이 7개까지 나오는 분기 */
const arbOptsBusy = fc.oneof(arbOpts, arbOpts.map((o): NotifyOpts => ({ ...o, peakOptIn: true, sourOptIn: true, stageOptIn: true, firstWeekOptIn: true })));

describe('환경', () => {
  it('시간대는 Asia/Seoul(UTC+9, DST 없음)로 고정돼 있다', () => {
    expect(new Date(T0).getTimezoneOffset()).toBe(-540);
    expect(new Date(Date.UTC(2026, 6, 1)).getTimezoneOffset()).toBe(-540);
  });
});

describe('P7 planNotifications — 슬롯 불변식', () => {
  it('모든 슬롯: at > now · id 유일 · 조용시간 밖 · 하루 ≤ NOTIFY_MAX_PER_DAY · weekly 는 냉장 슬롯만 [P7 · cee447f · 7eb0389 · I23·I24]', () => {
    run(fc.property(arbStateNow, arbOptsBusy, ([s, now], opts) => {
      const { slots } = planNotifications(s, now, opts);
      expect(new Set(slots.map((x) => x.id)).size).toBe(slots.length);
      for (const x of slots) {
        expect(x.at, x.copyKey).toBeGreaterThan(now);
        expect(inQuiet(x.at, opts.quietStartH, opts.quietEndH), `${x.copyKey} @${new Date(x.at).toString()}`).toBe(false);
        expect(x.weekly).toBe(x.copyKey === 'fridgeWeek');
      }
      for (const n of perDay(slots).values()) expect(n).toBeLessThanOrEqual(NOTIFY_MAX_PER_DAY);
    }), 400);
  });

  it('상태별 슬롯 집합: 곰팡이 = 0건 · 휴면 ⊂ {moldWarn} · 부활 중 ⊂ {reviveSecond, moldWarn} · 냉장 ⊂ {fridgeWeek}(피크 없음) [P7 · cee447f · I25]', () => {
    run(fc.property(arbStateNow, arbOptsBusy, ([s, now], opts) => {
      const phase = phaseAt(s, now);
      const keys = planNotifications(s, now, opts).slots.map((x) => x.copyKey);
      if (phase === 'moldy') expect(keys).toEqual([]); // 사망 — 죽음을 푸시로 통지하지 않는다
      else if (s.reviveProgress === 1) for (const k of keys) expect(['reviveSecond', 'moldWarn']).toContain(k);
      else if (phase === 'dormant') { expect(keys.length).toBeLessThanOrEqual(1); for (const k of keys) expect(k).toBe('moldWarn'); }
      else if (s.location === 'fridge') { expect(keys.length).toBeLessThanOrEqual(1); for (const k of keys) expect(k).toBe('fridgeWeek'); }
    }), 400);
  });

  it('곰팡이 예고 존재: 예고 시점이 남은 살아있는 르방은 moldWarn 이 있다 (예고 없는 죽음 금지) [P7 · cee447f A2-02 · I25]', () => {
    run(fc.property(arbStateNow, arbOptsBusy, ([s, now], opts) => {
      const phase = phaseAt(s, now);
      fc.pre(phase !== 'moldy');
      const b = boundariesH(s);
      const has = planNotifications(s, now, opts).slots.some((x) => x.copyKey === 'moldWarn' && x.id === NOTIFY_SLOT_MOLD);
      if (s.reviveProgress === 1 || phase === 'dormant') { if (now < wallFor(s, b.moldSpread)) expect(has).toBe(true); }
      else if (s.location !== 'fridge') expect(has).toBe(true); // 활발·배고픔·시큼 → 반점 시각은 항상 미래
    }), 400);
  });

  it('옵트인이 꺼져 있으면 그 슬롯은 없다 · opts 없이 부르면 {feedTime, dormant, moldWarn} 뿐 [P7 · 9d55b93 · I23]', () => {
    run(fc.property(arbStateNow, arbOptsBusy, ([s, now], opts) => {
      const keys = planNotifications(s, now, opts).slots.map((x) => x.copyKey);
      if (!opts.peakOptIn) { expect(keys).not.toContain('peak'); expect(keys).not.toContain('peakSplit'); }
      if (!opts.sourOptIn) expect(keys).not.toContain('sour');
      if (!opts.stageOptIn) expect(keys).not.toContain('stageUp');
      if (!opts.firstWeekOptIn) expect(keys).not.toContain('firstWeek');
      for (const k of planNotifications(s, now).slots.map((x) => x.copyKey)) {
        expect(['feedTime', 'dormant', 'moldWarn', 'reviveSecond', 'fridgeWeek']).toContain(k);
      }
    }));
  });

  it('알림은 그 사건 이후에 울린다 — 거짓 알림(게이트보다 이른 알림) 금지 [P7 · cb40d1f · 378cb68 · I25]', () => {
    run(fc.property(arbStateNow, arbOptsBusy, ([s, now], opts) => {
      const b = boundariesH(s);
      const eps = 1e-9;
      for (const x of planNotifications(s, now, opts).slots) {
        const e = effH(s, x.at);
        if (x.copyKey === 'reviveSecond') expect(e).toBeGreaterThanOrEqual(REVIVE_GAP_H - eps); // 부활 중 위치를 옮겨도 게이트 이전엔 안 울린다
        if (x.copyKey === 'feedTime' || x.copyKey === 'fridgeWeek') expect(e).toBeGreaterThanOrEqual(b.hungry - eps);
        if (x.copyKey === 'sour') expect(e).toBeGreaterThanOrEqual(b.sour - eps);
        if (x.copyKey === 'dormant') expect(e).toBeGreaterThanOrEqual(b.dormant - eps);
        if (x.copyKey === 'moldWarn') expect(e).toBeGreaterThanOrEqual(b.moldSpot - eps); // 반점 이후(휴면은 확산 시각 포함)
        if (x.copyKey === 'peak' || x.copyKey === 'peakSplit') {
          expect(x.id).toBe(NOTIFY_SLOT_PEAK);
          expect(e).toBeGreaterThanOrEqual(b.peakStart - eps);
          expect(e).toBeLessThan(b.peakEnd); // 조용시간이 밴드 밖으로 밀면 슬롯 자체가 없다(스킵)
          expect(x.copyKey === 'peakSplit').toBe(opts.splitAdvised === true);
        }
        if (x.copyKey === 'stageUp') {
          expect(x.id).toBe(NOTIFY_SLOT_STAGE);
          expect(x.stage).toBe(stageOf(s, now) + 1);
          expect(x.at).toBeGreaterThanOrEqual(s.createdAt + STAGES[x.stage!].days * DAY);
        }
        if (x.copyKey === 'firstWeek') {
          expect(x.id).toBe(NOTIFY_SLOT_FIRSTWEEK);
          expect(x.at).toBeGreaterThanOrEqual(s.createdAt + DAY);
          expect(stageOf(s, now)).toBe(0);
        }
        if (x.copyKey === 'feedTime') expect(x.id).toBe(NOTIFY_SLOT_FEED);
        if (x.copyKey === 'dormant') expect(x.id).toBe(NOTIFY_SLOT_DORMANT);
        if (x.copyKey === 'sour') expect(x.id).toBe(NOTIFY_SLOT_SOUR);
        if (x.copyKey === 'fridgeWeek') expect(x.id).toBe(NOTIFY_SLOT_FRIDGE);
      }
    }), 400);
  });
});

describe('P7 planNotificationsAll — 병합', () => {
  const arbSims = fc.array(arbState, { maxLength: 4 });
  const arbLabels = fc.array(fc.option(fc.constantFrom('토리', '밀이', '르방'), { nil: null }), { maxLength: 4 });

  it('id 유일 · copyKey 유일 · at > now · 조용시간 밖 · 하루 ≤ 상한 · 병합(count≥2)엔 label 없음 [P7 · 7eb0389 T2-11 · 378cb68 · I24·I27]', () => {
    run(fc.property(arbSims, arbU, arbOptsBusy, arbLabels, (sims, u, opts, labels) => {
      const now = sims.length ? nowOf(sims[0], u) : T0;
      const { slots } = planNotificationsAll(sims, now, opts, labels);
      if (sims.length === 0) expect(slots).toEqual([]);
      expect(new Set(slots.map((x) => x.id)).size).toBe(slots.length);
      expect(new Set(slots.map((x) => x.copyKey)).size).toBe(slots.length);
      for (const x of slots) {
        expect(x.at).toBeGreaterThan(now);
        expect(inQuiet(x.at, opts.quietStartH, opts.quietEndH)).toBe(false);
        if ((x.count ?? 1) >= 2) expect(x.label).toBeUndefined();
        expect(x.count === undefined || x.count >= 2).toBe(true);
      }
      for (const n of perDay(slots).values()) expect(n).toBeLessThanOrEqual(NOTIFY_MAX_PER_DAY);
    }), 400);
  });

  it('병합 count = 그 copyKey 를 가진 르방 수 · 시각 = 그중 가장 이른 것 — 다른 종류와 안 섞인다 [P7 · 7eb0389 T2-11 · I27]', () => {
    run(fc.property(fc.array(arbState, { minLength: 2, maxLength: 4 }), arbU, arbOptsBusy, (sims, u, opts) => {
      const now = nowOf(sims[0], u);
      const each = sims.map((s) => planNotifications(s, now, opts).slots);
      for (const x of planNotificationsAll(sims, now, opts).slots) {
        const mine = each.flatMap((slots) => slots.filter((y) => y.copyKey === x.copyKey));
        expect(x.count ?? 1).toBe(mine.length);
        expect(x.at).toBe(Math.min(...mine.map((y) => y.at)));
      }
    }), 400);
  });

  it('르방 1마리면 단독 플랜과 같다(label 만 얹힌다) [P7 · I27]', () => {
    run(fc.property(arbStateNow, arbOptsBusy, ([s, now], opts) => {
      const solo = planNotifications(s, now, opts);
      expect(planNotificationsAll([s], now, opts).slots).toEqual(solo.slots);
      expect(planNotificationsAll([s], now, opts, ['토리']).slots).toEqual(solo.slots.map((x) => ({ ...x, label: '토리' })));
    }));
  });

  it('전 개체가 사망이면 0건 [P7 · cee447f · I25]', () => {
    run(fc.property(fc.array(arbState, { minLength: 1, maxLength: 4 }), fc.integer({ min: 0, max: 10 * DAY }), arbOptsBusy, (sims, extra, opts) => {
      const now = Math.max(...sims.map((s) => wallFor(s, boundariesH(s).moldDead))) + 1 + extra;
      for (const s of sims) expect(phaseAt(s, now)).toBe('moldy');
      expect(planNotificationsAll(sims, now, opts).slots).toEqual([]);
    }));
  });
});

describe('P7 capPerDay · clampQuiet', () => {
  // 하루 상한을 깎는 우선순위(잃을 것이 큰 신호부터) — notifyPlan.ts DROP_ORDER 의 명세. 비공개라 여기에 명세로 옮겨 둔다.
  const RANK: Record<CopyKey, number> = {
    moldWarn: 0, dormant: 1, reviveSecond: 2, feedTime: 3, fridgeWeek: 3, sour: 4, peak: 5, peakSplit: 5, stageUp: 6, firstWeek: 7,
  };
  const arbSlot = fc.record({
    id: fc.integer({ min: 1, max: 8 }),
    at: fc.integer({ min: 0, max: 6 * DAY }).map((o) => T0 + o),
    copyKey: fc.constantFrom(...ALL_KEYS),
    weekly: fc.boolean(),
  });

  it('capPerDay: 입력의 부분열(순서·참조 보존) · 날마다 ≤ 상한 · 상한 이하면 무삭제 · 우선순위 낮은 것부터 · 멱등 [P7 · cee447f · 9d55b93 · I24]', () => {
    run(fc.property(fc.array(arbSlot, { maxLength: 24, size: 'max' }), (slots) => {
      const out = capPerDay(slots);
      let i = 0;
      for (const x of out) { while (i < slots.length && slots[i] !== x) i += 1; expect(i).toBeLessThan(slots.length); i += 1; }
      const before = perDay(slots);
      for (const [k, n] of perDay(out)) expect(n).toBe(Math.min(before.get(k)!, NOTIFY_MAX_PER_DAY));
      const kept = new Set(out);
      for (const d of slots) {
        if (kept.has(d)) continue;
        for (const k of out) if (dayKey(k.at) === dayKey(d.at)) expect(RANK[k.copyKey]).toBeLessThanOrEqual(RANK[d.copyKey]);
      }
      expect(capPerDay(out)).toEqual(out);
    }), 400);
  });

  it('clampQuiet: 결과 ≥ at · ≤ at+24h · 조용시간 밖 · 멱등 · 조용시간 밖이면 항등 · start===end 면 항등 [P7 · cb40d1f · I26]', () => {
    run(fc.property(
      fc.integer({ min: 1_600_000_000_000, max: 1_900_000_000_000 }),
      fc.option(arbHour, { nil: undefined }), fc.option(arbHour, { nil: undefined }),
      (at, start, end) => {
        const out = clampQuiet(at, start, end);
        expect(out).toBeGreaterThanOrEqual(at);
        expect(out - at).toBeLessThanOrEqual(DAY);
        expect(inQuiet(out, start, end)).toBe(false);
        expect(clampQuiet(out, start, end)).toBe(out);
        if (!inQuiet(at, start, end)) expect(out).toBe(at);
        if (start !== undefined && start === end) expect(out).toBe(at);
      },
    ), 600);
  });

  it('initialState 직후 기본 플랜 smoke — 곰팡이 예고가 있고 전부 미래 [P7 · I23]', () => {
    const s: SimState = initialState(T0);
    const slots = planNotifications(s, T0).slots;
    expect(slots.some((x) => x.copyKey === 'moldWarn')).toBe(true);
    for (const x of slots) expect(x.at).toBeGreaterThan(T0);
  });
});
