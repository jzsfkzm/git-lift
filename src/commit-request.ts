import type { Group, Selection } from './git/commit-plan.js';

function invalid(): never {
  throw new Error('Invalid commit proposal');
}

function group(value: unknown, split: boolean): Group {
  if (
    !value ||
    typeof value !== 'object' ||
    !('commit' in value) ||
    typeof value.commit !== 'string' ||
    !value.commit.trim() ||
    value.commit.includes('\0')
  )
    invalid();
  const paths: unknown = 'paths' in value ? value.paths : [];
  if (!Array.isArray(paths)) invalid();
  const changes: Selection[] = paths.map((path: unknown) => {
    if (typeof path !== 'string' || !path) invalid();
    return { path };
  });
  if ('hunks' in value) {
    if (!split || !Array.isArray(value.hunks)) invalid();
    for (const entry of value.hunks as unknown[]) {
      if (
        !entry ||
        typeof entry !== 'object' ||
        !('path' in entry) ||
        typeof entry.path !== 'string' ||
        !('hunk' in entry) ||
        typeof entry.hunk !== 'number' ||
        !Number.isSafeInteger(entry.hunk) ||
        entry.hunk < 1
      )
        invalid();
      changes.push({ path: entry.path, hunk: entry.hunk });
    }
  }
  if ('blocks' in value) {
    if (!split || !Array.isArray(value.blocks)) invalid();
    for (const entry of value.blocks as unknown[]) {
      if (
        !entry ||
        typeof entry !== 'object' ||
        !('path' in entry) ||
        typeof entry.path !== 'string' ||
        !('block' in entry) ||
        typeof entry.block !== 'number' ||
        !Number.isSafeInteger(entry.block) ||
        entry.block < 1
      )
        invalid();
      changes.push({ path: entry.path, block: entry.block });
    }
  }
  if ('lines' in value) {
    if (!split || !Array.isArray(value.lines)) invalid();
    for (const entry of value.lines as unknown[]) {
      if (
        !entry ||
        typeof entry !== 'object' ||
        !('path' in entry) ||
        typeof entry.path !== 'string' ||
        !entry.path ||
        !('ranges' in entry) ||
        !Array.isArray(entry.ranges) ||
        !entry.ranges.length
      )
        invalid();
      const ranges: [number, number][] = entry.ranges.map((range: unknown) => {
        if (
          !Array.isArray(range) ||
          range.length !== 2 ||
          !range.every(
            (n: unknown) =>
              typeof n === 'number' && Number.isSafeInteger(n) && n > 0,
          ) ||
          range[0] > range[1]
        )
          invalid();
        return [range[0] as number, range[1] as number];
      });
      changes.push({ path: entry.path, ranges });
    }
  }
  if (split && (!changes.length || /\p{Cc}/u.test(value.commit))) invalid();
  return { message: value.commit.trim(), changes };
}

export function commitRequest(reply: string) {
  let action: unknown;
  try {
    action = JSON.parse(
      reply
        .trim()
        .replace(/^```(?:json)?\s*/, '')
        .replace(/\s*```$/, ''),
    );
  } catch {
    return;
  }
  if (!action || typeof action !== 'object') return;
  if ('commits' in action) {
    if (
      'commit' in action ||
      'paths' in action ||
      !Array.isArray(action.commits) ||
      !action.commits.length
    )
      invalid();
    return { groups: action.commits.map((item: unknown) => group(item, true)) };
  }
  if (!('commit' in action)) return;
  const single = group(action, false);
  return {
    message: single.message,
    paths: single.changes.map((change) => change.path),
  };
}
