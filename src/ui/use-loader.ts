import { useEffect, useState } from 'react';
import { errorMessage } from '../error-message.js';

export type Loaded<T> = {
  /** The loaded data; `undefined` until the first load has finished. */
  value: T | undefined;
  /** Why loading failed, if it did. */
  error: string | undefined;
};

type State<T> = Loaded<T> & { load: unknown };

/**
 * Calls `load` and keeps its result, loading again whenever `load` itself or
 * `revision` changes. Pass a function that is stable between renders
 * (`useCallback`), or `undefined` when there is nothing to load.
 *
 * While reloading for a new `revision` the previous value stays, so the screen
 * does not flicker. A different `load` asks for different data, so the value
 * of the previous one is not shown in its place, unless `keepPrevious` says
 * that it is the same thing seen another way.
 */
export function useLoader<T>(
  load: (() => Promise<T>) | undefined,
  revision: number,
  { keepPrevious = false } = {},
): Loaded<T> {
  const [state, setState] = useState<State<T>>({
    load: undefined,
    value: undefined,
    error: undefined,
  });

  useEffect(() => {
    if (!load) {
      return;
    }

    let stale = false;
    load().then(
      (value) => {
        if (!stale) {
          setState({ load, value, error: undefined });
        }
      },
      (error: unknown) => {
        if (!stale) {
          setState({ load, value: undefined, error: errorMessage(error) });
        }
      },
    );

    return () => {
      stale = true;
    };
  }, [load, revision]);

  return state.load === load || keepPrevious
    ? { value: state.value, error: state.error }
    : { value: undefined, error: undefined };
}
