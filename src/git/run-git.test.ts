import { describe, expect, it } from '@jest/globals';
import { readFileSync } from 'node:fs';
import { rm } from 'node:fs/promises';
import path from 'node:path';
import { createTempDir } from '../test/temp-repo.js';
import { waitFor } from '../test/wait-for.js';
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

  describe('with a signal', () => {
    const isRunning = (pid: number) => {
      try {
        process.kill(pid, 0);
        return true;
      } catch {
        return false;
      }
    };

    it('stops git, and what git started, when the signal aborts', async () => {
      const dir = await createTempDir();
      const controller = new AbortController();

      try {
        // Git runs the alias in a shell, which starts a process that would
        // outlive both of them, and says which one.
        const running = runGit(
          ['-c', 'alias.hang=!sleep 30 & echo $! >pid; wait', 'hang'],
          { cwd: dir, signal: controller.signal },
        );
        let pid = Number.NaN;
        await waitFor(() => {
          pid = Number(readFileSync(path.join(dir, 'pid'), 'utf8'));
          expect(isRunning(pid)).toBe(true);
        });

        controller.abort();

        await expect(running).rejects.toBeInstanceOf(GitError);
        await expect(running).rejects.toMatchObject({
          exitCode: undefined,
          message: 'git was stopped before it finished',
        });
        await waitFor(() => {
          expect(isRunning(pid)).toBe(false);
        });
      } finally {
        await rm(dir, { recursive: true });
      }
    });

    it('does not start git once the signal has aborted', async () => {
      await expect(
        runGit(['--version'], { signal: AbortSignal.abort() }),
      ).rejects.toThrow('git was stopped before it finished');
    });
  });
});
