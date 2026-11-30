import { describe, expect, test } from 'bun:test';
import { completeUtf8Length } from './updateLog.js';

const bytes = (x: string) => new TextEncoder().encode(x);

describe('completeUtf8Length', () => {
  test('keeps text that ends with a whole character', () => {
    for (const x of ['', 'abc', 'Größe ✓', '→ 😀', 'ä'])
      expect(completeUtf8Length(bytes(x))).toBe(bytes(x).length);
  });
  test('leaves out a character cut at the end', () => {
    for (const [whole, cut] of [
      ['abä', 1],
      ['ab→', 1],
      ['ab→', 2],
      ['ab😀', 1],
      ['ab😀', 2],
      ['ab😀', 3],
    ] as const) {
      const b = bytes(whole);
      const part = b.subarray(0, b.length - cut);
      expect(completeUtf8Length(part)).toBe(2);
    }
  });
});
