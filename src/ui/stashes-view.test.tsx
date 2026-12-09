import { afterEach, beforeEach, describe, expect, it } from '@jest/globals';
import { cleanup } from 'ink-testing-library';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { renderApp } from '../test/render-app.js';
import { keys } from '../test/render-ui.js';
import { createTempRepo, type TempRepo } from '../test/temp-repo.js';
import { waitFor } from '../test/wait-for.js';

describe('StashesView', () => {
  let repo: TempRepo;

  beforeEach(async () => {
    repo = await createTempRepo();
    await repo.write('file.txt', 'one\n');
    await repo.commitAll('first commit');
  });

  afterEach(async () => {
    cleanup();
    await repo.remove();
  });

  /** Opens the view and waits until the stashes are listed. */
  async function open() {
    const ui = await renderApp(repo, 'stashes');
    await waitFor(() => {
      expect(ui.screen()).not.toContain('Loading…');
      expect(ui.screen()).toMatch(/Stashes \(\d+\)/);
    });
    return ui;
  }

  /** Stashes one change to file.txt under the given message. */
  async function stashChange(content: string, message: string) {
    await repo.write('file.txt', content);
    await repo.git('stash', 'push', '--quiet', '--message', message);
  }

  const read = (file: string) => readFile(path.join(repo.dir, file), 'utf8');
  const stashList = () => repo.git('stash', 'list', '--format=%gs');

  describe('list', () => {
    it('says so when there are no stashes', async () => {
      const ui = await open();

      expect(ui.screen()).toContain('Stashes (0)');
      expect(ui.pane('Stashes')).toEqual(['No stashes']);
      expect(ui.pane('Changes')).toEqual([]);
    });

    it('lists the stashes, newest first, with where and when they were made', async () => {
      await stashChange('older\n', 'older idea');
      await stashChange('newer\n', 'newer idea');

      const ui = await open();

      expect(ui.pane('Stashes')).toEqual([
        '❯ newer idea · main, now',
        '  older idea · main, now',
      ]);
    });

    it('shows the changes of the selected stash', async () => {
      await stashChange('older\n', 'older idea');
      await stashChange('newer\n', 'newer idea');
      const ui = await open();

      await waitFor(() => {
        expect(ui.pane('Changes · stash@{0}')).toEqual([
          'diff --git a/file.txt b/file.txt',
          expect.stringMatching(/^index /),
          '--- a/file.txt',
          '+++ b/file.txt',
          '@@ -1 +1 @@',
          '-one',
          '+newer',
        ]);
      });

      await ui.press(keys.down);

      await waitFor(() => {
        expect(ui.pane('Changes · stash@{1}')).toContain('+older');
      });
    });
  });

  describe('stashing', () => {
    it('stashes the changes under the message that is typed', async () => {
      await repo.write('file.txt', 'two\n');
      const ui = await open();

      await ui.press('s');
      await waitFor(() => {
        expect(ui.screen()).toContain('Message for the stash (optional):');
      });
      await ui.type('half-done idea');
      await ui.press(keys.enter);

      await waitFor(() => {
        expect(ui.screen()).toContain('Stashed the changes');
        expect(ui.pane('Stashes')).toEqual(['❯ half-done idea · main, now']);
      });
      await expect(read('file.txt')).resolves.toBe('one\n');
      expect(await stashList()).toBe('On main: half-done idea\n');
    });

    it('stashes without a message when none is typed', async () => {
      await repo.write('file.txt', 'two\n');
      const ui = await open();

      await ui.press('s', keys.enter);

      await waitFor(() => {
        expect(ui.pane('Stashes')).toEqual([
          // The row is cut at the width of the pane.
          expect.stringMatching(/^❯ WIP [0-9a-f]+ first commit · main/),
        ]);
      });
    });

    it('leaves new files alone with s and takes them along with S', async () => {
      await repo.write('file.txt', 'two\n');
      await repo.write('new.txt', 'brand new\n');
      const ui = await open();

      await ui.press('s', keys.enter);
      await waitFor(() => {
        expect(ui.screen()).toContain('Stashes (1)');
      });
      await expect(read('new.txt')).resolves.toBe('brand new\n');

      await ui.press('S');
      await waitFor(() => {
        expect(ui.screen()).toContain(
          'Message for the stash, new files included (optional):',
        );
      });
      await ui.type('with the new file');
      await ui.press(keys.enter);

      await waitFor(() => {
        expect(ui.screen()).toContain('Stashes (2)');
        expect(ui.pane('Changes · stash@{0}')).toContain('+brand new');
      });
      await expect(read('new.txt')).rejects.toThrow('ENOENT');
    });

    it('says so when there is nothing to stash', async () => {
      const ui = await open();

      await ui.press('s', keys.enter);

      await waitFor(() => {
        expect(ui.screen()).toContain('No local changes to stash');
      });
      expect(ui.screen()).toContain('Stashes (0)');
    });

    it('does not stash when the message is abandoned', async () => {
      await repo.write('file.txt', 'two\n');
      const ui = await open();

      await ui.press('s');
      await ui.type('never mind');
      await ui.press(keys.escape);

      await waitFor(() => {
        expect(ui.screen()).not.toContain('Message for the stash');
      });
      await expect(read('file.txt')).resolves.toBe('two\n');
      expect(await stashList()).toBe('');
    });
  });

  describe('restoring', () => {
    beforeEach(async () => {
      await stashChange('older\n', 'older idea');
      await stashChange('newer\n', 'newer idea');
    });

    it('applies the selected stash with a and keeps it', async () => {
      const ui = await open();

      await ui.press(keys.down, 'a');

      await waitFor(() => {
        expect(ui.screen()).toContain('Applied stash@{1}');
      });
      await expect(read('file.txt')).resolves.toBe('older\n');
      expect(ui.screen()).toContain('Stashes (2)');
    });

    it('pops the selected stash with p: applies it and removes it', async () => {
      const ui = await open();

      await ui.press(keys.down, 'p');

      await waitFor(() => {
        expect(ui.screen()).toContain('Popped stash@{1}');
        expect(ui.pane('Stashes')).toEqual(['❯ newer idea · main, now']);
      });
      await expect(read('file.txt')).resolves.toBe('older\n');
    });

    it('reports why a stash could not be applied', async () => {
      await repo.write('file.txt', 'uncommitted\n');
      const ui = await open();

      await ui.press('a');

      await waitFor(() => {
        expect(ui.screen()).toContain('file.txt');
        expect(ui.screen()).toContain('would be overwritten');
      });
      await expect(read('file.txt')).resolves.toBe('uncommitted\n');
      expect(ui.screen()).toContain('Stashes (2)');
    });
  });

  describe('dropping', () => {
    beforeEach(async () => {
      await stashChange('older\n', 'older idea');
      await stashChange('newer\n', 'newer idea');
    });

    it('drops the selected stash after a confirmation', async () => {
      const ui = await open();

      await ui.press('d');
      await waitFor(() => {
        expect(ui.screen()).toContain(
          'Drop stash@{0} (newer idea)? Its changes will be lost.',
        );
      });
      expect(await stashList()).toContain('newer idea');

      await ui.press('y');

      await waitFor(() => {
        expect(ui.screen()).toContain('Dropped stash@{0}');
        expect(ui.pane('Stashes')).toEqual(['❯ older idea · main, now']);
      });
      await expect(read('file.txt')).resolves.toBe('one\n');
      expect(await stashList()).toBe('On main: older idea\n');
    });

    it('keeps the stash when the answer is no', async () => {
      const ui = await open();

      await ui.press('d');
      await waitFor(() => {
        expect(ui.screen()).toContain('Drop stash@{0}');
      });
      await ui.press('n');

      await waitFor(() => {
        expect(ui.screen()).not.toContain('Drop stash@{0}');
      });
      expect(ui.screen()).toContain('Stashes (2)');
    });

    it('does not drop a different stash when the list changed behind it', async () => {
      const ui = await open();
      // A stash made elsewhere shifts every position by one.
      await stashChange('newest\n', 'newest idea');

      await ui.press('d');
      await waitFor(() => {
        expect(ui.screen()).toContain('Drop stash@{0} (newer idea)?');
      });
      await ui.press('y');

      await waitFor(() => {
        expect(ui.screen()).toContain('The stash list has changed');
        expect(ui.screen()).toContain('Stashes (3)');
      });
      expect(await stashList()).toBe(
        'On main: newest idea\nOn main: newer idea\nOn main: older idea\n',
      );
    });
  });
});
