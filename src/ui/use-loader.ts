import { useEffect, useState } from 'react';
import { errorMessage } from '../error-message.js';

export type Loaded<T> = {
  /** The loaded data; `undefined` until the first load has finished. */
  value: T | undefined;
  /** Why loading failed, if it did. */
  error: string | undefined;
  /**
   * Whether what was asked for last is not in yet: `value` and `error` are
   * those of an earlier load, or there are none.
   */
  isLoading: boolean;
};

type State<T> = {
  load: unknown;
  revision: number;
  value: T | undefined;
  error: string | undefined;
};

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
    revision,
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
          setState({ load, revision, value, error: undefined });
        }
      },
      (error: unknown) => {
        if (!stale) {
          setState({
            load,
            revision,
            value: undefined,
            error: errorMessage(error),
          });
        }
      },
    );

    return () => {
      stale = true;
    };
  }, [load, revision]);

  const isLoading =
    load !== undefined && (state.load !== load || state.revision !== revision);

  return state.load === load || keepPrevious
    ? { value: state.value, error: state.error, isLoading }
    : { value: undefined, error: undefined, isLoading };
}
