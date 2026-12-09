import { afterEach, beforeEach, describe, expect, it } from '@jest/globals';
import {
  cloneTempRepo,
  createTempRepo,
  type TempRepo,
} from '../test/temp-repo.js';
import { parseHistory } from './history.js';
import { openRepository } from './repository.js';

describe('parseHistory', () => {
  it('separates the graph from the commit on each row', () => {
    const output = [
      '*   \0aaaaaaaaaa\0aaaaaaa\0HEAD -> main, tag: v1.0\0Ann\x00100\0Merge it',
      '|\\  ',
      '| * \0bbbbbbbbbb\0bbbbbbb\0\0Bob\x0090\0a subject, with: punctuation',
      '|/  ',
      '',
    ].join('\n');

    expect(parseHistory(output)).toEqual([
      {
        graph: '*',
        commit: {
          oid: 'aaaaaaaaaa',
          hash: 'aaaaaaa',
          refs: ['HEAD -> main', 'tag: v1.0'],
          author: 'Ann',
          committedAt: 100,
          subject: 'Merge it',
        },
      },
      { graph: '|\\', commit: undefined },
      {
        graph: '| *',
        commit: {
          oid: 'bbbbbbbbbb',
          hash: 'bbbbbbb',
          refs: [],
          author: 'Bob',
          committedAt: 90,
          subject: 'a subject, with: punctuation',
        },
      },
      { graph: '|/', commit: undefined },
    ]);
  });

  it('rejects output it does not understand', () => {
    expect(() => parseHistory('* \0abc\0only two\n')).toThrow(
      'Unexpected history record',
    );
  });
});

describe('getHistory', () => {
  let repo: TempRepo;

  beforeEach(async () => {
    repo = await createTempRepo();
    await repo.write('file.txt', 'one\n');
    await repo.commitAll('first commit');
    await repo.git('switch', '--quiet', '--create', 'topic');
    await repo.write('topic.txt', '');
    await repo.commitAll('change on topic');
    await repo.git('switch', '--quiet', 'main');
  });

  afterEach(async () => {
    await repo.remove();
  });

  const subjects = (rows: Awaited<ReturnType<typeof parseHistory>>) =>
    rows.flatMap((row) => (row.commit ? [row.commit.subject] : []));

  it('returns the commits of one branch, newest first', async () => {
    const repository = await openRepository(repo.dir);

    const main = await repository.getHistory({ ref: 'refs/heads/main' });
    const topic = await repository.getHistory({ ref: 'refs/heads/topic' });

    expect(subjects(main)).toEqual(['first commit']);
    expect(subjects(topic)).toEqual(['change on topic', 'first commit']);
    expect(topic[0]).toMatchObject({
      graph: '*',
      commit: {
        oid: (await repo.git('rev-parse', 'topic')).trim(),
        hash: expect.stringMatching(/^[0-9a-f]{7,}$/),
        refs: ['topic'],
        author: 'Test Author',
      },
    });
    expect(main[0]?.commit?.refs).toEqual(['HEAD -> main']);
  });

  it('draws the graph of a merge', async () => {
    await repo.write('main.txt', '');
    await repo.commitAll('change on main');
    await repo.git('merge', '--quiet', '--no-edit', 'topic');
    const repository = await openRepository(repo.dir);

    const rows = await repository.getHistory({ ref: 'refs/heads/main' });

    expect(rows.map((row) => row.graph)).toEqual([
      '*',
      '|\\',
      '| *',
      '* |',
      '|/',
      '*',
    ]);
    expect(subjects(rows)).toEqual([
      "Merge branch 'topic'",
      'change on topic',
      'change on main',
      'first commit',
    ]);
  });

  it('stops at the limit', async () => {
    const repository = await openRepository(repo.dir);

    const rows = await repository.getHistory({
      ref: 'refs/heads/topic',
      limit: 1,
    });

    expect(subjects(rows)).toEqual(['change on topic']);
  });

  it('rejects a ref that does not exist', async () => {
    const repository = await openRepository(repo.dir);

    await expect(
      repository.getHistory({ ref: 'refs/heads/nope' }),
    ).rejects.toThrow('refs/heads/nope');
  });

  describe('without a ref', () => {
    it('returns the commits of every branch, with the graph that joins them', async () => {
      await repo.write('main.txt', '');
      await repo.commitAll('change on main');
      const repository = await openRepository(repo.dir);

      const rows = await repository.getHistory();

      expect(
        rows.map((row) =>
          [row.graph, row.commit?.subject, row.commit?.refs.join(' + ')]
            .filter(Boolean)
            .join(' '),
        ),
      ).toEqual([
        '* change on main HEAD -> main',
        '| * change on topic topic',
        '|/',
        '* first commit',
      ]);
    });

    it('includes remote branches and tags that no local branch reaches', async () => {
      const clone = await cloneTempRepo(repo);
      try {
        await repo.write('remote.txt', '');
        await repo.commitAll('change on the remote');
        await clone.git('fetch', '--quiet');
        await clone.git('tag', 'v1', 'origin/topic');
        await clone.git(
          'branch',
          '--quiet',
          '--delete',
          '--remotes',
          'origin/topic',
        );
        const repository = await openRepository(clone.dir);

        expect(subjects(await repository.getHistory())).toEqual([
          'change on the remote',
          'change on topic',
          'first commit',
        ]);
      } finally {
        await clone.remove();
      }
    });

    it('includes a detached HEAD that no branch reaches', async () => {
      await repo.git('switch', '--quiet', '--detach');
      await repo.write('detached.txt', '');
      await repo.commitAll('work on a detached HEAD');
      const repository = await openRepository(repo.dir);

      const rows = await repository.getHistory();

      // Where it is listed among the unrelated tips is up to git.
      expect(
        rows.find((row) => row.commit?.subject === 'work on a detached HEAD')
          ?.commit?.refs,
      ).toEqual(['HEAD']);
      expect(subjects(rows)).toHaveLength(3);
    });

    it('leaves stashes out', async () => {
      await repo.write('file.txt', 'stashed\n');
      await repo.git('stash', 'push', '--quiet');
      const repository = await openRepository(repo.dir);

      expect(subjects(await repository.getHistory())).toEqual([
        'change on topic',
        'first commit',
      ]);
    });

    it('leaves an excluded branch out, with the commits only it has', async () => {
      await repo.write('main.txt', '');
      await repo.commitAll('change on main');
      const repository = await openRepository(repo.dir);

      const rows = await repository.getHistory({
        exclude: ['refs/heads/topic'],
      });

      expect(subjects(rows)).toEqual(['change on main', 'first commit']);
    });

    it('does not name an excluded branch on a commit that stays', async () => {
      // `shared` and `topic` point at the same commit.
      await repo.git('branch', 'shared', 'topic');
      const repository = await openRepository(repo.dir);

      const rows = await repository.getHistory({
        exclude: ['refs/heads/topic'],
      });

      expect(subjects(rows)).toEqual(['change on topic', 'first commit']);
      expect(rows[0]?.commit?.refs).toEqual(['shared']);
    });

    it('excludes remote branches and tags the same way', async () => {
      const clone = await cloneTempRepo(repo);
      try {
        await clone.git('tag', 'v1', 'origin/topic');
        const repository = await openRepository(clone.dir);

        const rows = await repository.getHistory({
          exclude: ['refs/remotes/origin/topic', 'refs/tags/v1'],
        });

        expect(subjects(rows)).toEqual(['first commit']);
        expect(rows[0]?.commit?.refs).toEqual([
          'HEAD -> main',
          'origin/main',
          'origin/HEAD',
        ]);
      } finally {
        await clone.remove();
      }
    });

    it('only excludes the branch that is named, not ones that start alike', async () => {
      await repo.git('branch', 'topic-2', 'topic');
      const repository = await openRepository(repo.dir);

      const rows = await repository.getHistory({
        exclude: ['refs/heads/topic'],
      });

      expect(rows[0]?.commit?.refs).toEqual(['topic-2']);
    });

    describe('of chosen branches', () => {
      it('draws those, with the tags and HEAD', async () => {
        await repo.write('main.txt', '');
        await repo.commitAll('change on main');
        await repo.git('switch', '--quiet', '--create', 'other', 'topic');
        await repo.write('other.txt', '');
        await repo.commitAll('change on other');
        await repo.git('tag', 'v1');
        await repo.git('switch', '--quiet', '--detach', 'main');
        await repo.git('branch', '--quiet', '--delete', '--force', 'other');
        const repository = await openRepository(repo.dir);

        const rows = await repository.getHistory({
          branches: ['refs/heads/main'],
        });

        expect(
          rows.map((row) =>
            [row.graph, row.commit?.subject, row.commit?.refs.join(' + ')]
              .filter(Boolean)
              .join(' '),
          ),
        ).toEqual([
          '* change on main HEAD + main',
          // Not as `topic`, which was not asked for, but under the tag.
          '| * change on other tag: v1',
          '| * change on topic',
          '|/',
          '* first commit',
        ]);
      });

      it('leaves the other branches out, with the commits only they have', async () => {
        const clone = await cloneTempRepo(repo);
        try {
          const repository = await openRepository(clone.dir);

          const rows = await repository.getHistory({
            branches: ['refs/heads/main', 'refs/remotes/origin/main'],
          });

          expect(subjects(rows)).toEqual(['first commit']);
          expect(rows[0]?.commit?.refs).toEqual([
            'HEAD -> main',
            'origin/main',
          ]);
        } finally {
          await clone.remove();
        }
      });

      it('only names the branch that was asked for, not ones that start alike', async () => {
        await repo.git('branch', 'topic-2', 'topic');
        const repository = await openRepository(repo.dir);

        const rows = await repository.getHistory({
          branches: ['refs/heads/topic'],
        });

        expect(rows[0]?.commit?.refs).toEqual(['topic']);
      });

      it('passes over a branch that is not there any more', async () => {
        const repository = await openRepository(repo.dir);

        const rows = await repository.getHistory({
          branches: ['refs/heads/deleted', 'refs/heads/topic'],
        });

        expect(subjects(rows)).toEqual(['change on topic', 'first commit']);
      });

      it('draws what HEAD is on when no branch is asked for', async () => {
        const repository = await openRepository(repo.dir);

        const rows = await repository.getHistory({ branches: [] });

        expect(subjects(rows)).toEqual(['first commit']);
        expect(rows[0]?.commit?.refs).toEqual(['HEAD']);
      });

      it('is empty before the first commit', async () => {
        const empty = await createTempRepo();
        try {
          const repository = await openRepository(empty.dir);

          await expect(
            repository.getHistory({ branches: [] }),
          ).resolves.toEqual([]);
        } finally {
          await empty.remove();
        }
      });
    });

    it('is empty before the first commit', async () => {
      const empty = await createTempRepo();
      try {
        const repository = await openRepository(empty.dir);

        await expect(repository.getHistory()).resolves.toEqual([]);
      } finally {
        await empty.remove();
      }
    });

    it('stops at the limit', async () => {
      const repository = await openRepository(repo.dir);

      const rows = await repository.getHistory({ limit: 1 });

      expect(subjects(rows)).toHaveLength(1);
    });
  });
});
