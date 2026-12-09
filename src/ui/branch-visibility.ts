import type { Branch } from '../git/branches.js';

/** Local branches that are of interest whatever became of their upstream. */
const TRUNKS = new Set(['main', 'master']);

export type BranchVisibility = {
  /**
   * Whether the branch was deleted on its remote: the branch itself for a
   * remote one, the branch it tracks for a local one.
   */
  gone: boolean;
  /** Whether the branches view leaves it out until asked for everything. */
  hidden: boolean;
};

/**
 * Decides what the branches view is about: the work of the person in front
 * of it, not every branch that anybody ever pushed.
 *
 * - A local branch is in, until the branch it tracks is deleted on the
 *   remote: then it is done with, usually merged. The branch that is checked
 *   out stays whatever happens, and so do `main` and `master`.
 * - A remote branch is in when a local branch tracks it, and when it is the
 *   default branch of its remote, which everything else forks from. Not when
 *   it is gone from the remote and only lingers here until it is pruned.
 *
 * `staleBranches` are the remote branches that their remote no longer has,
 * as full refs. Returns the verdict for each branch by its ref.
 */
export function judgeBranches(
  branches: readonly Branch[],
  staleBranches: ReadonlySet<string>,
): Map<string, BranchVisibility> {
  const tracked = new Set(
    branches.flatMap((branch) =>
      branch.kind === 'local' && branch.upstream ? [branch.upstream] : [],
    ),
  );

  return new Map(
    branches.map((branch) => {
      if (branch.kind === 'remote') {
        const gone = staleBranches.has(branch.ref);
        const wanted = tracked.has(branch.ref) || branch.remoteDefault;
        return [branch.ref, { gone, hidden: gone || !wanted }];
      }

      const gone =
        // Git knows once the remote branch has been pruned; before that,
        // only the remote does.
        branch.upstreamGone ||
        (branch.upstream !== undefined && staleBranches.has(branch.upstream));
      const kept = branch.current || TRUNKS.has(branch.name);
      return [branch.ref, { gone, hidden: gone && !kept }];
    }),
  );
}
