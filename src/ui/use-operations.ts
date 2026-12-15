import { useCallback, useEffect, useRef, useState } from 'react';
import { errorMessage } from '../error-message.js';

/** Something to tell the user about what just happened. */
export type Message = {
  kind: 'info' | 'error';
  text: string;
  timeoutMs?: number;
};

export type Operations = {
  /** Goes up whenever the repository may have changed: time to reload. */
  revision: number;
  /** Whether an operation is running. */
  busy: boolean;
  /** Outcome of the last operation, if there is something to say. */
  message: Message | undefined;
  /**
   * Runs an operation that changes the repository, reports `done` or the
   * reason it failed, and has everything reloaded afterwards.
   *
   * Ignored while another operation is running, so that the next one is
   * always chosen by a user who has seen the result of the previous one.
   */
  run: (
    operation: () => Promise<void>,
    done?: string,
    timeoutMs?: number,
  ) => void;
  /** Reloads without changing anything. */
  reload: () => void;
  /** Shows a message that is not the outcome of an operation. */
  notify: (message: Message) => void;
};

/** Runs repository operations one at a time and tracks their outcome. */
export function useOperations(): Operations {
  const [revision, setRevision] = useState(0);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<Message>();
  const running = useRef(false);

  useEffect(() => {
    if (!message?.timeoutMs) return;
    const timer = setTimeout(() => setMessage(undefined), message.timeoutMs);
    return () => clearTimeout(timer);
  }, [message]);

  const run = useCallback(
    (operation: () => Promise<void>, done?: string, timeoutMs?: number) => {
      if (running.current) {
        return;
      }

      running.current = true;
      setBusy(true);
      void (async () => {
        try {
          await operation();
          setMessage(
            done ? { kind: 'info', text: done, timeoutMs } : undefined,
          );
        } catch (error) {
          setMessage({ kind: 'error', text: errorMessage(error) });
        } finally {
          running.current = false;
          setBusy(false);
          // Also after a failure: the operation may have partly applied.
          setRevision((current) => current + 1);
        }
      })();
    },
    [],
  );

  const reload = useCallback(() => {
    if (!running.current) {
      setMessage(undefined);
      setRevision((current) => current + 1);
    }
  }, []);

  return { revision, busy, message, run, reload, notify: setMessage };
}
