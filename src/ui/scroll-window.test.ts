import { describe, expect, it } from '@jest/globals';
import { scrollWindow } from './scroll-window.js';

describe('scrollWindow', () => {
  it('shows everything when it fits', () => {
    expect(scrollWindow(3, 0, 10)).toEqual({ start: 0, end: 3 });
    expect(scrollWindow(3, 2, 3)).toEqual({ start: 0, end: 3 });
  });

  it('stays at the top until the selection passes the middle', () => {
    expect(scrollWindow(20, 0, 5)).toEqual({ start: 0, end: 5 });
    expect(scrollWindow(20, 2, 5)).toEqual({ start: 0, end: 5 });
    expect(scrollWindow(20, 3, 5)).toEqual({ start: 1, end: 6 });
  });

  it('keeps the selection centered while scrolling', () => {
    expect(scrollWindow(20, 10, 5)).toEqual({ start: 8, end: 13 });
  });

  it('stops at the bottom', () => {
    expect(scrollWindow(20, 18, 5)).toEqual({ start: 15, end: 20 });
    expect(scrollWindow(20, 19, 5)).toEqual({ start: 15, end: 20 });
  });

  it('always shows at least the selected row', () => {
    expect(scrollWindow(20, 7, 0)).toEqual({ start: 7, end: 8 });
    expect(scrollWindow(0, 0, 5)).toEqual({ start: 0, end: 0 });
  });
});
