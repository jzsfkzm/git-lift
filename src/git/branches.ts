import type { Git } from './run-git.js';

export type Branch = {
  /** Full ref, e.g. `refs/heads/main` or `refs/remotes/origin/main`. */
  ref: string;
  /** Name as the user knows it, e.g. `main` or `origin/main`. */
  name: string;
  /** A branch of this repository, or the last known state of a remote one. */
  kind: 'local' | 'remote';
  /** Whether this is the branch that is checked out. */
  current: boolean;
  /** Commit the branch points at. */
  oid: string;
  /** Full ref of the branch this one tracks, e.g. `refs/remotes/origin/main`. */
  upstream: string | undefined;
  /** Whether the upstream is configured but no longer exists. */
  upstreamGone: boolean;
  /** Commits this branch has that its upstream lacks, and the reverse. */
  ahead: number;
  behind: number;
  /** Subject line of the commit the branch points at. */
  subject: string;
  /** When that commit was made, in seconds since the epoch. */
  committedAt: number;
};

/** Operations on branches. */
export type BranchOperations = {
  /** Lists local branches, then remote ones, each sorted by name. */
  getBranches: () => Promise<Branch[]>;
  /**
   * Switches to a local branch. For a remote branch, creates the local
   * branch that tracks it and switches to that.
   */
  checkout: (branch: Pick<Branch, 'name' | 'kind'>) => Promise<void>;
  /** Creates a branch at `startPoint` and switches to it. */
  createBranch: (name: string, startPoint: string) => Promise<void>;
  renameBranch: (name: string, newName: string) => Promise<void>;
  /**
   * Deletes a local branch. Git refuses if its commits are not merged
   * anywhere else, unless `force` is set.
   */
  deleteBranch: (name: string, options?: { force?: boolean }) => Promise<void>;
  /** Merges the given branch into the one that is checked out. */
  merge: (name: string) => Promise<void>;
};

const FIELDS = [
  '%(HEAD)',
  '%(refname)',
  '%(refname:lstrip=2)',
  '%(objectname)',
  '%(symref)',
  '%(upstream)',
  '%(upstream:track,nobracket)',
  '%(committerdate:unix)',
  '%(contents:subject)',
];

/** One line per ref, fields separated by NUL. */
const FORMAT = FIELDS.join('%00');

export function createBranchOperations(git: Git): BranchOperations {
  return {
    async getBranches() {
      const output = await git(
        'for-each-ref',
        `--format=${FORMAT}`,
        'refs/heads',
        'refs/remotes',
      );
      return parseBranches(output);
    },

    async checkout(branch) {
      if (branch.kind === 'remote') {
        await git('switch', '--quiet', '--track', branch.name);
      } else {
        await git('switch', '--quiet', branch.name);
      }
    },

    async createBranch(name, startPoint) {
      await git('switch', '--quiet', '--create', name, startPoint);
    },

    async renameBranch(name, newName) {
      await git('branch', '--move', '--', name, newName);
    },

    async deleteBranch(name, { force = false } = {}) {
      await git(
        'branch',
        '--quiet',
        '--delete',
        ...(force ? ['--force'] : []),
        '--',
        name,
      );
    },

    async merge(name) {
      await git('merge', '--quiet', '--no-edit', name);
    },
  };
}

/** Parses the output of `git for-each-ref` in `FORMAT`. */
export function parseBranches(output: string): Branch[] {
  const branches: Branch[] = [];

  for (const line of output.split('\n')) {
    if (!line) {
      continue;
    }

    const fields = line.split('\0');
    if (fields.length !== FIELDS.length) {
      throw new Error(`Unexpected branch record: ${JSON.stringify(line)}`);
    }

    const [
      head = '',
      ref = '',
      name = '',
      oid = '',
      symref = '',
      upstream = '',
      track = '',
      committedAt = '',
      subject = '',
    ] = fields;

    // `origin/HEAD` only points at the default branch of the remote.
    if (symref) {
      continue;
    }

    branches.push({
      ref,
      name,
      kind: ref.startsWith('refs/remotes/') ? 'remote' : 'local',
      current: head === '*',
      oid,
      upstream: upstream || undefined,
      upstreamGone: track === 'gone',
      ahead: countIn(track, /ahead (\d+)/),
      behind: countIn(track, /behind (\d+)/),
      subject,
      committedAt: Number(committedAt),
    });
  }

  return branches;
}

/** Reads a count out of e.g. `ahead 2, behind 1`; 0 when it is not there. */
function countIn(track: string, pattern: RegExp): number {
  return Number(pattern.exec(track)?.[1] ?? 0);
}
