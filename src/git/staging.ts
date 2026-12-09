import type { Git } from './run-git.js';
import { parseStatus, type FileStatus, type RepoStatus } from './status.js';

/** Operations on the working tree and the index. */
export type StagingOperations = {
  getStatus: () => Promise<RepoStatus>;
  /** Stages the given paths (relative to the root), deletions included. */
  stage: (paths: readonly string[]) => Promise<void>;
  /** Removes the given paths (relative to the root) from the index. */
  unstage: (paths: readonly string[]) => Promise<void>;
  /** Stages every change in the working tree, new files included. */
  stageAll: () => Promise<void>;
  /** Empties the index, leaving the working tree as it is. */
  unstageAll: () => Promise<void>;
  /**
   * Throws away the unstaged changes of a file: a tracked file goes back to
   * what is in the index, an untracked one is deleted. This cannot be undone.
   */
  discard: (file: Pick<FileStatus, 'path' | 'index'>) => Promise<void>;
};

export function createStagingOperations(git: Git): StagingOperations {
  return {
    async getStatus() {
      // Reading the status must not take locks that would make a git command
      // the user runs in another terminal fail.
      const output = await git(
        '--no-optional-locks',
        'status',
        '--porcelain=v2',
        '--branch',
        // Every new file on its own, not just the directory it is in, so
        // that each one can be reviewed and staged separately.
        '--untracked-files=all',
        '-z',
      );
      return parseStatus(output);
    },

    async stage(paths) {
      await git('add', '--', ...paths);
    },

    async unstage(paths) {
      // Unlike `git restore --staged`, this also works before the first commit.
      await git('reset', '--quiet', '--', ...paths);
    },

    async stageAll() {
      await git('add', '--all');
    },

    async unstageAll() {
      await git('reset', '--quiet');
    },

    async discard(file) {
      if (file.index === '?') {
        await git('clean', '--force', '--', file.path);
      } else {
        await git('restore', '--worktree', '--', file.path);
      }
    },
  };
}
