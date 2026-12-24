import type { Branch } from '../git/branches.js';
import type { PushTarget } from '../git/remotes.js';
import type { Repository } from '../git/repository.js';
import type { RepoStatus } from '../git/status.js';
import type { Prompt } from './prompt.js';
import type { Message } from './use-operations.js';

/** What the app gives to whichever view is on screen. */
export type ViewProps = {
  fetch: () => void;
  pull: () => void;
  push: (branch: Branch, target: PushTarget) => void;
  askModel: (
    title: string,
    diff: { value?: string; error?: string; isLoading: boolean },
    selectedBranch?: string,
    initialQuestion?: string,
  ) => void;
  repository: Repository;
  /** Current status of the repository; `undefined` until it has loaded. */
  status: RepoStatus | undefined;
  /** Whether key presses are meant for this view right now. */
  isActive: boolean;
  /** Updates the bottom-line shortcuts for the visible view. */
  setHints: (hints: string) => void;
  /** Goes up whenever the repository may have changed: time to reload. */
  revision: number;
  /**
   * Remote branches whose branch is gone from the remote, as full refs.
   * Empty until the remotes have answered.
   */
  staleBranches: ReadonlySet<string>;
  /** Space the view has to fill, in terminal cells. */
  width: number;
  height: number;
  /** Runs an operation that changes the repository. See `useOperations`. */
  run: (
    operation: () => Promise<void>,
    done?: string,
    timeoutMs?: number,
  ) => void;
  /** Asks the user for text or for a confirmation. */
  ask: (prompt: Prompt) => void;
  /** Tells the user something on the message line. */
  notify: (message: Message) => void;
};

/** Splits the width of a view into a list column and a detail column. */
export function splitColumns(width: number): { left: number; right: number } {
  const left = Math.max(24, Math.min(48, Math.floor(width * 0.38)));
  return { left, right: Math.max(0, width - left) };
}
