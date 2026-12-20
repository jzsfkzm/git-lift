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
        'refs/remotes/origin/a',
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
        'refs/remotes/origin/b',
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
        'refs/remotes/origin/c',
        'ahead 4, behind 5',
        '1',
        's',
      ) +
      record(
        ' ',
        'refs/heads/d',
        'd',
        '1',
        '',
        'refs/remotes/origin/d',
        'gone',
        '1',
        's',
      ) +
      record(
        ' ',
        'refs/heads/e',
        'e',
        '1',
        '',
        'refs/remotes/origin/e',
        '',
        '1',
        's',
      ) +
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
      ['a', true, 'refs/remotes/origin/a', 2, 0, false],
      ['b', false, 'refs/remotes/origin/b', 0, 3, false],
      ['c', false, 'refs/remotes/origin/c', 4, 5, false],
      ['d', false, 'refs/remotes/origin/d', 0, 0, true],
      ['e', false, 'refs/remotes/origin/e', 0, 0, false],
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
          upstream: 'refs/remotes/origin/main',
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

    it('knows the default branch of a remote, whatever it is called', async () => {
      await repo.write('file.txt', '');
      await repo.commitAll('first commit');
      await repo.git('branch', 'earlier');
      await repo.git('branch', '--move', 'main', 'trunk');
      const clone = await cloneTempRepo(repo);
      others.push(clone);
      const repository = await openRepository(clone.dir);

      expect(
        (await repository.getBranches()).map((branch) => [
          branch.name,
          branch.remoteDefault,
        ]),
      ).toEqual([
        // A local branch is nobody's default, also when it tracks one.
        ['trunk', false],
        ['origin/earlier', false],
        ['origin/trunk', true],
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
        {
          name: 'topic',
          upstream: 'refs/remotes/origin/topic',
          upstreamGone: true,
        },
        { name: 'origin/main' },
      ]);
    });
  });

  describe('getDistances', () => {
    it('counts the commits each branch has and lacks against the base', async () => {
      await repo.write('file.txt', 'one\n');
      await repo.commitAll('first commit');
      await repo.git('branch', 'level');
      await repo.git('switch', '--quiet', '--create', 'topic');
      for (const name of ['one', 'two']) {
        await repo.write(`${name}.txt`, '');
        await repo.commitAll(`topic ${name}`);
      }
      await repo.git('switch', '--quiet', 'main');
      await repo.write('main.txt', '');
      await repo.commitAll('work on main');
      const repository = await openRepository(repo.dir);

      const distances = await repository.getDistances('refs/heads/main');

      expect(Object.fromEntries(distances)).toEqual({
        'refs/heads/main': { ahead: 0, behind: 0 },
        'refs/heads/level': { ahead: 0, behind: 1 },
        'refs/heads/topic': { ahead: 2, behind: 1 },
      });
    });

    it('counts remote branches too', async () => {
      await repo.write('file.txt', 'one\n');
      await repo.commitAll('first commit');
      const clone = await cloneTempRepo(repo);
      others.push(clone);
      await repo.write('file.txt', 'theirs\n');
      await repo.commitAll('change on the remote');
      await clone.git('fetch', '--quiet');
      const repository = await openRepository(clone.dir);

      const distances = await repository.getDistances('refs/heads/main');

      expect(distances.get('refs/remotes/origin/main')).toEqual({
        ahead: 1,
        behind: 0,
      });
    });

    it('rejects a base that is not there', async () => {
      await repo.write('file.txt', 'one\n');
      await repo.commitAll('first commit');
      const repository = await openRepository(repo.dir);

      await expect(
        repository.getDistances('refs/heads/nope'),
      ).rejects.toThrow();
    });
  });

  describe('checkout', () => {
    it('detaches HEAD at a commit without moving the branch', async () => {
      await repo.write('file.txt', 'one\n');
      await repo.commitAll('first commit');
      const first = (await repo.git('rev-parse', 'HEAD')).trim();
      await repo.write('file.txt', 'two\n');
      await repo.commitAll('second commit');
      const tip = await repo.git('rev-parse', 'HEAD');
      const repository = await openRepository(repo.dir);

      await repository.checkoutCommit(first);

      expect((await repo.git('rev-parse', 'HEAD')).trim()).toBe(first);
      expect(await repo.git('branch', '--show-current')).toBe('');
      expect(await repo.git('rev-parse', 'main')).toBe(tip);
    });

    it('switches to a local branch', async () => {
      await repo.write('file.txt', '');
      await repo.commitAll('first commit');
      await repo.git('branch', 'topic');
      const repository = await openRepository(repo.dir);

      await repository.checkout({ name: 'topic', kind: 'local' });

      expect(await localBranches()).toEqual(['main', '* topic']);
    });

    it('creates a tracking branch for a remote branch', async () => {
      await repo.write('file.txt', '');
      await repo.commitAll('first commit');
      await repo.git('branch', 'topic');
      const clone = await cloneTempRepo(repo);
      others.push(clone);
      const repository = await openRepository(clone.dir);

      await repository.checkout({ name: 'origin/topic', kind: 'remote' });

      expect(await repository.getBranches()).toMatchObject([
        { name: 'main', current: false },
        { name: 'topic', current: true, upstream: 'refs/remotes/origin/topic' },
        { name: 'origin/main' },
        { name: 'origin/topic' },
      ]);
    });

    it('rejects when local changes would be overwritten', async () => {
      await repo.write('file.txt', 'one\n');
      await repo.commitAll('first commit');
      await repo.git('switch', '--quiet', '--create', 'topic');
      await repo.write('file.txt', 'two\n');
      await repo.commitAll('change on topic');
      await repo.write('file.txt', 'uncommitted\n');
      const repository = await openRepository(repo.dir);

      await expect(
        repository.checkout({ name: 'main', kind: 'local' }),
      ).rejects.toThrow('would be overwritten by checkout');
      expect(await localBranches()).toEqual(['main', '* topic']);
    });
  });

  describe('createBranch', () => {
    it('creates a branch at the start point and switches to it', async () => {
      await repo.write('file.txt', 'one\n');
      await repo.commitAll('first commit');
      await repo.git('branch', 'base');
      await repo.write('file.txt', 'two\n');
      await repo.commitAll('second commit');
      const repository = await openRepository(repo.dir);

      await repository.createBranch('feature/new', 'base');

      expect(await localBranches()).toEqual(['base', '* feature/new', 'main']);
      expect(await repo.git('log', '--format=%s', 'feature/new')).toBe(
        'first commit\n',
      );
    });

    it.each(['has space', '-x', '--force', 'main'])(
      'rejects the name %j',
      async (name) => {
        await repo.write('file.txt', '');
        await repo.commitAll('first commit');
        const repository = await openRepository(repo.dir);

        await expect(repository.createBranch(name, 'main')).rejects.toThrow();
        expect(await localBranches()).toEqual(['* main']);
      },
    );
  });

  describe('renameBranch', () => {
    it('renames a branch, also the current one', async () => {
      await repo.write('file.txt', '');
      await repo.commitAll('first commit');
      await repo.git('branch', 'topic');
      const repository = await openRepository(repo.dir);

      await repository.renameBranch('topic', 'feature/topic');
      await repository.renameBranch('main', 'trunk');

      expect(await localBranches()).toEqual(['feature/topic', '* trunk']);
    });

    it('rejects a name that reads like an option', async () => {
      await repo.write('file.txt', '');
      await repo.commitAll('first commit');
      const repository = await openRepository(repo.dir);

      await expect(
        repository.renameBranch('main', '--force'),
      ).rejects.toThrow();
      expect(await localBranches()).toEqual(['* main']);
    });
  });

  describe('deleteBranch', () => {
    beforeEach(async () => {
      await repo.write('file.txt', 'one\n');
      await repo.commitAll('first commit');
      await repo.git('branch', 'merged');
      await repo.git('switch', '--quiet', '--create', 'unmerged');
      await repo.write('file.txt', 'two\n');
      await repo.commitAll('work in progress');
      await repo.git('switch', '--quiet', 'main');
    });

    it('deletes a branch whose commits are merged', async () => {
      const repository = await openRepository(repo.dir);

      await repository.deleteBranch('merged');

      expect(await localBranches()).toEqual(['* main', 'unmerged']);
    });

    it('refuses to lose commits unless forced', async () => {
      const repository = await openRepository(repo.dir);

      await expect(repository.deleteBranch('unmerged')).rejects.toThrow(
        'not fully merged',
      );
      expect(await localBranches()).toEqual(['* main', 'merged', 'unmerged']);

      await repository.deleteBranch('unmerged', { force: true });
      expect(await localBranches()).toEqual(['* main', 'merged']);
    });

    it('refuses to delete the current branch', async () => {
      const repository = await openRepository(repo.dir);

      await expect(repository.deleteBranch('main')).rejects.toThrow();
      expect(await localBranches()).toContain('* main');
    });
  });

  describe('merge', () => {
    beforeEach(async () => {
      await repo.write('file.txt', 'one\n');
      await repo.commitAll('first commit');
      await repo.git('switch', '--quiet', '--create', 'topic');
      await repo.write('file.txt', 'topic\n');
      await repo.commitAll('change on topic');
      await repo.git('switch', '--quiet', 'main');
    });

    it('brings the commits of a branch into the current one', async () => {
      const repository = await openRepository(repo.dir);

      await repository.merge('topic');

      expect(await repo.git('log', '--format=%s', 'main')).toBe(
        'change on topic\nfirst commit\n',
      );
    });

    it('creates a merge commit without asking for a message', async () => {
      await repo.write('other.txt', '');
      await repo.commitAll('change on main');
      const repository = await openRepository(repo.dir);

      await repository.merge('topic');

      expect(await repo.git('log', '--format=%s', '--max-count=1')).toBe(
        "Merge branch 'topic'\n",
      );
    });

    it('rejects when the branches conflict, leaving the conflict to resolve', async () => {
      await repo.write('file.txt', 'main\n');
      await repo.commitAll('change on main');
      const repository = await openRepository(repo.dir);

      await expect(repository.merge('topic')).rejects.toThrow(
        'Merge conflict in file.txt',
      );
      expect((await repository.getStatus()).files).toMatchObject([
        { path: 'file.txt', conflicted: true },
      ]);
    });
  });
});
