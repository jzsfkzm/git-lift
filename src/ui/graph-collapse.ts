import type { HistoryRow } from '../git/history.js';

/** A row of the graph: one of git's, or one that stands for several commits. */
export type GraphRow = HistoryRow & {
  /** How many commits the row stands for, if it stands for a run of them. */
  collapsed?: number;
};

/**
 * What is left of the lines of a row of just one commit: lanes passing by,
 * and the commit in one of them. A row with anything else bends a line.
 */
const STRAIGHT = /^[* |]*$/;

/**
 * Reduces the graph to the commits that give it its shape, so that the
 * branches can be seen without going through every commit on them. What stays
 * is:
 *
 * - the commits that a branch or HEAD points at: where each line ends,
 * - the commits that fork (several commits build on them) or merge, and the
 *   first and the last commit of a history,
 * - the rows that only connect lines, as git drew them,
 *
 * - the commits in `keep`, which are listed whatever they are.
 *
 * A run of commits between those, in one line, becomes a single row that says
 * how many there are. Tags alone are no reason to keep a commit: a repository
 * can have more of them than there is room for.
 */
export function collapseGraph(
  rows: readonly HistoryRow[],
  keep: ReadonlySet<string> = new Set(),
): GraphRow[] {
  const children = new Map<string, number>();
  for (const { commit } of rows) {
    for (const parent of commit?.parents ?? []) {
      children.set(parent, (children.get(parent) ?? 0) + 1);
    }
  }

  const isPlain = ({ graph, commit }: HistoryRow) =>
    commit !== undefined &&
    STRAIGHT.test(graph) &&
    !keep.has(commit.oid) &&
    commit.parents.length === 1 &&
    children.get(commit.oid) === 1 &&
    !commit.refs.some(isBranchRef);

  const collapsed: GraphRow[] = [];
  // The run that is growing in each column, and the commit of runs of one.
  const open = new Map<number, GraphRow & { collapsed: number }>();
  const single = new Map<GraphRow, HistoryRow>();

  for (const row of rows) {
    const column = row.graph.indexOf('*');

    if (isPlain(row)) {
      const run = open.get(column);
      if (run) {
        run.collapsed += 1;
      } else {
        const start = {
          graph: row.graph.replace('*', ':'),
          commit: undefined,
          collapsed: 1,
        };
        open.set(column, start);
        single.set(start, row);
        collapsed.push(start);
      }
      continue;
    }

    // A line that bends may end up in another column: all the runs stop.
    if (row.commit && STRAIGHT.test(row.graph)) {
      open.delete(column);
    } else {
      open.clear();
    }
    collapsed.push(row);
  }

  // Standing for one commit takes as much room as the commit itself.
  return collapsed.map((row) =>
    row.collapsed === 1 ? (single.get(row) ?? row) : row,
  );
}

/** Git also names `origin/HEAD`, which only repeats a branch of the remote. */
function isBranchRef(ref: string): boolean {
  return !ref.startsWith('tag: ') && !ref.endsWith('/HEAD');
}
