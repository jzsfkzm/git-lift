import { GitError, type Git } from './run-git.js';

/** Resolves a ref to a commit, or to `undefined` if there is no such ref. */
export async function resolveRef(
  git: Git,
  ref: string,
): Promise<string | undefined> {
  try {
    return (await git('rev-parse', '--verify', '--quiet', ref)).trim();
  } catch (error) {
    // Status 1 without a message is how git says "no such ref" when quiet.
    if (error instanceof GitError && error.exitCode === 1) {
      return undefined;
    }

    throw error;
  }
}
