import { afterEach, beforeEach, describe, expect, it } from '@jest/globals';
import { createTempRepo, type TempRepo } from '../test/temp-repo.js';
import { parseHistory } from './history.js';
import { openRepository } from './repository.js';

describe('parseHistory', () => {
  it('separates the graph from the commit on each row', () => {
    const output = [
      '*   \0aaaaaaa\0HEAD -> main, tag: v1.0\0Ann\x00100\0Merge it',
      '|\\  ',
      '| * \0bbbbbbb\0\0Bob\x0090\0a subject, with: punctuation',
      '|/  ',
      '',
    ].join('\n');

    expect(parseHistory(output)).toEqual([
      {
        graph: '*',
        commit: {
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

    const main = await repository.getHistory('refs/heads/main');
    const topic = await repository.getHistory('refs/heads/topic');

    expect(subjects(main)).toEqual(['first commit']);
    expect(subjects(topic)).toEqual(['change on topic', 'first commit']);
    expect(topic[0]).toMatchObject({
      graph: '*',
      commit: {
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

    const rows = await repository.getHistory('refs/heads/main');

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

    const rows = await repository.getHistory('refs/heads/topic', { limit: 1 });

    expect(subjects(rows)).toEqual(['change on topic']);
  });

  it('rejects a ref that does not exist', async () => {
    const repository = await openRepository(repo.dir);

    await expect(repository.getHistory('refs/heads/nope')).rejects.toThrow(
      'refs/heads/nope',
    );
  });
});
