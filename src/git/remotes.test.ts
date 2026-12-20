import { afterEach, describe, expect, it } from '@jest/globals';
import {
  cloneTempRepo,
  createTempRepo,
  type TempRepo,
} from '../test/temp-repo.js';
import { createRemoteOperations, parseRefspec, sourceOf } from './remotes.js';
import { openRepository } from './repository.js';
import { runGit } from './run-git.js';

describe('parseRefspec', () => {
  it('reads what is kept, and as what', () => {
    expect(parseRefspec('+refs/heads/*:refs/remotes/origin/*')).toEqual({
      source: 'refs/heads/*',
      destination: 'refs/remotes/origin/*',
    });
    expect(parseRefspec('refs/heads/main:refs/remotes/origin/main')).toEqual({
      source: 'refs/heads/main',
      destination: 'refs/remotes/origin/main',
    });
  });

  it('skips a refspec that keeps nothing under a name of its own', () => {
    expect(parseRefspec('refs/heads/main')).toBeUndefined();
    expect(parseRefspec('+refs/heads/main:')).toBeUndefined();
    expect(parseRefspec('^refs/heads/wip/*')).toBeUndefined();
    expect(parseRefspec('')).toBeUndefined();
  });
});

describe('sourceOf', () => {
  const branches = {
    source: 'refs/heads/*',
    destination: 'refs/remotes/origin/*',
  };

  it('finds where a remote branch comes from', () => {
    expect(sourceOf('refs/remotes/origin/main', branches)).toBe(
      'refs/heads/main',
    );
    expect(sourceOf('refs/remotes/origin/feat/deep/x', branches)).toBe(
      'refs/heads/feat/deep/x',
    );
  });

  it('knows a ref that the refspec does not account for', () => {
    expect(sourceOf('refs/remotes/fork/main', branches)).toBeUndefined();
    expect(sourceOf('refs/remotes/origin', branches)).toBeUndefined();
  });

  it('matches around the star, wherever it is', () => {
    const pulls = {
      source: 'refs/pull/*/head',
      destination: 'refs/remotes/origin/pr/*/tip',
    };

    expect(sourceOf('refs/remotes/origin/pr/12/tip', pulls)).toBe(
      'refs/pull/12/head',
    );
    expect(sourceOf('refs/remotes/origin/pr/12', pulls)).toBeUndefined();
    // Too short for what comes before and after the star to both fit.
    expect(
      sourceOf('refs/a/b', { source: 'x/*', destination: 'refs/a/*/a/b' }),
    ).toBeUndefined();
  });

  it('takes a refspec without a star literally', () => {
    const main = {
      source: 'refs/heads/main',
      destination: 'refs/remotes/origin/trunk',
    };

    expect(sourceOf('refs/remotes/origin/trunk', main)).toBe('refs/heads/main');
    expect(sourceOf('refs/remotes/origin/main', main)).toBeUndefined();
  });

  it('copies a name with a dollar sign as it is', () => {
    expect(sourceOf('refs/remotes/origin/a$&b', branches)).toBe(
      'refs/heads/a$&b',
    );
  });
});

describe('remote operations', () => {
  let origin: TempRepo;
  let clone: TempRepo;
  const others: TempRepo[] = [];

  afterEach(async () => {
    await Promise.all(
      [origin, clone, ...others.splice(0)].map((repo) => repo.remove()),
    );
  });

  /**
   * `origin` with the branches `main`, `topic` and `feat/deep`, and a clone
   * of it that knows all three.
   */
  async function createClone() {
    origin = await createTempRepo();
    await origin.write('file.txt', 'one\n');
    await origin.commitAll('first commit');
    await origin.git('branch', 'topic');
    await origin.git('branch', 'feat/deep');
    clone = await cloneTempRepo(origin);
  }

  const stale = async () =>
    (await openRepository(clone.dir)).getStaleBranches();
  const remoteBranches = async () =>
    (await clone.git('for-each-ref', '--format=%(refname)', 'refs/remotes'))
      .trim()
      .split('\n');

  /** Makes `origin` a remote whose ssh never gets to an answer. */
  async function makeOriginHang() {
    await clone.git('remote', 'set-url', 'origin', 'ssh://example.invalid/r');
    // Git runs this in a shell, with the host and the command after it.
    await clone.git('config', 'core.sshCommand', 'sleep 30 #');
  }

  it('fetches remote changes without moving the checked-out branch', async () => {
    await createClone();
    const before = await clone.git('rev-parse', 'HEAD');
    await origin.write('remote.txt', 'remote');
    await origin.commitAll('remote change');
    const repository = await openRepository(clone.dir);
    await repository.fetchRemotes(AbortSignal.timeout(10000));
    expect(await clone.git('rev-parse', 'HEAD')).toBe(before);
    expect(await clone.git('rev-parse', 'refs/remotes/origin/main')).toBe(
      await origin.git('rev-parse', 'HEAD'),
    );
  });

  it('pulls fast-forward changes and rejects divergent history', async () => {
    await createClone();
    await origin.write('remote.txt', 'remote');
    await origin.commitAll('remote change');
    const repository = await openRepository(clone.dir);
    await repository.pullCurrentBranch(AbortSignal.timeout(10000));
    expect(await clone.git('rev-parse', 'HEAD')).toBe(
      await origin.git('rev-parse', 'HEAD'),
    );

    await clone.write('local.txt', 'local');
    await clone.commitAll('local change');
    const before = await clone.git('rev-parse', 'HEAD');
    await origin.write('another.txt', 'remote');
    await origin.commitAll('another remote change');
    await expect(
      repository.pullCurrentBranch(AbortSignal.timeout(10000)),
    ).rejects.toThrow();
    expect(await clone.git('rev-parse', 'HEAD')).toBe(before);
  });

  it('pushes to a differently named upstream and rejects a non-fast-forward', async () => {
    await createClone();
    await clone.git(
      'switch',
      '--quiet',
      '-c',
      'local',
      '--track',
      'origin/topic',
    );
    await clone.write('change', 'first');
    await clone.commitAll('first push');
    const repository = await openRepository(clone.dir);
    const branch = (await repository.getBranches()).find((b) => b.current)!;
    const target = (await repository.getPushInfo()).upstreams.get(branch.ref)!;
    expect(target).toEqual({
      remote: 'origin',
      ref: 'refs/heads/topic',
      setUpstream: false,
    });
    const signal = AbortSignal.timeout(10000);
    await repository.pushBranch(branch, target, signal);
    expect((await origin.git('rev-parse', 'topic')).trim()).toBe(branch.oid);
    await clone.git('reset', '--hard', 'HEAD~1');
    const older = (await repository.getBranches()).find((b) => b.current)!;
    await expect(
      repository.pushBranch(older, target, signal),
    ).rejects.toThrow();
    expect((await origin.git('rev-parse', 'topic')).trim()).toBe(branch.oid);
  });

  it('finds nothing without a remote', async () => {
    origin = await createTempRepo();
    clone = origin;
    await origin.write('file.txt', 'one\n');
    await origin.commitAll('first commit');

    expect(await stale()).toEqual({ stale: [], failed: [] });
  });

  it('finds nothing while the remote still has every branch', async () => {
    await createClone();
    // Also when one of them has moved on since the last fetch.
    await origin.write('file.txt', 'two\n');
    await origin.commitAll('second commit');

    expect(await stale()).toEqual({ stale: [], failed: [] });
  });

  it('finds the remote branches that were deleted on the remote', async () => {
    await createClone();
    await origin.git('branch', '--quiet', '--delete', 'topic', 'feat/deep');

    expect(await stale()).toEqual({
      stale: ['refs/remotes/origin/feat/deep', 'refs/remotes/origin/topic'],
      failed: [],
    });
  });

  it('neither fetches nor deletes anything', async () => {
    await createClone();
    const before = await remoteBranches();
    await origin.git('branch', '--quiet', '--delete', 'topic');
    await origin.git('branch', 'newer');

    await stale();

    expect(await remoteBranches()).toEqual(before);
  });

  it('follows the refspecs of the remote', async () => {
    await createClone();
    await origin.git('update-ref', 'refs/pull/1/head', 'main');
    await origin.git('update-ref', 'refs/pull/2/head', 'main');
    await clone.git(
      'config',
      '--add',
      'remote.origin.fetch',
      '+refs/pull/*/head:refs/remotes/origin/pr/*',
    );
    await clone.git('fetch', '--quiet');
    await origin.git('update-ref', '-d', 'refs/pull/2/head');

    expect(await stale()).toEqual({
      stale: ['refs/remotes/origin/pr/2'],
      failed: [],
    });
  });

  it('leaves alone what no refspec accounts for', async () => {
    await createClone();
    // As after `git clone --single-branch`: the other two are not followed.
    await clone.git(
      'config',
      'remote.origin.fetch',
      '+refs/heads/main:refs/remotes/origin/main',
    );
    await origin.git('branch', '--quiet', '--delete', 'topic');

    expect(await stale()).toEqual({ stale: [], failed: [] });
  });

  it('asks each remote about its own branches', async () => {
    await createClone();
    const fork = await cloneTempRepo(origin);
    others.push(fork);
    await fork.git('branch', 'topic', 'origin/topic');
    await clone.git('remote', 'add', 'fork', fork.dir);
    await clone.git('fetch', '--quiet', 'fork');
    await origin.git('branch', '--quiet', '--delete', 'topic');
    await fork.git('branch', '--quiet', '--delete', 'topic');
    await origin.git('branch', '--quiet', '--delete', 'feat/deep');

    expect(await stale()).toEqual({
      stale: [
        'refs/remotes/fork/topic',
        'refs/remotes/origin/feat/deep',
        'refs/remotes/origin/topic',
      ],
      failed: [],
    });
  });

  it('says which remote could not be asked, and asks the others', async () => {
    await createClone();
    const fork = await cloneTempRepo(origin);
    others.push(fork);
    await fork.git('branch', 'topic', 'origin/topic');
    await clone.git('remote', 'add', 'fork', fork.dir);
    await clone.git('fetch', '--quiet', 'fork');
    await fork.git('branch', '--quiet', '--delete', 'topic');
    await clone.git('remote', 'set-url', 'origin', '/no/such/repository');

    expect(await stale()).toEqual({
      stale: ['refs/remotes/fork/topic'],
      failed: [
        {
          remote: 'origin',
          reason:
            "'/no/such/repository' does not appear to be a git repository",
        },
      ],
    });
  });

  it('gives up on a remote that does not answer in time', async () => {
    await createClone();
    await makeOriginHang();
    const remotes = createRemoteOperations(
      clone.git,
      (signal) =>
        (...args) =>
          runGit(args, { cwd: clone.dir, signal }),
      { timeoutMs: 200 },
    );
    const started = Date.now();

    expect(await remotes.getStaleBranches()).toEqual({
      stale: [],
      failed: [{ remote: 'origin', reason: 'no answer within 0.2 seconds' }],
    });
    expect(Date.now() - started).toBeLessThan(5000);
  });

  it('stops asking when told to', async () => {
    await createClone();
    await makeOriginHang();
    const controller = new AbortController();
    const repository = await openRepository(clone.dir);
    const started = Date.now();

    const asking = repository.getStaleBranches({ signal: controller.signal });
    setTimeout(() => {
      controller.abort();
    }, 100);

    expect(await asking).toEqual({
      stale: [],
      failed: [
        { remote: 'origin', reason: 'git was stopped before it finished' },
      ],
    });
    expect(Date.now() - started).toBeLessThan(5000);
  });
});
