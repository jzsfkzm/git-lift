import type { HistoryRow } from '../git/history.js';
import { createAncestry } from './ancestry.js';

/**
 * Cuts off the end of the graph: the history that all the branches share,
 * below the oldest commit where two of them fork. Past that point there is
 * nothing left to tell apart, only the history of one line of development.
 *
 * `tips` are the commits the branches point at. A commit stays unless it is
 * older than every fork, so every branch tip and every fork stays. The graph
 * is returned as it is when there is nothing to cut: fewer than two branches,
 * or two that do not meet in the commits at hand.
 */
export function trimGraph(
  rows: readonly HistoryRow[],
  tips: readonly string[],
): readonly HistoryRow[] {
  const ancestry = createAncestry(rows);

  const heads = [...new Set(tips)].filter((tip) => ancestry.has(tip));

  // Where two branches fork: the newest of the commits that both have.
  const forks = new Set<string>();
  for (const [index, one] of heads.entries()) {
    for (const other of heads.slice(index + 1)) {
      const theirs = ancestry.of(other);
      const shared = new Set(
        [...ancestry.of(one)].filter((oid) => theirs.has(oid)),
      );
      if (shared.size === 0) {
        return rows;
      }
      for (const oid of shared) {
        if (!ancestry.childrenOf(oid).some((child) => shared.has(child))) {
          forks.add(oid);
        }
      }
    }
  }

  // What goes: older than every one of the forks.
  let older: ReadonlySet<string> | undefined;
  for (const fork of forks) {
    const before = new Set(ancestry.of(fork));
    before.delete(fork);
    older = older
      ? new Set([...older].filter((oid) => before.has(oid)))
      : before;
  }
  if (!older || older.size === 0) {
    return rows;
  }

  // Only the end is cut: a row in the middle may be bending lines.
  let last = rows.length - 1;
  while (last >= 0) {
    const commit = rows[last]?.commit;
    if (commit && !older.has(commit.oid)) {
      break;
    }
    last -= 1;
  }
  return rows.slice(0, last + 1);
}
