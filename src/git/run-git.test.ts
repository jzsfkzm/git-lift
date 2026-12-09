import { describe, expect, it } from '@jest/globals';
import { GitError, runGit } from './run-git.js';

describe('runGit', () => {
  it('resolves with stdout', async () => {
    await expect(runGit(['--version'])).resolves.toMatch(/^git version /);
  });

  it('rejects with the exit code and a readable message when git fails', async () => {
    const failure = runGit(['not-a-command']);

    await expect(failure).rejects.toBeInstanceOf(GitError);
    await expect(failure).rejects.toMatchObject({
      args: ['not-a-command'],
      exitCode: 1,
      message: expect.stringContaining("'not-a-command' is not a git command"),
    });
  });

  it('strips the "fatal:" prefix from git diagnostics', async () => {
    // Which of the two it is depends on where the tests run from.
    await expect(runGit(['rev-parse', 'no-such-ref^{commit}'])).rejects.toThrow(
      /^(ambiguous argument|not a git repository)/,
    );
  });

  it('keeps what git printed to stdout before failing', async () => {
    // `git diff --no-index` exits with 1 to say that the files differ.
    const failure = runGit([
      'diff',
      '--no-index',
      '--',
      '/dev/null',
      'package.json',
    ]);

    await expect(failure).rejects.toMatchObject({
      exitCode: 1,
      stdout: expect.stringContaining('+++ b/package.json'),
      message: expect.stringContaining('+++ b/package.json'),
    });
  });

  it('never lets git wait for an editor or a prompt', async () => {
    await expect(runGit(['var', 'GIT_EDITOR'])).resolves.toBe(':\n');
  });

  it('gives git no terminal to ask on, nor anything to read', async () => {
    // What ssh does to ask for a passphrase. Git runs the alias in a shell.
    await expect(
      runGit(['-c', 'alias.ask=!: </dev/tty', 'ask']),
    ).rejects.toThrow('/dev/tty');
    await expect(runGit(['-c', 'alias.read=!cat', 'read'])).resolves.toBe('');
  });

  it('rejects without an exit code when git cannot be started', async () => {
    const failure = runGit(['--version'], { cwd: '/no/such/directory' });

    await expect(failure).rejects.toBeInstanceOf(GitError);
    await expect(failure).rejects.toMatchObject({
      exitCode: undefined,
      message: expect.stringContaining('could not run git'),
    });
  });
});
