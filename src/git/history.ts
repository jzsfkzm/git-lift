import { resolveRef } from './refs.js';
import type { Git } from './run-git.js';

export type Commit = {
  /** Full commit hash. */
  oid: string;
  /** Full hashes of the parents: none for a root commit, two or more for a merge. */
  parents: string[];
  /** Abbreviated commit hash, for display. */
  hash: string;
  /**
   * Branches and tags pointing at the commit, as git decorates them:
   * `HEAD -> main`, `origin/main`, `tag: v1.0`.
   */
  refs: string[];
  subject: string;
  author: string;
  /** When the commit was made, in seconds since the epoch. */
  committedAt: number;
};

/** One line of a history graph. */
export type HistoryRow = {
  /** Drawing of the lines of development that pass through this row. */
  graph: string;
  /** The commit on this row. Rows without one only connect lines. */
  commit: Commit | undefined;
};

/** Operations that read the commit history. */
export type HistoryOperations = {
  /** Patch introduced by a commit, compared with its first parent. */
  getCommitDiff: (oid: string) => Promise<string>;
  /**
   * Returns the newest commits, newest first, with the graph that connects
   * them. With a `ref` those are the commits reachable from it. Without one
   * they are the commits of every branch, remote branch and tag, and of
   * HEAD: the picture of how the branches relate.
   */
  getHistory: (options?: {
    ref?: string;
    limit?: number;
    /**
     * The branches to draw, as full refs, instead of every branch there is.
     * The others are not shown unless something else reaches their commits,
     * and they are not named on any commit. Tags and HEAD stay part of the
     * picture. Only applies without a `ref`.
     */
    branches?: readonly string[];
  }) => Promise<HistoryRow[]>;
};

const FIELDS = ['%H', '%P', '%h', '%D', '%an', '%ct', '%s'];

/** A NUL before every field: whatever precedes the first one is the graph. */
const FORMAT = FIELDS.map((field) => `%x00${field}`).join('');

export function createHistoryOperations(git: Git): HistoryOperations {
  /**
   * Stashes and other refs git keeps for itself are left out: they are not
   * lines of development.
   */
  async function everything(
    branches: readonly string[] | undefined,
  ): Promise<string[]> {
    // A detached HEAD may be on a commit that no branch reaches. Before the
    // first commit HEAD points nowhere, and naming it would be an error.
    const head = await resolveRef(git, 'HEAD');

    return [
      ...(branches
        ? [
            // As labels on the commits, only these...
            '--decorate-refs=HEAD',
            '--decorate-refs=refs/tags/',
            ...branches.map((branch) => `--decorate-refs=${branch}`),
            // ...and as places to start from. A branch that was deleted a
            // moment ago is no reason to fail.
            '--ignore-missing',
            ...branches,
          ]
        : ['--branches', '--remotes']),
      '--tags',
      ...(head ? ['HEAD'] : []),
    ];
  }

  return {
    async getCommitDiff(oid) {
      return git(
        'show',
        '--format=',
        '--first-parent',
        '--diff-merges=first-parent',
        '--no-color',
        '--no-ext-diff',
        '--no-textconv',
        oid,
        '--',
      );
    },
    async getHistory({ ref, limit = 200, branches } = {}) {
      const output = await git(
        'log',
        '--graph',
        '--no-color',
        `--format=${FORMAT}`,
        `--max-count=${limit}`,
        ...(ref === undefined ? await everything(branches) : [ref]),
        '--',
      );
      return parseHistory(output);
    },
  };
}

/** Parses the output of `git log --graph` in `FORMAT`. */
export function parseHistory(output: string): HistoryRow[] {
  const rows: HistoryRow[] = [];

  for (const line of output.split('\n')) {
    if (!line) {
      continue;
    }

    const [graph = '', ...fields] = line.split('\0');
    if (fields.length === 0) {
      rows.push({ graph: graph.trimEnd(), commit: undefined });
      continue;
    }

    if (fields.length !== FIELDS.length) {
      throw new Error(`Unexpected history record: ${JSON.stringify(line)}`);
    }

    const [
      oid = '',
      parents = '',
      hash = '',
      refs = '',
      author = '',
      committedAt = '',
      subject = '',
    ] = fields;
    rows.push({
      graph: graph.trimEnd(),
      commit: {
        oid,
        parents: parents ? parents.split(' ') : [],
        hash,
        refs: refs ? refs.split(', ') : [],
        author,
        committedAt: Number(committedAt),
        subject,
      },
    });
  }

  return rows;
}
