import type { Branch } from '../git/branches.js';
import type { HistoryRow } from '../git/history.js';

/**
 * Puts the branches in the order of the list: the local ones first, the
 * remote ones after them.
 *
 * Each of the two is in the order in which the graph shows its branches,
 * from the top down: by the row of the commit they point at, and where
 * several point at the same commit, by the order of their labels on it.
 * Branches whose commit the graph does not go back to come last, in the
 * order they were given.
 */
export function orderBranches(
  branches: readonly Branch[],
  rows: readonly HistoryRow[],
): Branch[] {
  const commits = new Map<string, { row: number; labels: string[] }>();
  for (const [row, { commit }] of rows.entries()) {
    if (commit) {
      commits.set(commit.oid, {
        row,
        // The branch that is checked out is labelled `HEAD -> main`.
        labels: commit.refs.map((ref) => ref.replace(/^HEAD -> /, '')),
      });
    }
  }

  const placeOf = (branch: Branch) => {
    const commit = commits.get(branch.oid);
    const label = commit?.labels.indexOf(branch.name) ?? -1;

    return {
      row: commit?.row ?? Infinity,
      label: label === -1 ? Infinity : label,
    };
  };

  return branches
    .map((branch, index) => ({ branch, index, ...placeOf(branch) }))
    .sort(
      (a, b) =>
        compare(rank(a.branch), rank(b.branch)) ||
        compare(a.row, b.row) ||
        compare(a.label, b.label) ||
        compare(a.index, b.index),
    )
    .map(({ branch }) => branch);
}

function rank(branch: Branch): number {
  return branch.kind === 'local' ? 0 : 1;
}

function compare(a: number, b: number): number {
  // Not a subtraction: two branches the graph does not reach are both at
  // infinity.
  return a === b ? 0 : a < b ? -1 : 1;
}
