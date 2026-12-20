import { spawn } from 'node:child_process';

/** Largest git output we are willing to buffer (e.g. a status of a huge tree). */
const MAX_BUFFER = 64 * 1024 * 1024;

export type RunGitOptions = {
  /** Directory to run git in. Defaults to the current working directory. */
  cwd?: string;
  /**
   * Stops git, and everything it started, when it aborts. For commands that
   * can hang, like the ones that talk to a remote.
   */
  signal?: AbortSignal;
  /** Optional non-interactive input, such as a patch for git apply. */
  input?: string;
  /** Isolate a proposed commit from unrelated staged changes. */
  indexFile?: string;
};

/** Runs git inside one repository and resolves with its stdout. */
export type Git = (...args: string[]) => Promise<string>;

/**
 * Thrown when git cannot be started, exits with a non-zero status, or is
 * stopped before it finishes.
 */
export class GitError extends Error {
  override readonly name = 'GitError';
  readonly args: readonly string[];
  /** Exit status, or `undefined` when git did not get to exit by itself. */
  readonly exitCode: number | undefined;
  /** What git printed before failing. Some commands report there. */
  readonly stdout: string;
  readonly stderr: string;

  constructor(
    args: readonly string[],
    details: {
      message: string;
      exitCode?: number;
      stdout?: string;
      stderr?: string;
    },
  ) {
    super(details.message);
    this.args = args;
    this.exitCode = details.exitCode;
    this.stdout = details.stdout ?? '';
    this.stderr = details.stderr ?? '';
  }
}

/**
 * Git runs behind a full-screen UI, so it must never wait for the user:
 * no credential prompt on the terminal, and no editor for commit messages
 * (`:` makes git keep the message it proposed).
 */
const NON_INTERACTIVE = { GIT_TERMINAL_PROMPT: '0', GIT_EDITOR: ':' };

const STOPPED = 'git was stopped before it finished';

/**
 * Runs `git` with the given arguments and resolves with its stdout.
 *
 * Arguments are passed straight to the process, never through a shell, so
 * paths and refs need no quoting.
 */
export function runGit(
  args: readonly string[],
  options: RunGitOptions = {},
): Promise<string> {
  const { signal } = options;

  return new Promise((resolve, reject) => {
    const fail = (
      message: string,
      details: { exitCode?: number; stdout?: string; stderr?: string } = {},
    ) => {
      reject(new GitError(args, { message, ...details }));
    };

    if (signal?.aborted) {
      fail(STOPPED);
      return;
    }

    const child = spawn('git', args, {
      cwd: options.cwd,
      env: {
        ...process.env,
        ...NON_INTERACTIVE,
        ...(options.indexFile && { GIT_INDEX_FILE: options.indexFile }),
      },
      // A session of its own has no terminal. The programs git starts (ssh
      // for a passphrase, gpg, a hook) ask there whatever the environment
      // says, and would do it on top of the UI.
      detached: true,
      stdio: [options.input === undefined ? 'ignore' : 'pipe', 'pipe', 'pipe'],
    });

    if (options.input !== undefined) {
      child.stdin?.on('error', (error: NodeJS.ErrnoException) => {
        if (error.code !== 'EPIPE') fail(error.message);
      });
      child.stdin?.end(options.input);
    }

    const stop = () => {
      if (child.pid === undefined) {
        return;
      }

      try {
        // Git leads a process group (`detached`), so this also reaches what
        // it started. A surviving ssh would keep the pipes open.
        process.kill(-child.pid);
      } catch {
        // Nothing left to stop.
      }
    };
    const onAbort = () => {
      stop();
      // Without waiting for the pipes to close: this must not hang as well.
      fail(STOPPED);
    };
    signal?.addEventListener('abort', onAbort, { once: true });

    const output = { stdout: '', stderr: '' };
    for (const name of ['stdout', 'stderr'] as const) {
      child[name]!.setEncoding('utf8').on('data', (chunk: string) => {
        output[name] += chunk;
        if (output[name].length > MAX_BUFFER) {
          stop();
          fail(`could not run git (it printed more than ${MAX_BUFFER} bytes)`);
        }
      });
    }

    // The process never ran: git is not installed, or the working directory
    // is gone.
    child.on('error', (error) => {
      signal?.removeEventListener('abort', onAbort);
      fail(`could not run git (${error.message})`);
    });

    child.on('close', (exitCode, killedBy) => {
      signal?.removeEventListener('abort', onAbort);
      if (exitCode === 0) {
        resolve(output.stdout);
      } else if (exitCode === null) {
        fail(`git was stopped (${killedBy ?? 'unknown signal'})`);
      } else {
        fail(describeFailure(args, output.stdout, output.stderr, exitCode), {
          exitCode,
          ...output,
        });
      }
    });
  });
}

function describeFailure(
  args: readonly string[],
  stdout: string,
  stderr: string,
  exitCode: number,
): string {
  // Most failures are explained on stderr, but e.g. a merge that stops on
  // conflicts says so on stdout only.
  const output = stderr.trim() || stdout.trim();
  if (output) {
    // Git prefixes its own diagnostics; the prefix is noise in a UI.
    return output.replace(/^(fatal|error): /, '');
  }

  return `git ${args[0] ?? ''} exited with code ${exitCode}`;
}
