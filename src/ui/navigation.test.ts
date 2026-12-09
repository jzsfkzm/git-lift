import { describe, expect, it } from '@jest/globals';
import type { Key } from 'ink';
import { moveSelection, scrollAmount } from './navigation.js';

/** A key press with only the given flags set. */
const key = (flags: Partial<Key> = {}) => flags as Key;

describe('moveSelection', () => {
  it('steps with the arrow keys and with j/k', () => {
    expect(moveSelection('', key({ downArrow: true }), 1, 5)).toBe(2);
    expect(moveSelection('j', key(), 1, 5)).toBe(2);
    expect(moveSelection('', key({ upArrow: true }), 1, 5)).toBe(0);
    expect(moveSelection('k', key(), 1, 5)).toBe(0);
  });

  it('stops at both ends', () => {
    expect(moveSelection('k', key(), 0, 5)).toBe(0);
    expect(moveSelection('j', key(), 4, 5)).toBe(4);
  });

  it('jumps to the ends with g/G and Home/End', () => {
    expect(moveSelection('g', key(), 3, 5)).toBe(0);
    expect(moveSelection('', key({ home: true }), 3, 5)).toBe(0);
    expect(moveSelection('G', key(), 1, 5)).toBe(4);
    expect(moveSelection('', key({ end: true }), 1, 5)).toBe(4);
  });

  it('stays at the top of an empty list', () => {
    expect(moveSelection('j', key(), 0, 0)).toBe(0);
    expect(moveSelection('G', key(), 0, 0)).toBe(0);
  });

  it('leaves other keys alone', () => {
    expect(moveSelection('x', key(), 1, 5)).toBeUndefined();
    expect(moveSelection('', key({ return: true }), 1, 5)).toBeUndefined();
  });
});

describe('scrollAmount', () => {
  it('scrolls by a page, keeping one line of context', () => {
    expect(scrollAmount('', key({ pageDown: true }), 20)).toBe(19);
    expect(scrollAmount('', key({ pageUp: true }), 20)).toBe(-19);
  });

  it('always moves by at least a line', () => {
    expect(scrollAmount('', key({ pageDown: true }), 0)).toBe(1);
  });

  it('scrolls a few lines with J/K', () => {
    expect(scrollAmount('J', key(), 20)).toBe(3);
    expect(scrollAmount('K', key(), 20)).toBe(-3);
  });

  it('leaves other keys alone', () => {
    expect(scrollAmount('j', key(), 20)).toBeUndefined();
    expect(scrollAmount('', key({ downArrow: true }), 20)).toBeUndefined();
  });
});
