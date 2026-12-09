import { resolveRef } from './refs.js';
import type { Git } from './run-git.js';

export type Commit = {
  /** Full commit hash. */
  oid: string;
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
    /**
     * Branches or tags, as full refs, to leave out of the picture: their
     * commits are not shown unless something else reaches them, and they
     * are not named on any commit. Only applies without a `ref`.
     */
    exclude?: readonly string[];
  }) => Promise<HistoryRow[]>;
};

const FIELDS = ['%H', '%h', '%D', '%an', '%ct', '%s'];

/** A NUL before every field: whatever precedes the first one is the graph. */
const FORMAT = FIELDS.map((field) => `%x00${field}`).join('');

/**
 * The kinds of refs that make up the picture, each with the option that
 * selects all of its kind. An `--exclude` applies to the next such option
 * only, and is given relative to the prefix.
 */
const NAMESPACES = [
  { prefix: 'refs/heads/', option: '--branches' },
  { prefix: 'refs/remotes/', option: '--remotes' },
  { prefix: 'refs/tags/', option: '--tags' },
];

export function createHistoryOperations(git: Git): HistoryOperations {
  /**
   * Stashes and other refs git keeps for itself are left out: they are not
   * lines of development.
   */
  async function everything(
    branches: readonly string[] | undefined,
    exclude: readonly string[],
  ): Promise<string[]> {
    // A detached HEAD may be on a commit that no branch reaches. Before the
    // first commit HEAD points nowhere, and naming it would be an error.
    const head = await resolveRef(git, 'HEAD');

    if (branches) {
      return [
        // As labels on the commits, only these...
        '--decorate-refs=HEAD',
        '--decorate-refs=refs/tags/',
        ...branches.map((branch) => `--decorate-refs=${branch}`),
        // ...and as places to start from. A branch that was deleted a moment
        // ago is no reason to fail.
        '--ignore-missing',
        ...branches,
        '--tags',
        ...(head ? ['HEAD'] : []),
      ];
    }

    return [
      // Not as a label on commits that are shown for another reason...
      ...exclude.map((excluded) => `--decorate-refs-exclude=${excluded}`),
      // ...and not as a place to start from.
      ...NAMESPACES.flatMap(({ prefix, option }) => [
        ...exclude
          .filter((excluded) => excluded.startsWith(prefix))
          .map((excluded) => `--exclude=${excluded.slice(prefix.length)}`),
        option,
      ]),
      ...(head ? ['HEAD'] : []),
    ];
  }

  return {
    async getHistory({ ref, limit = 200, branches, exclude = [] } = {}) {
      const output = await git(
        'log',
        '--graph',
        '--no-color',
        `--format=${FORMAT}`,
        `--max-count=${limit}`,
        ...(ref === undefined ? await everything(branches, exclude) : [ref]),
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
