import { createRewordOperations, type RewordOperations } from './reword.js';
import { createCommitPlans, type CommitPlans } from './commit-plan.js';
import { createBranchOperations, type BranchOperations } from './branches.js';
import { createHistoryOperations, type HistoryOperations } from './history.js';
import { createRemoteOperations, type RemoteOperations } from './remotes.js';
import { runGit, type Git } from './run-git.js';
import { createStagingOperations, type StagingOperations } from './staging.js';
import { createStashOperations, type StashOperations } from './stashes.js';

/** Git operations bound to one repository. */
export type Repository = {
  /** Absolute path of the working tree's top-level directory. */
  readonly root: string;
} & RewordOperations &
  CommitPlans &
  StagingOperations &
  BranchOperations &
  HistoryOperations &
  StashOperations &
  RemoteOperations;

/**
 * Opens the repository containing `cwd`.
 *
 * Rejects with a `GitError` when `cwd` is not inside a git working tree.
 */
export async function openRepository(cwd: string): Promise<Repository> {
  const root = (await runGit(['rev-parse', '--show-toplevel'], { cwd })).trim();

  // Status paths are relative to the top level, so every command runs there.
  const git: Git = (...args) => runGit(args, { cwd: root });
  const gitUntil =
    (signal: AbortSignal): Git =>
    (...args) =>
      runGit(args, { cwd: root, signal });

  const staging = createStagingOperations(git, (input) =>
    runGit(['apply', '--cached', '--whitespace=nowarn', '-'], {
      cwd: root,
      input,
    }),
  );
  return {
    root,
    ...staging,
    ...createRewordOperations(root, git),
    ...createCommitPlans(root, git, staging),
    ...createBranchOperations(git),
    ...createHistoryOperations(git),
    ...createStashOperations(git),
    ...createRemoteOperations(git, gitUntil),
  };
}
