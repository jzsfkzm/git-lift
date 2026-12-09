import { afterEach, describe, expect, it } from '@jest/globals';
import { cleanup } from 'ink-testing-library';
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
   * checked out.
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
    const ui = await renderApp(target, 'branches');
    await waitFor(() => {
      expect(ui.screen()).not.toContain('Loading…');
      expect(ui.screen()).toMatch(/Branches \(\d+\)/);
    });
    return ui;
  }

  const currentBranch = async (target: TempRepo = repo) =>
    (await target.git('branch', '--show-current')).trim();
  const localBranches = async () =>
    (await repo.git('branch', '--format=%(refname:short)')).trim().split('\n');
  const subjects = (ref: string) => repo.git('log', '--format=%s', ref);

  describe('list', () => {
    it('lists the branches with the cursor on the current one', async () => {
      await createBranches();
      await repo.git('branch', 'another');

      const ui = await open();

      expect(ui.screen()).toContain('Branches (3)');
      expect(ui.pane('Branches')).toEqual([
        '    another',
        '❯ * main',
        '    topic',
      ]);
    });

    it('lists remote branches after the local ones, with how far they are apart', async () => {
      await createBranches();
      const clone = await cloneTempRepo(repo);
      others.push(clone);
      await clone.write('local.txt', '');
      await clone.commitAll('local work');
      await repo.write('file.txt', 'theirs\n');
      await repo.commitAll('work on the remote');
      await clone.git('fetch', '--quiet');

      const ui = await open(clone);

      expect(ui.pane('Branches')).toEqual([
        '❯ * main ↑1 ↓1',
        '    origin/main',
        '    origin/topic',
      ]);
      await waitFor(() => {
        expect(ui.screen()).toContain('on main ↑1 ↓1');
      });
    });

    it('says so when nothing is committed yet', async () => {
      repo = await createTempRepo();

      const ui = await open();

      expect(ui.pane('Branches')).toEqual(['No branches yet']);
      expect(ui.pane('History')).toEqual([]);
    });

    it('still lists the branches on a detached HEAD', async () => {
      await createBranches();
      await repo.git('switch', '--quiet', '--detach');

      const ui = await open();

      expect(ui.pane('Branches')).toEqual(['❯   main', '    topic']);
      await waitFor(() => {
        expect(ui.screen()).toMatch(/on detached HEAD at [0-9a-f]{7}/);
      });
    });
  });

  it('keeps the cursor on its branch when the list changes around it', async () => {
    await createBranches();
    const ui = await open();
    await ui.press(keys.down);
    await waitFor(() => {
      expect(ui.pane('Branches')).toEqual(['  * main', '❯   topic']);
    });
    await repo.git('branch', 'earlier');
    await repo.git('branch', 'zebra');

    await ui.press('r');

    await waitFor(() => {
      expect(ui.pane('Branches')).toEqual([
        '    earlier',
        '  * main',
        '❯   topic',
        '    zebra',
      ]);
    });
  });

  describe('history', () => {
    it('shows the commits of the selected branch', async () => {
      await createBranches();
      const ui = await open();

      await waitFor(() => {
        expect(ui.pane('History · main')).toEqual([
          expect.stringMatching(
            /^\* [0-9a-f]{7} \(HEAD -> main\) first commit · Test Author, now$/,
          ),
        ]);
      });

      await ui.press(keys.down);

      await waitFor(() => {
        expect(ui.pane('History · topic')).toEqual([
          expect.stringMatching(/^\* [0-9a-f]{7} \(topic\) work on topic · /),
          expect.stringMatching(
            /^\* [0-9a-f]{7} \(HEAD -> main\) first commit/,
          ),
        ]);
      });
    });

    it('draws how merged branches joined', async () => {
      await createBranches();
      await repo.write('main.txt', '');
      await repo.commitAll('work on main');
      await repo.git('merge', '--quiet', '--no-edit', 'topic');

      const ui = await open();

      await waitFor(() => {
        expect(
          ui
            .pane('History · main')
            .map((row) => row.replace(/[0-9a-f]{7}/, '#')),
        ).toEqual([
          expect.stringMatching(/^\* # \(HEAD -> main\) Merge branch 'topic'/),
          '|\\',
          expect.stringMatching(/^\| \* # \(topic\) work on topic/),
          expect.stringMatching(/^\* \| # work on main/),
          '|/',
          expect.stringMatching(/^\* # first commit/),
        ]);
      });
    });

    it('scrolls a long history', async () => {
      repo = await createTempRepo();
      for (let number = 1; number <= 40; number++) {
        await repo.git(
          'commit',
          '--quiet',
          '--allow-empty',
          '--message',
          `commit ${number}`,
        );
      }
      const ui = await open();
      await waitFor(() => {
        expect(ui.pane('History · main')[0]).toContain('commit 40');
      });

      await ui.press('J');
      await waitFor(() => {
        expect(ui.pane('History · main')[0]).toContain('commit 37');
      });

      await ui.press(keys.pageDown);
      await waitFor(() => {
        expect(ui.pane('History · main').at(-1)).toContain('commit 1 ·');
      });

      await ui.press(keys.pageUp, 'K');
      await waitFor(() => {
        expect(ui.pane('History · main')[0]).toContain('commit 40');
      });
    });
  });

  describe('checking out', () => {
    it('checks out the selected branch with enter', async () => {
      await createBranches();
      const ui = await open();

      await ui.press(keys.down, keys.enter);

      await waitFor(() => {
        expect(ui.screen()).toContain('Checked out topic');
        expect(ui.pane('Branches')).toEqual(['    main', '❯ * topic']);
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

    it('creates the local branch for a remote one, and moves to it', async () => {
      await createBranches();
      const clone = await cloneTempRepo(repo);
      others.push(clone);
      const ui = await open(clone);

      await ui.press('G', keys.enter);

      await waitFor(() => {
        expect(ui.pane('Branches')).toEqual([
          '    main',
          '❯ * topic',
          '    origin/main',
          '    origin/topic',
        ]);
      });
      expect(await currentBranch(clone)).toBe('topic');
    });

    it('reports why a branch could not be checked out', async () => {
      await createBranches();
      await repo.git('switch', '--quiet', 'topic');
      await repo.write('topic.txt', 'uncommitted\n');
      const ui = await open();

      await ui.press(keys.up, keys.enter);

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

      await ui.press(keys.down, 'n');
      await waitFor(() => {
        expect(ui.screen()).toContain('New branch from topic:');
      });
      await ui.type('feature/login');
      await ui.press(keys.enter);

      await waitFor(() => {
        expect(ui.screen()).toContain('Created feature/login from topic');
        expect(ui.pane('Branches')).toEqual([
          '❯ * feature/login',
          '    main',
          '    topic',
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

      await ui.press(keys.down, 'R');
      await waitFor(() => {
        expect(ui.screen()).toContain('Rename topic to: topic');
      });
      await ui.type('-2');
      await ui.press(keys.enter);

      await waitFor(() => {
        expect(ui.screen()).toContain('Renamed topic to topic-2');
        expect(ui.pane('Branches')).toEqual(['  * main', '❯   topic-2']);
      });
    });

    it('does not rename a remote branch', async () => {
      await createBranches();
      const clone = await cloneTempRepo(repo);
      others.push(clone);
      const ui = await open(clone);

      await ui.press('G', 'R');

      await waitFor(() => {
        expect(ui.screen()).toContain(
          'Only local branches can be renamed: check this one out first',
        );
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
        expect(ui.pane('Branches')).toEqual(['  * main', '❯   topic']);
      });
    });

    it('keeps the branch when the answer is no', async () => {
      await createBranches();
      const ui = await open();

      await ui.press(keys.down, 'd');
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

      await ui.press(keys.down, 'd', 'y');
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

    it('does not delete a remote branch', async () => {
      await createBranches();
      const clone = await cloneTempRepo(repo);
      others.push(clone);
      const ui = await open(clone);

      await ui.press('G', 'd');

      await waitFor(() => {
        expect(ui.screen()).toContain(
          'Only local branches can be deleted: check this one out first',
        );
      });
    });
  });

  describe('merging', () => {
    it('merges the selected branch into the current one after a confirmation', async () => {
      await createBranches();
      const ui = await open();

      await ui.press(keys.down, 'm');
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
