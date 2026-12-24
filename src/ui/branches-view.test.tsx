import { afterEach, describe, expect, it, jest } from '@jest/globals';
import { cleanup } from 'ink-testing-library';
import { execFileSync } from 'node:child_process';
import { openRepository } from '../git/repository.js';
import { renderApp } from '../test/render-app.js';
import { keys } from '../test/render-ui.js';
import {
  cloneTempRepo,
  createTempRepo,
  type TempRepo,
} from '../test/temp-repo.js';
import { waitFor } from '../test/wait-for.js';

describe('BranchesView', () => {
  let repo: TempRepo;
  const others: TempRepo[] = [];

  afterEach(async () => {
    cleanup();
    await Promise.all([repo, ...others.splice(0)].map((r) => r.remove()));
  });

  /**
   * `main` with one commit, and `topic` with one more on top of it. `main` is
   * checked out. The list has `topic` above `main`, as the graph does.
   * Remote branches come after the local ones.
   */
  async function createBranches() {
    repo = await createTempRepo();
    await repo.write('file.txt', 'one\n');
    await repo.commitAll('first commit');
    await repo.git('switch', '--quiet', '--create', 'topic');
    await repo.write('topic.txt', 'topic\n');
    await repo.commitAll('work on topic');
    await repo.git('switch', '--quiet', 'main');
  }

  /** Opens the view and waits until the branches are listed. */
  async function open(target: TempRepo = repo) {
    const ui = await renderApp(target, 'branches', { columns: 180 });
    await waitFor(() => {
      expect(ui.screen()).not.toContain('Loading…');
      expect(ui.screen()).toMatch(/Branches \(\d+\)/);
    });
    return ui;
  }

  /**
   * Adds empty commits named `commit <first>` to `commit <last>` to `main`,
   * all in one git process. `commit 1` starts the history.
   */
  function addCommits(first: number, last: number) {
    const stream = Array.from({ length: last - first + 1 }, (_, index) => {
      const message = `commit ${first + index}`;
      return [
        'commit refs/heads/main',
        `committer Test Author <author@example.com> ${1_700_000_000 + index} +0000`,
        `data ${message.length}`,
        message,
        ...(index === 0 && first > 1 ? ['from refs/heads/main^0'] : []),
        '',
      ].join('\n');
    }).join('\n');
    execFileSync('git', ['fast-import', '--quiet'], {
      cwd: repo.dir,
      input: stream,
    });
  }

  /** The rows of the graph, with every commit hash replaced by `#`. */
  const graph = (ui: Awaited<ReturnType<typeof open>>) =>
    ui.pane('Graph').map((row) => row.replace(/[0-9a-f]{7}/, '#'));

  /** The rows of the list, without the distance at their right end. */
  const names = (ui: Awaited<ReturnType<typeof open>>) =>
    ui
      .pane('Branches')
      .map((row) => row.replace(/ {2,}(↑\d+( ↓\d+)?|↓\d+|=)$/, ''));

  const currentBranch = async (target: TempRepo = repo) =>
    (await target.git('branch', '--show-current')).trim();
  const localBranches = async () =>
    (await repo.git('branch', '--format=%(refname:short)')).trim().split('\n');
  const subjects = (ref: string) => repo.git('log', '--format=%s', ref);

  it('edits a selected commit message and can cancel the editor', async () => {
    await createBranches();
    const original = (await repo.git('rev-parse', 'main')).trim();
    const ui = await open();
    await ui.press(keys.up, keys.right, keys.down);
    await waitFor(() => expect(ui.screen()).toContain('e edit message'));
    await ui.press('e');
    await waitFor(() => expect(ui.screen()).toContain('Edit message'));
    expect(ui.screen()).toContain('first commit');
    await new Promise((resolve) => setTimeout(resolve, 100));
    await ui.press(keys.escape);
    await waitFor(() => expect(ui.screen()).not.toContain('Edit message'));
    expect((await repo.git('rev-parse', 'main')).trim()).toBe(original);
    await waitFor(() => expect(ui.screen()).toContain('e edit message'));
    await ui.press('e');
    await waitFor(() => expect(ui.screen()).toContain('Edit message'));
    await new Promise((resolve) => setTimeout(resolve, 100));
    await ui.press(keys.ctrlU);
    await ui.type('changed message');
    await ui.press(keys.enter);
    await waitFor(() => expect(ui.screen()).toContain('Updated message'));
    expect((await repo.git('log', '-1', '--format=%s', 'main')).trim()).toBe(
      'changed message',
    );
    expect((await repo.git('rev-parse', 'topic^')).trim()).toBe(
      (await repo.git('rev-parse', 'main')).trim(),
    );
    await waitFor(() =>
      expect(ui.pane('Graph').join('\n')).toContain('changed message'),
    );
    await waitFor(() => expect(ui.screen()).toContain('e edit message'));
    await ui.press('e');
    await waitFor(() => expect(ui.screen()).toContain('Edit message'));
    expect(ui.screen()).toContain('changed message');
  });

  it('hides the edit shortcut during a merge conflict and ignores e', async () => {
    repo = await createTempRepo();
    await repo.write('file.txt', 'base\n');
    await repo.commitAll('base');
    await repo.git('switch', '--quiet', '--create', 'topic');
    await repo.write('file.txt', 'topic\n');
    await repo.commitAll('topic');
    await repo.git('switch', '--quiet', 'main');
    await repo.write('file.txt', 'main\n');
    await repo.commitAll('main');
    await expect(repo.git('merge', 'topic')).rejects.toThrow();
    const head = (await repo.git('rev-parse', 'HEAD')).trim();
    const ui = await open();
    await waitFor(() => expect(ui.screen()).toContain('Uncommitted changes'));
    await ui.press(keys.right, keys.down);
    await waitFor(() => expect(ui.pane('Graph').join('\n')).toContain('main'));
    expect(ui.screen()).not.toContain('e edit message');
    await ui.press('e');
    expect(ui.screen()).not.toContain('Edit message');
    expect((await repo.git('rev-parse', 'HEAD')).trim()).toBe(head);
  });

  it('hides editing while a conflict-free merge is awaiting completion', async () => {
    await createBranches();
    await repo.write('main.txt', 'main\n');
    await repo.commitAll('main work');
    await repo.git('merge', '--no-ff', '--no-commit', 'topic');
    const ui = await open();
    await waitFor(() => expect(ui.screen()).toContain('Uncommitted changes'));
    await expect(ui.repository.canRewordCommits()).rejects.toThrow(
      'MERGE_HEAD',
    );
    await ui.press(keys.right, keys.down);
    await new Promise((resolve) => setTimeout(resolve, 150));
    expect(ui.screen()).not.toContain('e edit message');
    await ui.press('e');
    expect(ui.screen()).not.toContain('Edit message');
  });

  it('keeps message editing available with ordinary local changes', async () => {
    await createBranches();
    await repo.write('file.txt', 'unstaged\n');
    const ui = await open();
    await waitFor(() => expect(ui.screen()).toContain('Uncommitted changes'));
    await ui.press(keys.right);
    expect(ui.screen()).not.toContain('e edit message');
    await ui.press('e');
    expect(ui.screen()).not.toContain('Edit message');
    await ui.press(keys.down);
    await waitFor(() => expect(ui.screen()).toContain('e edit message'));
    await ui.press('e');
    await waitFor(() => expect(ui.screen()).toContain('Edit message'));
  });

  it('moves the selected graph commit down and keeps it selected', async () => {
    await createBranches();
    await repo.git('switch', '--quiet', 'topic');
    await repo.write('second.txt', 'second\n');
    await repo.commitAll('second work');
    const ui = await open();
    await ui.press(keys.right);
    await waitFor(() => expect(ui.screen()).toContain('u/d move'));
    await ui.press('d');
    await waitFor(() => expect(ui.screen()).toContain('Moved'));
    expect(
      (await repo.git('log', '-3', '--format=%s')).trim().split('\n'),
    ).toEqual(['work on topic', 'second work', 'first commit']);
    await waitFor(() => expect(ui.screen()).toContain('e edit message'));
    await ui.press('e');
    await waitFor(() => expect(ui.screen()).toContain('Edit message'));
    expect(ui.screen()).toContain('second work');
  });

  it('shows both messages when squashing and cancels without changing refs', async () => {
    await createBranches();
    await repo.git('switch', '--quiet', 'topic');
    await repo.write('second.txt', 'second\n');
    await repo.commitAll('second work');
    const original = (await repo.git('rev-parse', 'HEAD')).trim();
    const ui = await open();
    await ui.press(keys.right);
    await waitFor(() => expect(ui.screen()).toContain('s squash'));
    await ui.press('s');
    await waitFor(() => expect(ui.screen()).toContain('Squash'));
    expect(ui.screen()).toContain('work on topic');
    expect(ui.screen()).toContain('second work');
    await new Promise((resolve) => setTimeout(resolve, 100));
    await ui.press(keys.escape);
    await waitFor(() => expect(ui.screen()).not.toContain('Squash'));
    expect((await repo.git('rev-parse', 'HEAD')).trim()).toBe(original);
    await waitFor(() => expect(ui.screen()).toContain('s squash'));
    await ui.press('s');
    await waitFor(() => expect(ui.screen()).toContain('Squash'));
    await new Promise((resolve) => setTimeout(resolve, 100));
    await ui.press(keys.ctrlU);
    await ui.type('combined');
    await ui.press(keys.enter);
    await waitFor(() => expect(ui.screen()).toContain('Squashed'));
    expect(
      (await repo.git('log', '-2', '--format=%s')).trim().split('\n'),
    ).toEqual(['combined', 'first commit']);
  });

  it.each(['move', 'squash'] as const)(
    'keeps the selected commit visible while %s reloads the graph',
    async (operation) => {
      await createBranches();
      await repo.git('switch', '--quiet', 'topic');
      await repo.write('second.txt', 'second\n');
      await repo.commitAll('second work');
      const selected = (await repo.git('rev-parse', 'HEAD')).trim();
      await repo.write('third.txt', 'third\n');
      await repo.commitAll('third work');
      const tip = (await repo.git('rev-parse', 'HEAD')).trim();
      const actual = await openRepository(repo.dir);
      let holdHistory = false;
      let waiting = false;
      let release!: () => void;
      const resume = new Promise<void>((resolve) => {
        release = resolve;
      });
      const diffRequests: string[] = [];
      const ui = await renderApp(repo, 'branches', {
        columns: 180,
        overrides: {
          getHistory: async (options) => {
            if (holdHistory) {
              waiting = true;
              await resume;
            }
            return actual.getHistory(options);
          },
          getCommitDiff: async (oid) => {
            diffRequests.push(oid);
            return actual.getCommitDiff(oid);
          },
          moveCommit: async (oid, direction) => {
            const result = await actual.moveCommit(oid, direction);
            holdHistory = true;
            return result;
          },
          squashCommit: async (oid, message) => {
            const result = await actual.squashCommit(oid, message);
            holdHistory = true;
            return result;
          },
        },
      });
      try {
        await waitFor(() => expect(ui.screen()).not.toContain('Loading…'));
        await ui.press(keys.right, keys.down);
        await waitFor(() =>
          expect(ui.pane('Diff').join('\n')).toContain('+second'),
        );
        await waitFor(() => expect(ui.screen()).toContain('u/d move'));
        if (operation === 'squash') {
          await ui.press('s');
          await waitFor(() => expect(ui.screen()).toContain('Squash'));
          await new Promise((resolve) => setTimeout(resolve, 100));
          diffRequests.length = 0;
          await ui.press(keys.enter);
        } else {
          diffRequests.length = 0;
          await ui.press('d');
        }
        await waitFor(() => expect(waiting).toBe(true), 5000);
        await new Promise((resolve) => setTimeout(resolve, 150));
        expect(ui.pane('Diff').join('\n')).toContain('+second');
        expect(diffRequests).not.toContain(tip);
        expect(diffRequests.every((oid) => oid === selected)).toBe(true);
        holdHistory = false;
        release();
        await waitFor(() =>
          expect(ui.screen()).toContain(
            operation === 'move' ? 'Moved' : 'Squashed',
          ),
        );
        await waitFor(() => expect(ui.screen()).toContain('e edit message'));
        await ui.press('e');
        await waitFor(() => expect(ui.screen()).toContain('Edit message'));
        expect(ui.screen()).toContain(
          operation === 'move' ? 'second work' : 'work on topic',
        );
      } finally {
        holdHistory = false;
        release();
      }
    },
  );

  it('moves between panes and shows the selected commit diff', async () => {
    await createBranches();
    const ui = await open();
    await waitFor(() => expect(ui.pane('Diff').join('\n')).toContain('+one'));

    await ui.press(keys.up);
    await waitFor(() => expect(ui.pane('Diff').join('\n')).toContain('+topic'));
    await ui.press(keys.right, keys.down);
    await waitFor(() => expect(ui.pane('Diff').join('\n')).toContain('+one'));
    await ui.press(keys.right, keys.left, keys.up);
    await waitFor(() => expect(ui.pane('Diff').join('\n')).toContain('+topic'));
    await ui.press(keys.left, keys.down);
    await waitFor(() => expect(ui.pane('Diff').join('\n')).toContain('+one'));
  });

  it('shows pending changes above commits and removes the row on refresh', async () => {
    await createBranches();
    await repo.write('new.txt', 'pending\n');
    const ui = await open();
    await waitFor(() => {
      expect(ui.pane('Graph')[0]).toContain('Uncommitted changes (1)');
      expect(ui.pane('Diff')).toContain('+pending');
    });
    await ui.press(keys.right, keys.down);
    await waitFor(() => expect(ui.pane('Diff')).toContain('+topic'));
    await ui.press(keys.up);
    await waitFor(() => expect(ui.pane('Diff')).toContain('+pending'));
    await repo.commitAll('save changes');
    await ui.press('r');
    await waitFor(() => {
      expect(ui.screen()).not.toContain('Uncommitted changes');
      expect(ui.pane('Diff')).toContain('+pending');
    });
  });

  it('immediately prepares commits without saving a thread from the worktree graph row', async () => {
    await createBranches();
    await repo.write('new.txt', 'pending\n');
    const env = jest.replaceProperty(process, 'env', {
      ...process.env,
      GIT_LIFT_MODEL: JSON.stringify([
        process.execPath,
        '-e',
        "console.log('reply')",
      ]),
    });
    try {
      const ui = await open();
      await waitFor(() => expect(ui.pane('Diff')).toContain('+pending'));
      await ui.press(keys.right);
      await waitFor(() => expect(ui.screen()).toContain('c prepare commits'));
      await ui.press('c');
      await waitFor(() => expect(ui.screen()).toContain('reply'));
      await waitFor(() => expect(ui.screen()).toContain('ctrl+t threads'));
      await ui.press('\x14');
      await waitFor(() =>
        expect(ui.screen()).toContain('Conversation threads'),
      );
      expect(ui.screen()).not.toContain('Prepare commits for all uncommitted');
      expect(await repo.git('status', '--short')).toContain('?? new.txt');
    } finally {
      env.restore();
    }
  });

  describe('distance', () => {
    /** The rows of the list as they are, the distance at their end. */
    const rows = (ui: Awaited<ReturnType<typeof open>>) => ui.pane('Branches');

    it('shows how far each branch is from the default branch', async () => {
      await createBranches();
      await repo.write('main.txt', '');
      await repo.commitAll('work on main');
      await repo.git('branch', 'level', 'main');
      const ui = await open();

      await waitFor(() => {
        // `main` is what the others are measured against.
        expect(rows(ui).find((row) => row.includes('topic'))).toMatch(
          /^ {4}topic {2,}↑1 ↓1$/,
        );
        expect(rows(ui).find((row) => row.includes('level'))).toMatch(
          /^ {4}level {2,}=$/,
        );
      });
      expect(rows(ui).find((row) => row.includes('main'))).toMatch(
        /^❯ \* main$/,
      );
    });

    it('says it in words for the branch that the cursor is on', async () => {
      await createBranches();
      await repo.write('main.txt', '');
      await repo.commitAll('work on main');
      const ui = await open();
      await waitFor(() => {
        expect(rows(ui).join('\n')).toContain('↑1 ↓1');
      });

      // Wherever `topic` is, one step from `main`.
      await ui.press(
        names(ui).findIndex((row) => row.includes('topic')) === 0
          ? keys.up
          : keys.down,
      );

      await waitFor(() => {
        expect(ui.screen()).toContain('topic · 1 ahead, 1 behind main · ');
      });
    });

    it('measures against the default branch of the remote', async () => {
      await createBranches();
      const clone = await cloneTempRepo(repo);
      others.push(clone);
      await clone.write('local.txt', '');
      await clone.commitAll('local work');

      const ui = await open(clone);

      await waitFor(() => {
        // Ahead of its upstream, and ahead of the base: the same one here.
        expect(rows(ui).find((row) => row.includes('* main'))).toMatch(
          /^❯ \* main ↑1 {2,}↑1$/,
        );
      });
      // `origin/main` is what it is measured against, and is not listed.
      expect(rows(ui)).toHaveLength(1);
    });

    it('cuts a long name to make room for it', async () => {
      await createBranches();
      const name = 'a-name-that-is-longer-than-the-list-is-wide';
      await repo.git('switch', '--quiet', '--create', name);
      await repo.write('long.txt', '');
      await repo.commitAll('work on the long one');
      const ui = await open();

      await waitFor(() => {
        expect(rows(ui).find((row) => row.includes('a-name'))).toMatch(
          /^❯ \* a-name-\S*… {2,}↑1$/,
        );
      });
    });

    it('lists the branches without it where git cannot tell', async () => {
      await createBranches();
      const ui = await renderApp(repo, 'branches', {
        overrides: {
          getDistances: () => Promise.reject(new Error('git is too old')),
        },
      });

      await waitFor(() => {
        expect(rows(ui)).toEqual(['    topic', '❯ * main']);
      });
      expect(ui.screen()).not.toContain('git is too old');
    });
  });

  describe('list', () => {
    it('lists the branches with the cursor on the current one', async () => {
      await createBranches();
      await repo.git('branch', 'another');

      const ui = await open();

      expect(ui.screen()).toContain('Branches (3)');
      expect(names(ui)).toEqual(['    topic', '❯ * main', '    another']);
    });

    it('lists them in the order of the graph, from the top down', async () => {
      await createBranches();
      // On top of `topic`: the newest of the three, and the first by name.
      await repo.git('switch', '--quiet', '--create', 'atop', 'topic');
      await repo.write('atop.txt', '');
      await repo.commitAll('work atop');
      await repo.git('switch', '--quiet', 'main');

      const ui = await open();

      expect(names(ui)).toEqual(['    atop', '    topic', '❯ * main']);
      expect(graph(ui)).toEqual([
        expect.stringMatching(/^● # \(atop\) work atop/),
        expect.stringMatching(/^● # \(topic\) work on topic/),
        expect.stringMatching(/^● # \(\* main\) first commit/),
      ]);
    });

    it('lists local branches only, and draws the remote ones', async () => {
      await createBranches();
      const clone = await cloneTempRepo(repo);
      others.push(clone);
      await clone.write('local.txt', '');
      await clone.commitAll('local work');
      await repo.write('file.txt', 'theirs\n');
      await repo.commitAll('work on the remote');
      await clone.git('fetch', '--quiet');

      const ui = await open(clone);

      // With how far it is from the remote branch, which is not listed.
      expect(names(ui)).toEqual(['❯ * main ↑1 ↓1']);
      await waitFor(() => {
        expect(ui.screen()).toContain('on main ↑1 ↓1');
        expect(graph(ui).join('\n')).toContain('(origin/main)');
      });
    });

    it('says so when nothing is committed yet', async () => {
      repo = await createTempRepo();

      const ui = await open();

      expect(names(ui)).toEqual(['No branches yet']);
      expect(ui.pane('Graph')).toEqual([]);
    });

    it('still lists the branches on a detached HEAD', async () => {
      await createBranches();
      await repo.git('switch', '--quiet', '--detach');

      const ui = await open();

      expect(names(ui)).toEqual(['❯   topic', '    main']);
      await waitFor(() => {
        expect(ui.screen()).toMatch(/on detached HEAD at [0-9a-f]{7}/);
      });
    });
  });

  it('keeps the cursor on its branch when the list changes around it', async () => {
    await createBranches();
    const ui = await open();
    await ui.press(keys.up);
    await waitFor(() => {
      expect(names(ui)).toEqual(['❯   topic', '  * main']);
    });
    await repo.git('switch', '--quiet', '--create', 'newer', 'topic');
    await repo.write('newer.txt', '');
    await repo.commitAll('newer work');
    await repo.git('switch', '--quiet', 'main');
    await repo.git('branch', 'zebra');

    await ui.press('r');

    await waitFor(() => {
      expect(names(ui)).toEqual([
        '    newer',
        '❯   topic',
        '  * main',
        '    zebra',
      ]);
    });
  });

  describe('branches that are out of view', () => {
    /**
     * A clone with a local branch for both `main` and `topic`. `main` is
     * checked out.
     */
    async function createClone() {
      await createBranches();
      const clone = await cloneTempRepo(repo);
      others.push(clone);
      await clone.git('branch', '--quiet', 'topic', 'origin/topic');
      return clone;
    }

    /** Deletes `topic` on the remote. Nobody tells the clone. */
    const deleteOnRemote = () =>
      repo.git('branch', '--quiet', '--delete', '--force', 'topic');

    const onlyMain = [
      expect.stringMatching(/^● # \(\* main, origin\/main\) first commit/),
    ];

    it('leaves out the remote branches that no local branch tracks', async () => {
      await createBranches();
      const clone = await cloneTempRepo(repo);
      others.push(clone);

      const ui = await open(clone);

      expect(ui.screen()).toContain('Branches (1) · 1 hidden (h)');
      expect(names(ui)).toEqual(['❯ * main']);
      await waitFor(() => {
        expect(graph(ui)).toEqual(onlyMain);
      });
    });

    it('draws the default branch of the remote without a local one for it', async () => {
      await createBranches();
      const clone = await cloneTempRepo(repo);
      others.push(clone);
      await clone.git('switch', '--quiet', '--create', 'work');
      await clone.git('branch', '--quiet', '--delete', '--force', 'main');

      const ui = await open(clone);

      expect(names(ui)).toEqual(['❯ * work']);
      await waitFor(() => {
        expect(graph(ui).join('\n')).toContain('(* work, origin/main)');
      });
    });

    it('keeps a branch whose remote branch is gone, and says so', async () => {
      const clone = await createClone();
      await deleteOnRemote();

      const ui = await open(clone);

      // Once the remote has answered. The remote branch, which only lingers
      // until it is pruned, is out of the graph.
      await waitFor(() => {
        expect(ui.screen()).toContain('Branches (2) · 1 hidden (h)');
        expect(names(ui)).toEqual(['    topic (remote gone)', '❯ * main']);
        expect(graph(ui)).toEqual([
          expect.stringMatching(/^● # \(topic\) work on topic/),
          ...onlyMain,
        ]);
      });
    });

    it('says so also once git knows that the remote branch is gone', async () => {
      const clone = await createClone();
      await deleteOnRemote();
      await clone.git('fetch', '--quiet', '--prune');

      const ui = await open(clone);

      expect(names(ui)).toEqual(['    topic (remote gone)', '❯ * main']);
    });

    it('shows the remote branches that are out of sight in the graph with h', async () => {
      const clone = await createClone();
      await deleteOnRemote();
      const ui = await open(clone);
      await waitFor(() => {
        expect(ui.screen()).toContain('1 hidden (h)');
      });

      await ui.press('h');

      await waitFor(() => {
        expect(ui.screen()).toContain('Branches (2) · all (h)');
        expect(names(ui)).toEqual(['    topic (remote gone)', '❯ * main']);
        expect(graph(ui)).toEqual([
          expect.stringMatching(/^● # \(topic, origin\/topic\) work on topic/),
          ...onlyMain,
        ]);
      });

      await ui.press('h');

      await waitFor(() => {
        expect(ui.screen()).toContain('1 hidden (h)');
        expect(graph(ui)).toEqual([
          expect.stringMatching(/^● # \(topic\) work on topic/),
          ...onlyMain,
        ]);
      });
    });

    it('lets a branch whose remote branch is gone be deleted', async () => {
      const clone = await createClone();
      await deleteOnRemote();
      // From here on git knows by itself that the upstream is gone.
      await clone.git('fetch', '--quiet', '--prune');
      const ui = await open(clone);
      expect(names(ui)).toEqual(['    topic (remote gone)', '❯ * main']);

      await ui.press(keys.up, 'D');
      await waitFor(() => {
        expect(ui.screen()).toContain('Delete topic even if');
      });
      await ui.press('y');

      await waitFor(() => {
        expect(ui.screen()).toContain('Deleted topic');
        expect(names(ui)).toEqual(['❯ * main']);
      });
      expect(await clone.git('branch', '--format=%(refname:short)')).toBe(
        'main\n',
      );
    });

    it('says so also of the branch that is checked out', async () => {
      const clone = await createClone();
      await clone.git('switch', '--quiet', 'topic');
      await deleteOnRemote();

      const ui = await open(clone);

      await waitFor(() => {
        expect(names(ui)).toEqual(['❯ * topic (remote gone)', '    main']);
      });
    });

    it('finds out with r what was deleted on the remote meanwhile', async () => {
      const clone = await createClone();
      const { getStaleBranches } = await openRepository(clone.dir);
      const asked: Promise<unknown>[] = [];
      const ui = await renderApp(clone, 'branches', {
        overrides: {
          getStaleBranches: (options) => {
            const answer = getStaleBranches(options);
            asked.push(answer);
            return answer;
          },
        },
      });
      // The remote has answered once, while it still had the branch.
      await waitFor(() => {
        expect(asked).toHaveLength(1);
      });
      await asked[0];
      expect(names(ui)).toEqual(['    topic', '❯ * main']);
      await deleteOnRemote();

      await ui.press('r');

      await waitFor(() => {
        expect(names(ui)).toEqual(['    topic (remote gone)', '❯ * main']);
      });
      expect(asked).toHaveLength(2);
    });

    it('goes by what git knows, and says why, while the remote cannot be asked', async () => {
      const clone = await createClone();
      await deleteOnRemote();
      await clone.git('remote', 'set-url', 'origin', '/no/such/repository');

      const ui = await open(clone);

      await waitFor(() => {
        expect(ui.screen()).toContain(
          "Could not ask origin for its branches: '/no/such/repository' does",
        );
      });
      expect(names(ui)).toEqual(['    topic', '❯ * main']);
    });
  });

  describe('graph', () => {
    it('draws every branch in one graph, wherever the cursor is', async () => {
      await createBranches();
      await repo.write('main.txt', '');
      await repo.commitAll('work on main');
      const expected = [
        '● # (* main) work on main · Test Author, now',
        '│ ● # (topic) work on topic · Test Author, now',
        '│╱',
        '● # first commit · Test Author, now',
      ];
      const ui = await open();
      await waitFor(() => {
        expect(ui.screen()).toContain('Graph · main');
        expect(graph(ui)).toEqual(expected);
      });

      await ui.press(keys.down);

      await waitFor(() => {
        expect(ui.screen()).toContain('Graph · topic');
      });
      expect(graph(ui)).toEqual(expected);
    });

    it('draws how merged branches joined', async () => {
      await createBranches();
      await repo.write('main.txt', '');
      await repo.commitAll('work on main');
      // The graph ends where the branches fork: this is the oldest fork.
      await repo.git('branch', 'base', 'HEAD~1');
      await repo.git('merge', '--quiet', '--no-edit', 'topic');

      const ui = await open();

      await waitFor(() => {
        expect(graph(ui)).toEqual([
          expect.stringMatching(/^● # \(\* main\) Merge branch 'topic'/),
          '│╲',
          expect.stringMatching(/^│ ● # \(topic\) work on topic/),
          expect.stringMatching(/^● │ # work on main/),
          '│╱',
          expect.stringMatching(/^● # \(base\) first commit/),
        ]);
      });
    });

    it('labels remote branches and tags, and a detached HEAD', async () => {
      await createBranches();
      const clone = await cloneTempRepo(repo);
      others.push(clone);
      await clone.git('tag', 'v1.0');
      await clone.git('switch', '--quiet', '--detach', 'origin/topic');

      const ui = await open(clone);

      await waitFor(() => {
        expect(graph(ui)).toEqual([
          // `origin/topic` is there as well, but no local branch tracks it.
          expect.stringMatching(/^● # \(HEAD\) work on topic/),
          expect.stringMatching(
            /^● # \(main, origin\/main, tag: v1\.0\) first commit/,
          ),
        ]);
      });
    });

    /**
     * `main` with 40 commits, and `base` on the first of them. `other` is
     * checked out, one commit on top of `main`.
     */
    async function createLongHistory() {
      repo = await createTempRepo();
      addCommits(1, 40);
      await repo.git('branch', 'base', 'main~39');
      await repo.git('switch', '--quiet', '--create', 'other');
      await repo.write('other.txt', '');
      await repo.commitAll('work on other');
    }

    it('leaves out the commits between the ones that give it its shape', async () => {
      await createLongHistory();
      const ui = await open();

      await waitFor(() => {
        expect(ui.screen()).toContain(
          'Graph · other · 1 ahead of main · collapsed (c)',
        );
        expect(graph(ui)).toEqual([
          expect.stringMatching(/^● # \(\* other\) work on other ·/),
          expect.stringMatching(/^● # \(main\) commit 40 ·/),
          '┆ 38 commits',
          expect.stringMatching(/^● # \(base\) commit 1 ·/),
        ]);
      });
    });

    it('lists every commit of the branch that is checked out', async () => {
      repo = await createTempRepo();
      await repo.write('file.txt', '');
      await repo.commitAll('first commit');
      for (const branch of ['topic', 'work']) {
        await repo.git('switch', '--quiet', '--create', branch, 'main');
        for (const step of [1, 2, 3, 4]) {
          await repo.write(`${branch}${step}.txt`, '');
          await repo.commitAll(`${branch} ${step}`);
        }
      }
      // `work` is checked out: its commits are listed, those of `topic` not.
      const ui = await open();

      await waitFor(() => {
        const rows = ui.pane('Graph · work').join('\n');
        for (const step of [1, 2, 3, 4]) {
          expect(rows).toContain(`work ${step}`);
        }
        expect(rows).toContain('topic 4');
        expect(rows).toContain('3 commits');
        expect(rows).not.toContain('topic 2');
      });
    });

    it('collapses commits when the base branch is checked out', async () => {
      await createLongHistory();
      await repo.git('switch', '--quiet', 'main');
      const ui = await open();

      await waitFor(() => {
        const rows = ui.pane('Graph · main').join('\n');
        expect(rows).toContain('38 commits');
        expect(rows).not.toContain('commit 39');
      });

      await ui.press('c');
      await waitFor(() => {
        expect(ui.pane('Graph · main').join('\n')).toContain('commit 39');
      });
    });

    it('shows unpushed commits on the checked-out base branch', async () => {
      repo = await createTempRepo();
      addCommits(1, 4);
      const clone = await cloneTempRepo(repo);
      others.push(clone);
      for (const step of [1, 2, 3]) {
        await clone.git(
          'commit',
          '--quiet',
          '--allow-empty',
          '-m',
          `local ${step}`,
        );
      }
      const ui = await open(clone);
      await waitFor(() => {
        const rows = ui.pane('Graph').join('\n');
        for (const step of [1, 2, 3]) {
          expect(rows).toContain(`local ${step}`);
        }
      });
    });

    it('collapses unpushed commits on a branch that is not checked out', async () => {
      repo = await createTempRepo();
      addCommits(1, 4);
      const clone = await cloneTempRepo(repo);
      others.push(clone);
      for (const step of [1, 2, 3]) {
        await clone.git(
          'commit',
          '--quiet',
          '--allow-empty',
          '-m',
          `local ${step}`,
        );
      }
      await clone.git('switch', '--quiet', '--create', 'other', 'origin/main');

      const ui = await open(clone);
      await waitFor(() => {
        const rows = ui.pane('Graph').join('\n');
        expect(rows).toContain('local 3');
        expect(rows).toContain('2 commits');
        expect(rows).not.toContain('local 2');
      });
    });

    it('shows every commit on c, and collapses them again on the next', async () => {
      await createLongHistory();
      const ui = await open();
      await waitFor(() => {
        expect(ui.screen()).toContain('38 commits');
      });

      await ui.press('c');

      await waitFor(() => {
        expect(ui.screen()).toContain(
          'Graph · other · 1 ahead of main · all commits (c)',
        );
        expect(ui.screen()).not.toContain('38 commits');
        expect(graph(ui)[2]).toContain('commit 39');
      });

      await ui.press('c');

      await waitFor(() => {
        expect(ui.screen()).toContain('38 commits');
      });
    });

    it('does not toggle commit display outside the branches pane', async () => {
      await createLongHistory();
      const ui = await open();
      await waitFor(() => expect(ui.screen()).toContain('38 commits'));
      await ui.press(keys.right);
      await waitFor(() => expect(ui.screen()).not.toContain('38 commits'));
      expect(ui.screen().split('\n').at(-1)).not.toContain('c commits');
      await ui.press('c');
      await ui.press(keys.right);
      await waitFor(() =>
        expect(ui.screen().split('\n').at(-1)).not.toContain('c commits'),
      );
      await ui.press('c');
      await ui.press(keys.left);
      await ui.press(keys.left);
      await waitFor(() => expect(ui.screen()).toContain('38 commits'));
    });

    it('scrolls to where the selected branch is', async () => {
      repo = await createTempRepo();
      await repo.write('file.txt', '');
      await repo.commitAll('commit 1');
      await repo.git('branch', 'old');
      addCommits(2, 60);
      const ui = await open();
      await ui.press('c');
      await waitFor(() => {
        expect(ui.pane('Graph · main')[0]).toContain('(* main) commit 60');
      });
      expect(ui.screen()).not.toContain('(old)');

      await ui.press(keys.down);

      await waitFor(() => {
        const rows = ui.pane('Graph · old');
        expect(rows.at(-1)).toContain('(old) commit 1 ·');
        // With what leads up to it, as far as that fits.
        expect(rows[0]).toContain('commit 25 ·');
      });

      await ui.press(keys.up);
      await waitFor(() => {
        expect(ui.pane('Graph · main')[0]).toContain('(* main) commit 60');
      });
    });

    it('scrolls the graph with J/K while the branch list is focused', async () => {
      repo = await createTempRepo();
      addCommits(1, 40);
      const ui = await open();
      await ui.press('c');
      await waitFor(() => {
        expect(ui.pane('Graph · main')[0]).toContain('commit 40');
        expect(ui.screen()).not.toContain('38 commits');
      });

      await ui.press('J');
      await waitFor(() => {
        expect(ui.pane('Graph · main')[0]).toContain('commit 37');
      });

      await ui.press('K');
      await waitFor(() => {
        expect(ui.pane('Graph · main')[0]).toContain('commit 40');
      });
    });

    it('pages the focused branch list and graph', async () => {
      repo = await createTempRepo();
      addCommits(1, 60);
      for (let index = 0; index < 40; index++) {
        await repo.git('branch', `topic-${String(index).padStart(2, '0')}`);
      }
      const ui = await open();
      await ui.press(keys.pageDown);
      await waitFor(() =>
        expect(names(ui).join('\n')).toContain('❯   topic-16'),
      );
      await ui.press(keys.pageUp);
      await waitFor(() => expect(names(ui)[0]).toContain('❯ * main'));

      await ui.press('c', keys.right);
      await waitFor(() => expect(ui.pane('Graph')[0]).toContain('* main'));
      await ui.press(keys.pageDown);
      await waitFor(() =>
        expect(ui.pane('Graph').join('\n')).not.toContain('* main'),
      );
      await ui.press(keys.pageUp);
      await waitFor(() => expect(ui.pane('Graph')[0]).toContain('* main'));
    });

    it('says so when a branch is older than what the graph covers', async () => {
      repo = await createTempRepo();
      await repo.write('file.txt', '');
      await repo.commitAll('commit 1');
      await repo.git('branch', 'ancient');
      addCommits(2, 501);
      const ui = await open();

      // Not in the graph, so it is listed after the branches that are.
      await ui.press('j');

      await waitFor(() => {
        expect(ui.screen()).toContain(
          'Graph · ancient is older than the last 500 commits',
        );
      });
    });
  });

  it('fetches remote changes when f is pressed', async () => {
    await createBranches();
    const clone = await cloneTempRepo(repo);
    others.push(clone);
    const before = await clone.git('rev-parse', 'HEAD');
    await repo.write('remote.txt', 'remote');
    await repo.commitAll('remote change');
    const ui = await open(clone);
    await ui.press('f');
    await waitFor(() => expect(ui.screen()).toContain('Fetched remotes'));
    expect(await clone.git('rev-parse', 'HEAD')).toBe(before);
    expect(await clone.git('rev-parse', 'refs/remotes/origin/main')).toBe(
      await repo.git('rev-parse', 'HEAD'),
    );
  });

  it('pulls the checked-out branch even when another branch is selected', async () => {
    await createBranches();
    const clone = await cloneTempRepo(repo);
    others.push(clone);
    await clone.git('branch', 'topic', 'origin/topic');
    await repo.write('remote.txt', 'remote');
    await repo.commitAll('remote change');
    const ui = await open(clone);
    await ui.press(keys.up, 'p');
    await waitFor(() => expect(ui.screen()).toContain('Pulled current branch'));
    expect(await clone.git('rev-parse', 'HEAD')).toBe(
      await repo.git('rev-parse', 'HEAD'),
    );
    expect(await currentBranch(clone)).toBe('main');
  });

  it('confirms pushing a selected branch without checking it out and sets its upstream', async () => {
    await createBranches();
    const remote = await createTempRepo();
    others.push(remote);
    await repo.git('remote', 'add', 'origin', remote.dir);
    const ui = await open();
    await ui.press(keys.up, 'P');
    await waitFor(() =>
      expect(ui.screen()).toContain(
        'Push topic to origin/topic and set upstream?',
      ),
    );
    expect(ui.screen()).toContain('P push · any other key cancel');
    await ui.press('y');
    await waitFor(() => expect(ui.screen()).not.toContain('Push topic'));
    expect(await remote.git('branch', '--list', 'topic')).toBe('');
    await ui.press('P');
    await waitFor(() => expect(ui.screen()).toContain('Push topic to'));
    await ui.press('P');
    await waitFor(() =>
      expect(ui.screen()).toContain('Pushed topic to origin/topic'),
    );
    expect(await remote.git('rev-parse', 'topic')).toBe(
      await repo.git('rev-parse', 'topic'),
    );
    expect(
      (await repo.git('rev-parse', '--abbrev-ref', 'topic@{u}')).trim(),
    ).toBe('origin/topic');
    expect(await currentBranch()).toBe('main');
  });

  it('offers push for the checked-out branch and updates shortcuts as focus changes', async () => {
    await createBranches();
    const clone = await cloneTempRepo(repo);
    others.push(clone);
    await repo.git('switch', 'topic');
    await clone.write('local.txt', 'local');
    await clone.commitAll('local work');
    const ui = await open(clone);
    const shortcuts = () => ui.screen().split('\n').at(-1) ?? '';
    await waitFor(() => expect(shortcuts()).toContain('P push'));
    expect(shortcuts()).toContain('p pull');
    expect(shortcuts()).not.toContain('m merge');
    await ui.press(keys.right);
    await waitFor(() => expect(shortcuts()).not.toContain('n new'));
    expect(shortcuts()).toContain('P push');
    await ui.press('P');
    await waitFor(() =>
      expect(ui.screen()).toContain('Push main to origin/main?'),
    );
    await ui.press('P');
    await waitFor(() =>
      expect(ui.screen()).toContain('Pushed main to origin/main'),
    );
    expect(await repo.git('rev-parse', 'main')).toBe(
      await clone.git('rev-parse', 'main'),
    );
    await ui.press(keys.right);
    await waitFor(() => expect(shortcuts()).not.toContain('P push'));
    expect(shortcuts()).not.toContain('n new');
  });

  describe('checking out', () => {
    it('switches to the only local branch at a graph commit', async () => {
      await createBranches();
      await repo.git('update-ref', 'refs/remotes/origin/main', 'main');
      await repo.git('switch', 'topic');
      const ui = await open();
      await ui.press(keys.right, keys.down);
      await waitFor(() => expect(ui.pane('Diff')).toContain('+one'));

      await ui.press(keys.enter);

      await waitFor(() => {
        expect(ui.screen()).toContain('Checked out main');
        expect(ui.pane('Diff')).toContain('+one');
      });
      expect(await currentBranch()).toBe('main');
    });

    it('stays attached when Enter selects the current branch tip', async () => {
      await createBranches();
      const ui = await open();
      await ui.press(keys.right, keys.enter);
      await waitFor(() => expect(ui.screen()).toContain('Already on main'));
      expect(await currentBranch()).toBe('main');
    });

    it('detaches at a graph commit without a local branch', async () => {
      await createBranches();
      await repo.git('switch', 'topic');
      await repo.git('branch', '-d', 'main');
      const ui = await open();
      await ui.press(keys.right, keys.down);
      await waitFor(() => expect(ui.pane('Diff')).toContain('+one'));

      await ui.press(keys.enter);

      await waitFor(() => expect(ui.screen()).toContain('on detached HEAD'));
      expect(await repo.git('rev-parse', 'HEAD')).toBe(
        await repo.git('rev-parse', 'topic^'),
      );
    });

    it('detaches when several local branches share a graph commit', async () => {
      await createBranches();
      await repo.git('branch', 'other', 'topic');
      const ui = await open();
      await ui.press(keys.right, keys.up);
      await waitFor(() => expect(ui.pane('Diff')).toContain('+topic'));

      await ui.press(keys.enter);

      await waitFor(() => {
        expect(ui.screen()).toContain('on detached HEAD');
        expect(ui.pane('Diff')).toContain('+topic');
      });
      expect(await currentBranch()).toBe('');
      expect(await repo.git('rev-parse', 'HEAD')).toBe(
        await repo.git('rev-parse', 'topic'),
      );
    });

    it('checks out the selected branch with enter', async () => {
      await createBranches();
      const ui = await open();

      await ui.press(keys.up, keys.enter);

      await waitFor(() => {
        expect(ui.screen()).toContain('Checked out topic');
        expect(names(ui)).toEqual(['❯ * topic', '    main']);
        expect(ui.screen()).toContain('on topic');
      });
      expect(await currentBranch()).toBe('topic');
    });

    it('says so when the branch is already checked out', async () => {
      await createBranches();
      const ui = await open();

      await ui.press(keys.enter);

      await waitFor(() => {
        expect(ui.screen()).toContain('Already on main');
      });
    });

    it('reports why a branch could not be checked out', async () => {
      await createBranches();
      await repo.git('switch', '--quiet', 'topic');
      await repo.write('topic.txt', 'uncommitted\n');
      const ui = await open();

      await ui.press(keys.down, keys.enter);

      await waitFor(() => {
        expect(ui.screen()).toContain(
          'Your local changes to the following files would be overwritten by checkout:',
        );
        expect(ui.screen()).toContain('topic.txt');
      });
      expect(await currentBranch()).toBe('topic');
    });
  });

  describe('creating', () => {
    it('creates a branch from the selected one and checks it out', async () => {
      await createBranches();
      const ui = await open();

      await ui.press(keys.up, 'n');
      await waitFor(() => {
        expect(ui.screen()).toContain('New branch from topic:');
      });
      await ui.type('feature/login');
      await ui.press(keys.enter);

      await waitFor(() => {
        expect(ui.screen()).toContain('Created feature/login from topic');
        expect(names(ui)).toEqual([
          '❯ * feature/login',
          '    topic',
          '    main',
        ]);
      });
      expect(await subjects('feature/login')).toBe(
        'work on topic\nfirst commit\n',
      );
    });

    it('takes every key as part of the name while it is typed', async () => {
      await createBranches();
      const ui = await open();

      // Outside the prompt these would quit, switch views and delete.
      await ui.press('n');
      await ui.type('q123dDm');
      await ui.press(keys.enter);

      await waitFor(() => {
        expect(ui.screen()).toContain('Created q123dDm from main');
        expect(ui.screen()).toContain('Branches (3)');
      });
    });

    it('does nothing when the name is abandoned', async () => {
      await createBranches();
      const ui = await open();

      await ui.press('n');
      await ui.type('never-mind');
      await ui.press(keys.escape);

      await waitFor(() => {
        expect(ui.screen()).not.toContain('New branch from');
      });
      expect(await localBranches()).toEqual(['main', 'topic']);
    });

    it('reports a name that git does not accept', async () => {
      await createBranches();
      const ui = await open();

      await ui.press('n');
      await ui.type('not a name');
      await ui.press(keys.enter);

      await waitFor(() => {
        expect(ui.screen()).toContain(
          "'not a name' is not a valid branch name",
        );
      });
      expect(await localBranches()).toEqual(['main', 'topic']);
    });
  });

  describe('renaming', () => {
    it('renames the selected branch, starting from its current name', async () => {
      await createBranches();
      const ui = await open();

      await ui.press(keys.up, 'R');
      await waitFor(() => {
        expect(ui.screen()).toContain('Rename topic to: topic');
      });
      await ui.type('-2');
      await ui.press(keys.enter);

      await waitFor(() => {
        expect(ui.screen()).toContain('Renamed topic to topic-2');
        expect(names(ui)).toEqual(['❯   topic-2', '  * main']);
      });
    });
  });

  describe('deleting', () => {
    it('deletes a merged branch after a confirmation', async () => {
      await createBranches();
      await repo.git('branch', 'merged');
      const ui = await open();

      await ui.press(keys.down, 'd');
      await waitFor(() => {
        expect(ui.screen()).toContain('Delete the branch merged?');
      });
      expect(await localBranches()).toContain('merged');

      await ui.press('y');

      await waitFor(() => {
        expect(ui.screen()).toContain('Deleted merged');
        expect(names(ui)).toEqual(['    topic', '❯ * main']);
      });
    });

    it('keeps the branch when the answer is no', async () => {
      await createBranches();
      const ui = await open();

      await ui.press(keys.up, 'd');
      await waitFor(() => {
        expect(ui.screen()).toContain('Delete the branch topic?');
      });
      await ui.press('n');

      await waitFor(() => {
        expect(ui.screen()).not.toContain('Delete the branch topic?');
      });
      expect(await localBranches()).toEqual(['main', 'topic']);
    });

    it('keeps a branch with unmerged commits unless D is used', async () => {
      await createBranches();
      const ui = await open();

      await ui.press(keys.up, 'd', 'y');
      await waitFor(() => {
        expect(ui.screen()).toContain("the branch 'topic' is not fully merged");
      });
      expect(await localBranches()).toEqual(['main', 'topic']);

      await ui.press('D');
      await waitFor(() => {
        expect(ui.screen()).toContain(
          'Delete topic even if its commits are not merged anywhere?',
        );
      });
      await ui.press('y');

      await waitFor(() => {
        expect(ui.screen()).toContain('Deleted topic');
      });
      expect(await localBranches()).toEqual(['main']);
    });
  });

  describe('merging', () => {
    it('merges the selected branch into the current one after a confirmation', async () => {
      await createBranches();
      const ui = await open();

      await ui.press(keys.up, 'm');
      await waitFor(() => {
        expect(ui.screen()).toContain('Merge topic into main?');
      });
      expect(await subjects('main')).toBe('first commit\n');

      await ui.press('y');

      await waitFor(() => {
        expect(ui.screen()).toContain('Merged topic');
      });
      expect(await subjects('main')).toBe('work on topic\nfirst commit\n');
    });

    it('does not merge a branch into itself', async () => {
      await createBranches();
      const ui = await open();

      await ui.press('m');

      await waitFor(() => {
        expect(ui.screen()).toContain('A branch cannot be merged into itself');
      });
    });

    it('reports conflicts, which then show up in the staging view', async () => {
      await createBranches();
      await repo.write('topic.txt', 'main\n');
      await repo.commitAll('conflicting work on main');
      const ui = await open();

      await ui.press(keys.down, 'm', 'y');

      await waitFor(() => {
        expect(ui.screen()).toContain('Merge conflict in topic.txt');
        expect(ui.screen()).toContain(
          'Automatic merge failed; fix conflicts and then commit the result.',
        );
      });

      await ui.press('2');
      await waitFor(() => {
        expect(ui.pane('Unstaged')).toEqual(['❯ U topic.txt']);
      });
    });
  });
});
