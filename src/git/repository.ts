import { runGit } from './run-git.js';
import { parseStatus, type RepoStatus } from './status.js';

/** Git operations bound to one repository. */
export type Repository = {
  /** Absolute path of the working tree's top-level directory. */
  readonly root: string;
  getStatus: () => Promise<RepoStatus>;
  /** Stages the given paths (relative to `root`), deletions included. */
  stage: (paths: readonly string[]) => Promise<void>;
  /** Removes the given paths (relative to `root`) from the index. */
  unstage: (paths: readonly string[]) => Promise<void>;
};

/**
 * Opens the repository containing `cwd`.
 *
 * Rejects with a `GitError` when `cwd` is not inside a git working tree.
 */
export async function openRepository(cwd: string): Promise<Repository> {
  const root = (await runGit(['rev-parse', '--show-toplevel'], { cwd })).trim();

  // Status paths are relative to the top level, so every command runs there.
  // Paths are passed literally: a file named `*.ts` or `:x` is just a file.
  const git = (...args: string[]) =>
    runGit(['--literal-pathspecs', ...args], { cwd: root });

  return {
    root,

    async getStatus() {
      // Reading the status must not take locks that would make a git command
      // the user runs in another terminal fail.
      const output = await git(
        '--no-optional-locks',
        'status',
        '--porcelain=v2',
        '--branch',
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
  };
}
