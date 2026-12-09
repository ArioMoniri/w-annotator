import { describe, expect, it } from 'vitest';
import { MAX_SEQUENCE, SEQUENCE_TYPES, cleanSequence } from './sequence';

describe('cleanSequence', () => {
  it('keeps what the annotator wrote, without spaces at the ends', () => {
    expect(cleanSequence('  T2 FLAIR ')).toBe('T2 FLAIR');
    expect(cleanSequence('T1 post-contrast')).toBe('T1 post-contrast');
  });

  it('joins runs of spaces, tabs and line breaks into one space', () => {
    expect(cleanSequence('T1\t\n  fat sat')).toBe('T1 fat sat');
  });

  it('drops control characters', () => {
    expect(cleanSequence('T2\u0000\u0007')).toBe('T2');
  });

  it('is empty for nothing but spaces, which clears the type', () => {
    expect(cleanSequence('   ')).toBe('');
    expect(cleanSequence('')).toBe('');
  });

  it('keeps letters of any language', () => {
    expect(cleanSequence('Difüzyon')).toBe('Difüzyon');
  });

  it('cuts long text to the most a row can show', () => {
    const long = 'x'.repeat(MAX_SEQUENCE + 10);
    expect(cleanSequence(long)).toHaveLength(MAX_SEQUENCE);
  });
});

describe('SEQUENCE_TYPES', () => {
  it('suggests the usual MR sequences, each already clean and listed once', () => {
    for (const t of ['T1', 'T2', 'FLAIR', 'DWI', 'ADC']) expect(SEQUENCE_TYPES).toContain(t);
    expect(new Set(SEQUENCE_TYPES).size).toBe(SEQUENCE_TYPES.length);
    for (const t of SEQUENCE_TYPES) expect(cleanSequence(t)).toBe(t);
  });
});
