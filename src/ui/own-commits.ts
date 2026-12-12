import type { HistoryRow } from '../git/history.js';
import { createAncestry } from './ancestry.js';

/**
 * The commits that belong to the branch at `tip` and to no other branch:
 * the work done on it since it forked. What leads up to the other branches is
 * not here, and neither is what they share with it.
 *
 * A branch that is ahead of this one has all of its commits, so it takes none
 * away: its extra commits are not this branch's, and the commits they build
 * on are.
 */
export function ownCommits(
  rows: readonly HistoryRow[],
  tip: string,
  otherTips: readonly string[],
): ReadonlySet<string> {
  const ancestry = createAncestry(rows);
  const own = new Set(ancestry.of(tip));

  for (const other of new Set(otherTips)) {
    const theirs = ancestry.of(other);
    if (other !== tip && !theirs.has(tip)) {
      for (const oid of theirs) {
        own.delete(oid);
      }
    }
  }

  return own;
}
