import { describe, expect, it } from '@jest/globals';
import { formatAge } from './format-age.js';

const NOW = 1_800_000_000;
const MINUTE = 60;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;

describe('formatAge', () => {
  it.each([
    [0, 'now'],
    [59, 'now'],
    [MINUTE, '1m'],
    [59 * MINUTE + 59, '59m'],
    [HOUR, '1h'],
    [23 * HOUR, '23h'],
    [DAY, '1d'],
    [13 * DAY, '13d'],
    [14 * DAY, '2w'],
    [59 * DAY, '8w'],
    [60 * DAY, '2mo'],
    [364 * DAY, '12mo'],
    [365 * DAY, '1y'],
    [800 * DAY, '2y'],
  ])('%i seconds ago is %s', (seconds, expected) => {
    expect(formatAge(NOW - seconds, NOW)).toBe(expected);
  });

  it('treats a moment in the future as now', () => {
    expect(formatAge(NOW + HOUR, NOW)).toBe('now');
  });

  it('measures from the current time by default', () => {
    expect(formatAge(Date.now() / 1000 - 2 * HOUR - 1)).toBe('2h');
  });
});
