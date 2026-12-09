import { GitError, type Git } from './run-git.js';

export type Stash = {
  /**
   * How git addresses the stash, e.g. `stash@{0}`. This is a position in the
   * list: it changes when a newer stash is added or removed.
   */
  ref: string;
  /** Commit that holds the stash. Stays the same for as long as it exists. */
  oid: string;
  /** Branch the changes were made on, when git recorded one. */
  branch: string | undefined;
  /** The message it was saved with, or the commit the changes were based on. */
  message: string;
  /** When the stash was made, in seconds since the epoch. */
  createdAt: number;
};

/** Operations on stashes. */
export type StashOperations = {
  /** Lists the stashes, newest first. */
  getStashes: () => Promise<Stash[]>;
  /**
   * Puts the changes of the working tree and the index away in a new stash.
   * Rejects when there is nothing to stash.
   */
  stash: (options?: {
    message?: string;
    includeUntracked?: boolean;
  }) => Promise<void>;
  /** Brings the changes of a stash back, keeping the stash. */
  applyStash: (stash: Pick<Stash, 'oid'>) => Promise<void>;
  /** Brings the changes of a stash back and removes it from the list. */
  popStash: (stash: Pick<Stash, 'ref' | 'oid'>) => Promise<void>;
  /** Deletes a stash and the changes in it. */
  dropStash: (stash: Pick<Stash, 'ref' | 'oid'>) => Promise<void>;
  /** Returns the changes held by a stash as a patch. */
  getStashDiff: (stash: Pick<Stash, 'oid'>) => Promise<string>;
};

const FORMAT = ['%H', '%ct', '%gs'].join('%x00');

export function createStashOperations(git: Git): StashOperations {
  /** Resolves a ref to a commit, or `undefined` if there is no such ref. */
  async function resolve(ref: string): Promise<string | undefined> {
    try {
      return (await git('rev-parse', '--verify', '--quiet', ref)).trim();
    } catch (error) {
      if (error instanceof GitError && error.exitCode === 1) {
        return undefined;
      }

      throw error;
    }
  }

  /**
   * Pop and drop only take a position in the list. Make sure the position
   * still holds the stash the user was looking at, so that a list that
   * changed in the meantime cannot make them lose a different one.
   */
  async function verify(stash: Pick<Stash, 'ref' | 'oid'>): Promise<void> {
    if ((await resolve(stash.ref)) !== stash.oid) {
      throw new Error('The stash list has changed, reload and try again');
    }
  }

  return {
    async getStashes() {
      return parseStashes(await git('stash', 'list', `--format=${FORMAT}`));
    },

    async stash({ message, includeUntracked = false } = {}) {
      const before = await resolve('refs/stash');
      await git(
        'stash',
        'push',
        '--quiet',
        ...(includeUntracked ? ['--include-untracked'] : []),
        ...(message ? ['--message', message] : []),
      );

      // Git exits successfully when there was nothing to stash.
      if ((await resolve('refs/stash')) === before) {
        throw new Error('No local changes to stash');
      }
    },

    async applyStash(stash) {
      await git('stash', 'apply', '--quiet', stash.oid);
    },

    async popStash(stash) {
      await verify(stash);
      await git('stash', 'pop', '--quiet', stash.ref);
    },

    async dropStash(stash) {
      await verify(stash);
      await git('stash', 'drop', '--quiet', stash.ref);
    },

    getStashDiff(stash) {
      return git(
        'stash',
        'show',
        '--patch',
        '--include-untracked',
        '--no-color',
        '--no-ext-diff',
        stash.oid,
      );
    },
  };
}

/** Parses the output of `git stash list` in `FORMAT`. */
export function parseStashes(output: string): Stash[] {
  const stashes: Stash[] = [];

  for (const line of output.split('\n')) {
    if (!line) {
      continue;
    }

    const fields = line.split('\0');
    if (fields.length !== 3) {
      throw new Error(`Unexpected stash record: ${JSON.stringify(line)}`);
    }

    const [oid = '', createdAt = '', description = ''] = fields;
    stashes.push({
      // The position is not read from git: depending on the user's date
      // settings, git prints a date in its place.
      ref: `stash@{${stashes.length}}`,
      oid,
      createdAt: Number(createdAt),
      ...parseDescription(description),
    });
  }

  return stashes;
}

/**
 * Git describes a stash as `On <branch>: <message>` when a message was given
 * and as `WIP on <branch>: <hash> <subject>` otherwise.
 */
function parseDescription(
  description: string,
): Pick<Stash, 'branch' | 'message'> {
  const match = /^(WIP on|On) (.+?): (.*)$/.exec(description);
  if (!match) {
    return { branch: undefined, message: description };
  }

  const [, prefix, branch, rest = ''] = match;
  return {
    branch: branch === '(no branch)' ? undefined : branch,
    message: prefix === 'On' ? rest : `WIP ${rest}`,
  };
}
