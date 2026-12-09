import { useEffect, useState } from 'react';
import { errorMessage } from '../error-message.js';
import type { Repository } from '../git/repository.js';
import type { Message } from './use-operations.js';

const NONE: ReadonlySet<string> = new Set();

/**
 * Asks the remotes which of their branches are gone: once to begin with, and
 * again whenever `request` changes. Returns the remote branches to leave out,
 * as full refs; none until the remotes have answered.
 *
 * This goes over the network, which is why it is not tied to `revision`: it
 * would run after every operation. It never holds the views up either. They
 * show what git knows, and less once the answer is in.
 */
export function useStaleBranches(
  repository: Repository,
  request: number,
  notify: (message: Message) => void,
): ReadonlySet<string> {
  const [stale, setStale] = useState(NONE);

  useEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;

    repository.getStaleBranches({ signal }).then(
      (found) => {
        if (signal.aborted) {
          return;
        }

        setStale(new Set(found.stale));
        if (found.failed.length > 0) {
          notify({
            kind: 'error',
            text: found.failed
              .map(
                ({ remote, reason }) =>
                  `Could not ask ${remote} for its branches: ${reason}`,
              )
              .join('\n'),
          });
        }
      },
      (error: unknown) => {
        if (!signal.aborted) {
          notify({ kind: 'error', text: errorMessage(error) });
        }
      },
    );

    // Also when the app quits: a remote that takes its time must not keep
    // the process around.
    return () => {
      controller.abort();
    };
  }, [repository, request, notify]);

  return stale;
}
