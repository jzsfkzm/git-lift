import type { HistoryRow } from '../git/history.js';

/** How the commits of some rows of the graph lead up to one another. */
export type Ancestry = {
  /** Whether the commit is one of the rows. */
  has: (oid: string) => boolean;
  /** The commits that build on this one. */
  childrenOf: (oid: string) => readonly string[];
  /**
   * The commit and everything that leads up to it, as far as the rows go.
   * Empty for a commit that is not one of them.
   */
  of: (oid: string) => ReadonlySet<string>;
};

export function createAncestry(rows: readonly HistoryRow[]): Ancestry {
  const parents = new Map<string, readonly string[]>();
  const children = new Map<string, string[]>();
  for (const { commit } of rows) {
    if (commit) {
      parents.set(commit.oid, commit.parents);
      for (const parent of commit.parents) {
        children.set(parent, [...(children.get(parent) ?? []), commit.oid]);
      }
    }
  }

  const known = new Map<string, ReadonlySet<string>>();

  return {
    has: (oid) => parents.has(oid),
    childrenOf: (oid) => children.get(oid) ?? [],
    of: (oid) => {
      const cached = known.get(oid);
      if (cached) {
        return cached;
      }

      const found = new Set<string>();
      const pending = [oid];
      for (let next = pending.pop(); next !== undefined; next = pending.pop()) {
        if (!found.has(next) && parents.has(next)) {
          found.add(next);
          pending.push(...(parents.get(next) ?? []));
        }
      }
      known.set(oid, found);
      return found;
    },
  };
}
