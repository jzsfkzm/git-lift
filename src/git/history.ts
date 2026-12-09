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
  }) => Promise<HistoryRow[]>;
};

const FIELDS = ['%H', '%h', '%D', '%an', '%ct', '%s'];

/** A NUL before every field: whatever precedes the first one is the graph. */
const FORMAT = FIELDS.map((field) => `%x00${field}`).join('');

export function createHistoryOperations(git: Git): HistoryOperations {
  /**
   * Stashes and other refs git keeps for itself are left out: they are not
   * lines of development.
   */
  async function everything(): Promise<string[]> {
    // A detached HEAD may be on a commit that no branch reaches. Before the
    // first commit HEAD points nowhere, and naming it would be an error.
    const head = await resolveRef(git, 'HEAD');
    return ['--branches', '--remotes', '--tags', ...(head ? ['HEAD'] : [])];
  }

  return {
    async getHistory({ ref, limit = 200 } = {}) {
      const output = await git(
        'log',
        '--graph',
        '--no-color',
        `--format=${FORMAT}`,
        `--max-count=${limit}`,
        ...(ref === undefined ? await everything() : [ref]),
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
