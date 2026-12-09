import { createBranchOperations, type BranchOperations } from './branches.js';
import { createHistoryOperations, type HistoryOperations } from './history.js';
import { runGit, type Git } from './run-git.js';
import { createStagingOperations, type StagingOperations } from './staging.js';
import { createStashOperations, type StashOperations } from './stashes.js';

/** Git operations bound to one repository. */
export type Repository = {
  /** Absolute path of the working tree's top-level directory. */
  readonly root: string;
} & StagingOperations &
  BranchOperations &
  HistoryOperations &
  StashOperations;

/**
 * Opens the repository containing `cwd`.
 *
 * Rejects with a `GitError` when `cwd` is not inside a git working tree.
 */
export async function openRepository(cwd: string): Promise<Repository> {
  const root = (await runGit(['rev-parse', '--show-toplevel'], { cwd })).trim();

  // Status paths are relative to the top level, so every command runs there.
  const git: Git = (...args) => runGit(args, { cwd: root });

  return {
    root,
    ...createStagingOperations(git),
    ...createBranchOperations(git),
    ...createHistoryOperations(git),
    ...createStashOperations(git),
  };
}
