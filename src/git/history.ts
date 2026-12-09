import type { Git } from './run-git.js';

export type Commit = {
  /** Abbreviated commit hash. */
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
  /** Returns the newest commits reachable from `ref`, newest first. */
  getHistory: (
    ref: string,
    options?: { limit?: number },
  ) => Promise<HistoryRow[]>;
};

/** A NUL before every field: whatever precedes the first one is the graph. */
const FORMAT = ['%h', '%D', '%an', '%ct', '%s'].map((f) => `%x00${f}`).join('');

export function createHistoryOperations(git: Git): HistoryOperations {
  return {
    async getHistory(ref, { limit = 200 } = {}) {
      const output = await git(
        'log',
        '--graph',
        '--no-color',
        `--format=${FORMAT}`,
        `--max-count=${limit}`,
        ref,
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

    if (fields.length !== 5) {
      throw new Error(`Unexpected history record: ${JSON.stringify(line)}`);
    }

    const [hash = '', refs = '', author = '', committedAt = '', subject = ''] =
      fields;
    rows.push({
      graph: graph.trimEnd(),
      commit: {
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
