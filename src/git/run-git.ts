import { execFile } from 'node:child_process';

/** Largest git output we are willing to buffer (e.g. a status of a huge tree). */
const MAX_BUFFER = 64 * 1024 * 1024;

export type RunGitOptions = {
  /** Directory to run git in. Defaults to the current working directory. */
  cwd?: string;
};

/** Thrown when git cannot be started or exits with a non-zero status. */
export class GitError extends Error {
  override readonly name = 'GitError';
  readonly args: readonly string[];
  /** Exit status, or `undefined` when git could not be started at all. */
  readonly exitCode: number | undefined;
  readonly stderr: string;

  constructor(
    args: readonly string[],
    details: { message: string; exitCode?: number; stderr?: string },
  ) {
    super(details.message);
    this.args = args;
    this.exitCode = details.exitCode;
    this.stderr = details.stderr ?? '';
  }
}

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
      { cwd: options.cwd, encoding: 'utf8', maxBuffer: MAX_BUFFER },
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
            message: describeFailure(args, stderr, error.code),
            exitCode: error.code,
            stderr,
          }),
        );
      },
    );
  });
}

function describeFailure(
  args: readonly string[],
  stderr: string,
  exitCode: number,
): string {
  const output = stderr.trim();
  if (output) {
    // Git prefixes its own diagnostics; the prefix is noise in a UI.
    return output.replace(/^(fatal|error): /, '');
  }

  return `git ${args[0] ?? ''} exited with code ${exitCode}`;
}
