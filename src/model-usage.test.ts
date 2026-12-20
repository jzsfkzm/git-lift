import { describe, expect, it } from '@jest/globals';
import {
  claudeUsage,
  codexUsage,
  formatUsage,
  usageWindow,
} from './model-usage.js';

describe('provider usage', () => {
  it('colors tokens based on their proportion of remaining time', () => {
    const window = { duration: 100, reset: 80, used: 60 };
    expect(usageWindow(window, 0).color).toBeUndefined();
    expect(usageWindow({ ...window, used: 61 }, 0).color).toBe('yellow');
    expect(usageWindow({ ...window, used: 84 }, 0).color).toBe('yellow');
    expect(usageWindow({ ...window, used: 85 }, 0).color).toBe('red');
    expect(usageWindow(window, 80).color).toBeUndefined();
  });
  it('identifies Codex windows by duration rather than their position', () => {
    const usage = codexUsage({
      rateLimits: {
        primary: {
          usedPercent: 30,
          windowDurationMins: 10080,
          resetsAt: 604900,
        },
        secondary: { usedPercent: 75, windowDurationMins: 300, resetsAt: 9100 },
      },
    });
    expect(formatUsage(usage, 100)).toBe(
      'session: 50%/25% weekly: 100%/70% [time/tokens]',
    );
  });

  it('reads Claude stream windows and leaves missing data unknown', () => {
    const usage = claudeUsage({
      type: 'rate_limit_event',
      rate_limit_info: {
        unifiedWindows: { five_hour: { utilization: 0.75, resetsAt: 9100 } },
      },
    });
    expect(formatUsage(usage!, 100)).toBe(
      'session: 50%/25% weekly: ?/? [time/tokens]',
    );
    expect(formatUsage(usage!, 9100)).toBe(
      'session: ?/? weekly: ?/? [time/tokens]',
    );
    expect(claudeUsage({ type: 'result' })).toBeUndefined();
  });
});
