const MINUTE = 60;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;
const WEEK = 7 * DAY;
const MONTH = 30 * DAY;
const YEAR = 365 * DAY;

/**
 * Says how long ago a moment was in the shortest readable form: `now`, `5m`,
 * `3h`, `2d`, `6w`, `4mo`, `2y`. Both arguments are seconds since the epoch.
 */
export function formatAge(timestamp: number, now = Date.now() / 1000): string {
  const age = Math.max(0, now - timestamp);

  if (age < MINUTE) {
    return 'now';
  }

  if (age < HOUR) {
    return `${Math.floor(age / MINUTE)}m`;
  }

  if (age < DAY) {
    return `${Math.floor(age / HOUR)}h`;
  }

  if (age < 2 * WEEK) {
    return `${Math.floor(age / DAY)}d`;
  }

  if (age < 2 * MONTH) {
    return `${Math.floor(age / WEEK)}w`;
  }

  if (age < YEAR) {
    return `${Math.floor(age / MONTH)}mo`;
  }

  return `${Math.floor(age / YEAR)}y`;
}
