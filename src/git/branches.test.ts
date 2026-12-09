import { afterEach, beforeEach, describe, expect, it } from '@jest/globals';
import {
  cloneTempRepo,
  createTempRepo,
  type TempRepo,
} from '../test/temp-repo.js';
import { parseBranches } from './branches.js';
import { openRepository } from './repository.js';

describe('parseBranches', () => {
  const record = (...fields: string[]) => `${fields.join('\0')}\n`;

  it('reads how far a branch has diverged from its upstream', () => {
    const output =
      record(
        '*',
        'refs/heads/a',
        'a',
        '1',
        '',
        'origin/a',
        'ahead 2',
        '1',
        's',
      ) +
      record(
        ' ',
        'refs/heads/b',
        'b',
        '1',
        '',
        'origin/b',
        'behind 3',
        '1',
        's',
      ) +
      record(
        ' ',
        'refs/heads/c',
        'c',
        '1',
        '',
        'origin/c',
        'ahead 4, behind 5',
        '1',
        's',
      ) +
      record(' ', 'refs/heads/d', 'd', '1', '', 'origin/d', 'gone', '1', 's') +
      record(' ', 'refs/heads/e', 'e', '1', '', 'origin/e', '', '1', 's') +
      record(' ', 'refs/heads/f', 'f', '1', '', '', '', '1', 's');

    expect(
      parseBranches(output).map((branch) => [
        branch.name,
        branch.current,
        branch.upstream,
        branch.ahead,
        branch.behind,
        branch.upstreamGone,
      ]),
    ).toEqual([
      ['a', true, 'origin/a', 2, 0, false],
      ['b', false, 'origin/b', 0, 3, false],
      ['c', false, 'origin/c', 4, 5, false],
      ['d', false, 'origin/d', 0, 0, true],
      ['e', false, 'origin/e', 0, 0, false],
      ['f', false, undefined, 0, 0, false],
    ]);
  });

  it('rejects output it does not understand', () => {
    expect(() => parseBranches('refs/heads/main\n')).toThrow(
      'Unexpected branch record: "refs/heads/main"',
    );
  });
});

describe('branch operations', () => {
  let repo: TempRepo;
  const others: TempRepo[] = [];

  beforeEach(async () => {
    repo = await createTempRepo();
  });

  afterEach(async () => {
    await Promise.all([repo, ...others.splice(0)].map((r) => r.remove()));
  });

  /** Names of the local branches, the current one marked with `*`. */
  async function localBranches() {
    const repository = await openRepository(repo.dir);
    return (await repository.getBranches())
      .filter((branch) => branch.kind === 'local')
      .map((branch) => (branch.current ? `* ${branch.name}` : branch.name));
  }

  describe('getBranches', () => {
    it('is empty before the first commit', async () => {
      const repository = await openRepository(repo.dir);

      await expect(repository.getBranches()).resolves.toEqual([]);
    });

    it('lists local branches with the commit they point at', async () => {
      await repo.write('file.txt', 'one\n');
      await repo.commitAll('first commit');
      await repo.git('switch', '--quiet', '--create', 'feature/login');
      await repo.write('file.txt', 'two\n');
      await repo.commitAll('add login: step 1');
      const repository = await openRepository(repo.dir);

      const branches = await repository.getBranches();

      expect(branches).toMatchObject([
        {
          ref: 'refs/heads/feature/login',
          name: 'feature/login',
          kind: 'local',
          current: true,
          upstream: undefined,
          subject: 'add login: step 1',
        },
        {
          ref: 'refs/heads/main',
          name: 'main',
          kind: 'local',
          current: false,
          subject: 'first commit',
        },
      ]);
      expect(branches[0]?.oid).toBe(
        (await repo.git('rev-parse', 'feature/login')).trim(),
      );
      expect(branches[0]?.committedAt).toBeGreaterThan(1_600_000_000);
    });

    it('marks no branch as current on a detached HEAD', async () => {
      await repo.write('file.txt', '');
      await repo.commitAll('first commit');
      await repo.git('switch', '--quiet', '--detach');

      expect(await localBranches()).toEqual(['main']);
    });

    it('lists remote branches and how local ones relate to them', async () => {
      await repo.write('file.txt', 'one\n');
      await repo.commitAll('first commit');
      const clone = await cloneTempRepo(repo);
      others.push(clone);
      // One commit on each side, so the clone is both ahead and behind.
      await repo.write('file.txt', 'theirs\n');
      await repo.commitAll('change on the remote');
      await clone.write('other.txt', '');
      await clone.commitAll('local change');
      await clone.git('fetch', '--quiet');
      const repository = await openRepository(clone.dir);

      expect(await repository.getBranches()).toMatchObject([
        {
          name: 'main',
          kind: 'local',
          current: true,
          upstream: 'origin/main',
          upstreamGone: false,
          ahead: 1,
          behind: 1,
        },
        {
          ref: 'refs/remotes/origin/main',
          name: 'origin/main',
          kind: 'remote',
          current: false,
          subject: 'change on the remote',
        },
      ]);
    });

    it('notices an upstream that no longer exists', async () => {
      await repo.write('file.txt', '');
      await repo.commitAll('first commit');
      await repo.git('branch', 'topic');
      const clone = await cloneTempRepo(repo);
      others.push(clone);
      await clone.git('switch', '--quiet', 'topic');
      await repo.git('branch', '--quiet', '--delete', 'topic');
      await clone.git('fetch', '--quiet', '--prune');
      const repository = await openRepository(clone.dir);

      expect(await repository.getBranches()).toMatchObject([
        { name: 'main', upstreamGone: false },
        { name: 'topic', upstream: 'origin/topic', upstreamGone: true },
        { name: 'origin/main' },
      ]);
    });
  });
});
