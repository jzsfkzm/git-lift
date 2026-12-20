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
  /**
   * Whether the remote this branch is from calls it its default branch: the
   * one that `origin/HEAD` points at. Never the case for a local branch.
   */
  remoteDefault: boolean;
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

/** How far a branch is from another one. */
export type Distance = {
  /** Commits the branch has that the other lacks. */
  ahead: number;
  /** Commits the other has that the branch lacks. */
  behind: number;
};

/** Operations on branches. */
export type BranchOperations = {
  /** Lists local branches, then remote ones, each sorted by name. */
  getBranches: () => Promise<Branch[]>;
  /**
   * How far every branch is from `base`, a full ref: by the full ref of the
   * branch. Needs a git that can count that (2.41), and fails on an older one.
   */
  getDistances: (base: string) => Promise<Map<string, Distance>>;
  /**
   * Switches to a local branch. For a remote branch, creates the local
   * branch that tracks it and switches to that.
   */
  checkout: (branch: Pick<Branch, 'name' | 'kind'>) => Promise<void>;
  /** Checks out a commit with HEAD detached. */
  checkoutCommit: (oid: string) => Promise<void>;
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

    async getDistances(base) {
      const output = await git(
        'for-each-ref',
        `--format=%(refname)%00%(ahead-behind:${base})`,
        'refs/heads',
        'refs/remotes',
      );
      return parseDistances(output);
    },

    async checkoutCommit(oid) {
      await git('switch', '--quiet', '--detach', oid);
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
  const records = output
    .split('\n')
    .filter(Boolean)
    .map((line) => {
      const fields = line.split('\0');
      if (fields.length !== FIELDS.length) {
        throw new Error(`Unexpected branch record: ${JSON.stringify(line)}`);
      }

      return fields;
    });

  // `origin/HEAD` is not a branch. It points at one: the default branch of
  // the remote.
  const pointedAt = new Set(records.map(([, , , , symref = '']) => symref));

  return records.flatMap(
    ([
      head = '',
      ref = '',
      name = '',
      oid = '',
      symref = '',
      upstream = '',
      track = '',
      committedAt = '',
      subject = '',
    ]) => {
      if (symref) {
        return [];
      }

      const kind = ref.startsWith('refs/remotes/') ? 'remote' : 'local';
      return [
        {
          ref,
          name,
          kind,
          current: head === '*',
          remoteDefault: kind === 'remote' && pointedAt.has(ref),
          oid,
          upstream: upstream || undefined,
          upstreamGone: track === 'gone',
          ahead: countIn(track, /ahead (\d+)/),
          behind: countIn(track, /behind (\d+)/),
          subject,
          committedAt: Number(committedAt),
        },
      ];
    },
  );
}

/** Parses the output of `git for-each-ref` with `%(ahead-behind:...)`. */
export function parseDistances(output: string): Map<string, Distance> {
  const distances = new Map<string, Distance>();

  for (const line of output.split('\n').filter(Boolean)) {
    const [ref = '', counts = ''] = line.split('\0');
    const [ahead, behind] = counts.split(' ').map(Number);
    if (!ref || ahead === undefined || behind === undefined) {
      throw new Error(`Unexpected branch record: ${JSON.stringify(line)}`);
    }

    distances.set(ref, { ahead, behind });
  }

  return distances;
}

/** Reads a count out of e.g. `ahead 2, behind 1`; 0 when it is not there. */
function countIn(track: string, pattern: RegExp): number {
  return Number(pattern.exec(track)?.[1] ?? 0);
}
