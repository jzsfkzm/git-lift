import { errorMessage } from '../error-message.js';
import { GitError, type Git } from './run-git.js';

/** How long a remote gets to answer, unless told otherwise. */
const ANSWER_TIMEOUT_MS = 10_000;

export type StaleBranches = {
  /**
   * Full refs of the remote branches whose branch is gone from the remote,
   * e.g. `refs/remotes/origin/topic`.
   */
  stale: string[];
  /** Remotes that could not be asked. Nothing of theirs is in `stale`. */
  failed: { remote: string; reason: string }[];
};

/** Operations that talk to the remotes. */
export type PushTarget = { remote: string; ref: string; setUpstream: boolean };

export type RemoteOperations = {
  /** Fetches all configured remotes. */
  fetchRemotes: (signal: AbortSignal) => Promise<void>;
  /** Pulls the checked-out branch from its configured upstream. */
  pullCurrentBranch: (signal: AbortSignal) => Promise<void>;
  /** Local configuration only. Remote names and branch names can contain slashes. */
  getPushInfo: () => Promise<{
    remotes: string[];
    upstreams: Map<string, PushTarget>;
  }>;
  pushBranch: (
    branch: { ref: string; oid: string },
    target: PushTarget,
    signal: AbortSignal,
  ) => Promise<void>;
  /**
   * Asks every remote which branches it has, and finds the remote branches
   * of this repository that are no longer among them: the ones that
   * `git fetch --prune` would delete. Nothing is fetched or deleted.
   *
   * A remote that does not answer in time counts as failed. `signal` stops
   * the asking altogether.
   */
  getStaleBranches: (options?: {
    signal?: AbortSignal;
  }) => Promise<StaleBranches>;
};

/** A fetch refspec: which refs of the remote are kept here, and as what. */
export type Refspec = {
  /** On the remote, e.g. `refs/heads/*`. */
  source: string;
  /** In this repository, e.g. `refs/remotes/origin/*`. */
  destination: string;
};

export function createRemoteOperations(
  git: Git,
  /** Like `git`, for commands that can hang: stopped when `signal` aborts. */
  gitUntil: (signal: AbortSignal) => Git,
  { timeoutMs = ANSWER_TIMEOUT_MS } = {},
): RemoteOperations {
  async function fetchRefspecs(remote: string): Promise<Refspec[]> {
    try {
      const output = await git('config', '--get-all', `remote.${remote}.fetch`);
      return linesOf(output).flatMap((line) => parseRefspec(line) ?? []);
    } catch (error) {
      // Exit status 1 says that there is no such setting.
      if (error instanceof GitError && error.exitCode === 1) {
        return [];
      }

      throw error;
    }
  }

  async function staleOf(
    remote: string,
    remoteBranches: readonly string[],
    signal: AbortSignal,
  ): Promise<string[]> {
    // The refs on the remote that each remote branch can come from.
    const origins = new Map<string, string[]>();
    const asked = new Set<string>();
    for (const refspec of await fetchRefspecs(remote)) {
      for (const ref of remoteBranches) {
        const source = sourceOf(ref, refspec);
        if (source !== undefined) {
          origins.set(ref, [...(origins.get(ref) ?? []), source]);
          asked.add(refspec.source);
        }
      }
    }

    // Nothing of this remote is kept here: no reason to bother it.
    if (origins.size === 0) {
      return [];
    }

    const output = await gitUntil(signal)('ls-remote', '--', remote, ...asked);
    // Each line is a commit, a tab and the full ref.
    const existing = new Set(
      linesOf(output).map((line) => line.slice(line.indexOf('\t') + 1)),
    );

    return [...origins]
      .filter(([, sources]) => !sources.some((source) => existing.has(source)))
      .map(([ref]) => ref);
  }

  return {
    async fetchRemotes(signal) {
      const timeout = AbortSignal.timeout(60000);
      try {
        await gitUntil(AbortSignal.any([signal, timeout]))(
          'fetch',
          '--all',
          '--no-prune',
          '--no-recurse-submodules',
        );
      } catch (error) {
        if (timeout.aborted)
          throw new Error('Fetch timed out after 60 seconds.', {
            cause: error,
          });
        throw error;
      }
    },
    async pullCurrentBranch(signal) {
      await git('symbolic-ref', '--quiet', 'HEAD');
      const timeout = AbortSignal.timeout(60000);
      try {
        await gitUntil(AbortSignal.any([signal, timeout]))(
          'pull',
          '--ff-only',
          '--no-rebase',
        );
      } catch (error) {
        if (timeout.aborted)
          throw new Error(
            'Pull timed out after 60 seconds. Check the repository before retrying.',
            {
              cause: error,
            },
          );
        throw error;
      }
    },
    async getPushInfo() {
      const remotes = linesOf(await git('remote'));
      const upstreams = new Map<string, PushTarget>();
      if (remotes.length) {
        const output = await git(
          'for-each-ref',
          '--format=%(refname)%00%(upstream:remotename)%00%(upstream:remoteref)',
          'refs/heads',
        );
        for (const row of linesOf(output)) {
          const [local, remote, ref] = row.split('\0');
          if (local && remote && remote !== '.' && ref)
            upstreams.set(local, { remote, ref, setUpstream: false });
        }
      }
      return { remotes, upstreams };
    },

    async pushBranch(branch, target, signal) {
      const { remote, ref, setUpstream } = target;
      if (
        !branch.ref.startsWith('refs/heads/') ||
        !ref.startsWith('refs/heads/')
      )
        throw new Error('Can only push local branches to remote branches');
      if (!linesOf(await git('remote')).includes(remote))
        throw new Error('Unknown remote: ' + remote);
      const tip = (await git('rev-parse', '--verify', branch.ref)).trim();
      if (tip !== branch.oid)
        throw new Error('The branch moved. Refresh before pushing.');
      const timeout = AbortSignal.timeout(60000);
      try {
        await gitUntil(AbortSignal.any([signal, timeout]))(
          'push',
          '--no-follow-tags',
          '--recurse-submodules=no',
          ...(setUpstream ? ['--set-upstream'] : []),
          '--',
          remote,
          branch.ref + ':' + ref,
        );
      } catch (error) {
        if (timeout.aborted)
          throw new Error(
            'Push timed out after 60 seconds. Check the remote before retrying.',
            { cause: error },
          );
        throw error;
      }
    },
    async getStaleBranches({ signal } = {}) {
      const remotes = linesOf(await git('remote'));
      if (remotes.length === 0) {
        return { stale: [], failed: [] };
      }

      const remoteBranches = linesOf(
        await git(
          'for-each-ref',
          '--format=%(refname)%00%(symref)',
          'refs/remotes',
        ),
      )
        .map((line) => line.split('\0'))
        // `origin/HEAD` only points at the default branch of the remote.
        .flatMap(([ref = '', symref = '']) => (symref ? [] : [ref]));

      const limit = AbortSignal.timeout(timeoutMs);
      const until = signal ? AbortSignal.any([signal, limit]) : limit;
      const result: StaleBranches = { stale: [], failed: [] };

      await Promise.all(
        remotes.map(async (remote) => {
          try {
            result.stale.push(
              ...(await staleOf(remote, remoteBranches, until)),
            );
          } catch (error) {
            result.failed.push({
              remote,
              reason: limit.aborted
                ? `no answer within ${timeoutMs / 1000} seconds`
                : (linesOf(errorMessage(error))[0] ?? 'unknown reason'),
            });
          }
        }),
      );

      // The remotes answer in any order.
      result.stale.sort();
      result.failed.sort((a, b) => a.remote.localeCompare(b.remote));
      return result;
    },
  };
}

/**
 * Parses one fetch refspec, e.g. `+refs/heads/*:refs/remotes/origin/*`.
 * Returns `undefined` for the ones that keep nothing under a name of its own:
 * without a destination, or excluding refs (`^refs/heads/wip/*`).
 */
export function parseRefspec(text: string): Refspec | undefined {
  // A leading `+` allows updates that are not fast-forwards.
  const [source = '', destination = ''] = text.replace(/^\+/, '').split(':');

  return source && destination && !source.startsWith('^')
    ? { source, destination }
    : undefined;
}

/**
 * The ref on the remote that `refspec` keeps as `ref` in this repository, or
 * `undefined` when it is not this refspec that does.
 */
export function sourceOf(
  ref: string,
  { source, destination }: Refspec,
): string | undefined {
  const star = destination.indexOf('*');
  if (star === -1) {
    return ref === destination ? source : undefined;
  }

  const prefix = destination.slice(0, star);
  const suffix = destination.slice(star + 1);
  if (
    ref.length < prefix.length + suffix.length ||
    !ref.startsWith(prefix) ||
    !ref.endsWith(suffix)
  ) {
    return undefined;
  }

  const matched = ref.slice(prefix.length, ref.length - suffix.length);
  // As a function: a `$` in a branch name is not a replacement pattern.
  return source.replace('*', () => matched);
}

function linesOf(output: string): string[] {
  return output.split('\n').filter(Boolean);
}
