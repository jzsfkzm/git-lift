import { useCallback, useEffect, useRef, useState } from 'react';
import { errorMessage } from '../error-message.js';
import type { Repository } from '../git/repository.js';
import type { RepoStatus } from '../git/status.js';

export type StatusController = {
  /** Latest known status; `undefined` until the first load has finished. */
  status: RepoStatus | undefined;
  /** Why the most recent git command failed, if it did. */
  error: string | undefined;
  /**
   * Runs `operation` (if given) and then reloads the status.
   *
   * Ignored while a previous call is still in flight, so that an operation is
   * only ever chosen based on a status that reflects all earlier ones.
   */
  run: (operation?: () => Promise<void>) => void;
};

/** Loads the repository status and keeps it current across operations. */
export function useStatus(repository: Repository): StatusController {
  const [status, setStatus] = useState<RepoStatus>();
  const [error, setError] = useState<string>();
  const running = useRef(false);

  const run = useCallback(
    (operation?: () => Promise<void>) => {
      if (running.current) {
        return;
      }

      running.current = true;
      void (async () => {
        let failure: string | undefined;

        try {
          await operation?.();
        } catch (error) {
          failure = errorMessage(error);
        }

        // Reload even after a failure: the operation may have partly applied.
        try {
          setStatus(await repository.getStatus());
        } catch (error) {
          failure ??= errorMessage(error);
        } finally {
          running.current = false;
        }

        setError(failure);
      })();
    },
    [repository],
  );

  useEffect(() => {
    run();
  }, [run]);

  return { status, error, run };
}
