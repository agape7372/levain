import { describe, expect, it } from 'vitest';
import { milestoneDay, noteKind, noteLine, rareDay } from '../src/ui/components/observeCard';
import { copy } from '../src/ui/copy';

const DAY = 86_400_000;
const plainDay = [...Array(30).keys()].find((d) => !rareDay(d))!;
const rare = [...Array(30).keys()].find((d) => rareDay(d))!;

describe('관찰 카드 들여다본 한 줄', () => {
  const s = { phase: 'active' as const, peakAt: 100, peakEndAt: 200, moldStage: 'none' as const, kahm: false };
  it('상태로 갈래가 갈린다 · 곰팡이엔 없다', () => {
    expect(noteKind(s, 50)).toBe('rising');
    expect(noteKind(s, 150)).toBe('peak');
    expect(noteKind(s, 250)).toBe('falling');
    expect(noteKind({ ...s, phase: 'dormant' }, 50)).toBe('sleepy');
    expect(noteKind({ ...s, phase: 'moldy' }, 50)).toBeNull();
    expect(noteKind({ ...s, phase: 'sour', moldStage: 'spot' }, 50)).toBeNull();
    expect(noteKind({ ...s, kahm: true }, 50)).toBeNull();
  });
  it('다시 열면 다음 줄, 다 보면 끝 줄', () => {
    const pool = copy.observe.notes.peak;
    const seen = pool.map((_, n) => noteLine('peak', n, plainDay * DAY));
    expect(new Set(seen).size).toBe(pool.length);
    expect(copy.observe.notesSeason).toContain(noteLine('peak', pool.length, plainDay * DAY));
    expect(noteLine('peak', pool.length + 1, plainDay * DAY)).toBe(copy.observe.notesEnd);
    // 12월 = 겨울, 7월 = 여름
    expect(noteLine('peak', pool.length, new Date(2026, 11, 19).getTime())).toBe(copy.observe.notesSeason[0]);
    expect(noteLine('peak', pool.length, new Date(2026, 6, 1).getTime())).toBe(copy.observe.notesSeason[2]);
  });
  it('드문 장면: 대략 일곱에 하루, 그날 첫 열기 · 활발할 때만', () => {
    const n = [...Array(700).keys()].filter(rareDay).length;
    expect(n).toBeGreaterThan(60);
    expect(n).toBeLessThan(140);
    expect(copy.observe.notesRare).toContain(noteLine('peak', 0, rare * DAY));
    expect(copy.observe.notesRare).not.toContain(noteLine('peak', 1, rare * DAY));
    expect(copy.observe.notesRare).not.toContain(noteLine('sleepy', 0, rare * DAY));
  });
  it('함께한 날 기념: 태어난 날이 1일째, 정한 날만', () => {
    const born = 5 * DAY + 3_600_000;
    expect(milestoneDay(born, born)).toBeNull(); // 1일째
    expect(milestoneDay(born, born + 99 * DAY)).toBe(100);
    expect(milestoneDay(born, born + 98 * DAY)).toBeNull();
    expect(milestoneDay(born, born + 729 * DAY)).toBe(730);
    expect(copy.observe.milestone(100)).toContain('100일째');
    expect(copy.observe.milestone(30, '밀순이')).toBe('밀순이와 지낸 지 30일째예요');
    expect(copy.observe.milestone(30, '보름')).toBe('보름과 지낸 지 30일째예요');
  });
});
