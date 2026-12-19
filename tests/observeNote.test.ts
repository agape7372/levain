import { describe, expect, it } from 'vitest';
import { noteKind, noteLine } from '../src/ui/components/observeCard';
import { copy } from '../src/ui/copy';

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
    const seen = pool.map((_, n) => noteLine('peak', n, 0));
    expect(new Set(seen).size).toBe(pool.length);
    expect(noteLine('peak', pool.length, 0)).toBe(copy.observe.notesEnd);
  });
});
