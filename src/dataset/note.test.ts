import { describe, expect, it } from 'vitest';
import { MAX_NOTE, cleanNote } from './note';
import { MAX_SEQUENCE, cleanSequence } from '../files/sequence';

describe('cleanNote', () => {
  it('keeps one line of text: line breaks and tabs become spaces', () => {
    expect(cleanNote('Duct or vessel\r\nat the tail?\tCheck')).toBe('Duct or vessel at the tail? Check');
  });

  it('drops control characters, joins runs of spaces and trims the ends', () => {
    expect(cleanNote('  a\u0000b \u0007  c  ')).toBe('ab c');
    expect(cleanNote(' \n\t ')).toBe('');
  });

  it('keeps letters of any language and text that looks like HTML', () => {
    expect(cleanNote('Kuyruk <b>?</b>')).toBe('Kuyruk <b>?</b>');
  });

  it('caps at 200 characters, then trims again', () => {
    expect(MAX_NOTE).toBe(200);
    expect(cleanNote('x'.repeat(250))).toHaveLength(200);
    expect(cleanNote(`${'x'.repeat(199)} y`)).toBe('x'.repeat(199));
  });

  it('leaves the sequence type as it was', () => {
    expect(cleanSequence(`T1\t\n fat ${'x'.repeat(40)}`)).toHaveLength(MAX_SEQUENCE);
    expect(cleanSequence('  T2\u0000 FLAIR ')).toBe('T2 FLAIR');
  });
});
