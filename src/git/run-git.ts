import { execFile } from 'node:child_process';

/** Largest git output we are willing to buffer (e.g. a status of a huge tree). */
const MAX_BUFFER = 64 * 1024 * 1024;

export type RunGitOptions = {
  /** Directory to run git in. Defaults to the current working directory. */
  cwd?: string;
};

/** Runs git inside one repository and resolves with its stdout. */
export type Git = (...args: string[]) => Promise<string>;

/** Thrown when git cannot be started or exits with a non-zero status. */
export class GitError extends Error {
  override readonly name = 'GitError';
  readonly args: readonly string[];
  /** Exit status, or `undefined` when git could not be started at all. */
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
  return new Promise((resolve, reject) => {
    execFile(
      'git',
      args,
      {
        cwd: options.cwd,
        encoding: 'utf8',
        maxBuffer: MAX_BUFFER,
        env: { ...process.env, ...NON_INTERACTIVE },
      },
      (error, stdout, stderr) => {
        if (!error) {
          resolve(stdout);
          return;
        }

        // A string code (e.g. ENOENT) means the process never ran: git is not
        // installed, or the working directory is gone.
        if (typeof error.code !== 'number') {
          reject(
            new GitError(args, {
              message: `could not run git (${error.message})`,
            }),
          );
          return;
        }

        reject(
          new GitError(args, {
            message: describeFailure(args, stdout, stderr, error.code),
            exitCode: error.code,
            stdout,
            stderr,
          }),
        );
      },
    );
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
