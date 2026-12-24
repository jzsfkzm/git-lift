import { afterEach, describe, expect, it, jest } from '@jest/globals';
import { chmod, symlink } from 'node:fs/promises';
import { join } from 'node:path';
import { cleanup } from 'ink-testing-library';
import type { Repository } from './git/repository.js';
import { renderApp } from './test/render-app.js';
import { keys } from './test/render-ui.js';
import { createTempRepo, type TempRepo } from './test/temp-repo.js';
import { waitFor } from './test/wait-for.js';

describe('App', () => {
  let repo: TempRepo;

  afterEach(async () => {
    cleanup();
    await repo.remove();
  });

  async function createRepo() {
    repo = await createTempRepo();
    await repo.write('file.txt', 'one\n');
    await repo.commitAll('first commit');
  }

  const firstLine = (screen: string) => screen.split('\n')[0];
  const lastLine = (screen: string) => screen.split('\n').at(-1);

  it('shows the views as tabs, and the repository with its branch', async () => {
    await createRepo();

    const ui = await renderApp(repo);

    await waitFor(() => {
      const header = firstLine(ui.screen());
      expect(header).toContain(' 1 Branches  2 Staging  3 Stashes ');
      expect(header).toMatch(/ git-cli-test-\w+ on main$/);
    });
  });

  it('opens on the branches view and switches with the number keys', async () => {
    await createRepo();
    const ui = await renderApp(repo);
    await waitFor(() => {
      expect(ui.screen()).toContain('Branches (1)');
    });

    await ui.press('2');
    await waitFor(() => {
      expect(ui.screen()).toContain('Unstaged (0)');
      expect(ui.screen()).not.toContain('Branches (1)');
    });

    await ui.press('3');
    await waitFor(() => {
      expect(ui.screen()).toContain('Stashes (0)');
    });

    await ui.press('1');
    await waitFor(() => {
      expect(ui.screen()).toContain('Branches (1)');
    });
  });

  it('restores the staged file and diff offset after visiting branches', async () => {
    await createRepo();
    await repo.write('b.txt', 'short\n');
    await repo.write(
      'c.txt',
      Array.from({ length: 50 }, (_, i) => 'line ' + i).join('\n'),
    );
    await repo.git('add', 'b.txt', 'c.txt');
    await repo.write('pending.txt', 'pending\n');
    const ui = await renderApp(repo, 'staging');
    await waitFor(() => expect(ui.screen()).toContain('Staged (2)'));
    await ui.press(keys.tab, keys.down);
    await waitFor(() => expect(ui.pane('Diff')).toContain('+line 0'));
    await ui.press(keys.pageDown);
    await waitFor(() => expect(ui.pane('Diff')[0]).toMatch(/^\+line /));
    const patch = ui.pane('Diff');
    await ui.press('1');
    await waitFor(() => expect(ui.screen()).toContain('Branches (1)'));
    await repo.write('a.txt', 'earlier\n');
    await repo.git('add', 'a.txt');
    await ui.press('r');
    await waitFor(() =>
      expect(ui.screen()).toContain('Uncommitted changes (4)'),
    );
    await ui.press('2');
    await waitFor(() => {
      expect(ui.pane('Staged').at(-1)).toMatch(/^❯ .*c.txt$/);
      expect(ui.pane('Diff')).toEqual(patch);
    });
  });

  it('returns from staging to the same commit, focused pane and diff offset', async () => {
    await createRepo();
    await repo.write(
      'file.txt',
      Array.from({ length: 50 }, (_, i) => 'line ' + i).join('\n'),
    );
    await repo.commitAll('long patch');
    await repo.write('new.txt', 'pending\n');
    const ui = await renderApp(repo);
    await waitFor(() => expect(ui.pane('Diff')).toContain('+pending'));
    await ui.press(keys.right, keys.down);
    await waitFor(() => expect(ui.pane('Diff')).toContain('+line 0'));
    await ui.press(keys.right, keys.pageDown);
    await waitFor(() => expect(ui.pane('Diff')[0]).toMatch(/^\+line /));
    const patch = ui.pane('Diff');
    await ui.press('2');
    await waitFor(() => expect(ui.screen()).toContain('Unstaged (1)'));
    await ui.press(keys.space);
    await waitFor(() => expect(ui.screen()).toContain('Staged (1)'));
    await ui.press('1');
    await waitFor(() => expect(ui.pane('Diff')).toEqual(patch));
    await ui.press(keys.down);
    await waitFor(() => expect(ui.pane('Diff')[0]).toEqual(patch[1]));
  });

  it('remembers the chosen CLI and version and lets the user override it', async () => {
    await createRepo();
    await symlink(process.execPath, repo.dir + '/.git/claude');
    const ui = await renderApp(repo);
    await waitFor(() => expect(ui.pane('Diff')).toContain('+one'));
    const env = jest.replaceProperty(process, 'env', {
      ...process.env,
      PATH: repo.dir + '/.git',
      ANTHROPIC_MODEL: 'sonnet',
      GIT_LIFT_MODEL: '["custom"]',
    });
    try {
      await ui.press('/', keys.down, keys.enter);
      await waitFor(() => expect(ui.screen()).toContain('Claude Sonnet 4.6'));
      await ui.press(keys.down, keys.enter);
      await waitFor(() =>
        expect(ui.screen()).toContain('Ask Claude Sonnet 5.5'),
      );
      await ui.press(keys.escape, '/');
      await waitFor(() =>
        expect(ui.screen()).toContain('Ask Claude Sonnet 5.5:'),
      );
      await ui.type('my quiet draft');
      await ui.press(keys.tab);
      await waitFor(() => expect(ui.screen()).toContain('❯ Claude Sonnet 5.5'));
      await ui.press('m');
      await waitFor(() => expect(ui.screen()).toContain('Claude Haiku 4.5'));
      await ui.press(keys.end, keys.up, keys.enter);
      await waitFor(() =>
        expect(ui.screen()).toContain('Ask Claude Haiku 4.5'),
      );
      await waitFor(() => expect(ui.screen()).toContain('my quiet draft'));
      await ui.press(keys.escape, '/');
      await waitFor(() =>
        expect(ui.screen()).toContain('Ask Claude Haiku 4.5:'),
      );
    } finally {
      env.restore();
    }
  });

  it('persists and switches conversation threads for a repository', async () => {
    await createRepo();
    const env = jest.replaceProperty(process, 'env', {
      ...process.env,
      GIT_LIFT_MODEL: JSON.stringify([
        process.execPath,
        '-e',
        "console.log('model reply')",
      ]),
    });
    try {
      const options = {
        modelPreferences: join(repo.dir, 'settings', 'models.json'),
      };
      const ui = await renderApp(repo, 'staging', options);
      await waitFor(() =>
        expect(ui.pane('Diff')).toContain(
          'Nothing to commit, working tree clean',
        ),
      );
      await ui.press('/');
      await waitFor(() => expect(ui.screen()).toContain('Ask a model'));
      await ui.press(keys.enter);
      await ui.type('first topic');
      await ui.press(keys.enter);
      await waitFor(() => expect(ui.screen()).toContain('model reply'));
      await waitFor(() => expect(ui.screen()).toContain('ctrl+t threads'));
      await ui.press('\u0014');
      await waitFor(() =>
        expect(ui.screen()).toContain('Conversation threads'),
      );
      expect(ui.screen()).toContain('first topic');
      await ui.press(keys.enter);
      await ui.type('second topic');
      await ui.press(keys.enter);
      await waitFor(() => expect(ui.screen()).toContain('model reply'));
      await waitFor(() => expect(ui.screen()).toContain('ctrl+t threads'));
      await ui.press(keys.escape);
      await waitFor(() => expect(ui.screen()).not.toContain('Ask a model'));
      await ui.press('/');
      await waitFor(() => expect(ui.screen()).toContain('ctrl+t threads'));
      await ui.press('\u0014');
      await waitFor(() =>
        expect(ui.screen()).toContain('Conversation threads'),
      );
      expect(ui.screen()).toContain('first topic');
      expect(ui.screen()).toContain('second topic');
      await ui.press(keys.down, keys.down, keys.enter);
      await waitFor(() => expect(ui.screen()).toContain('first topic'));
      expect(ui.screen()).toContain('model reply');
    } finally {
      env.restore();
    }
  });

  it('opens a saved thread at its latest message', async () => {
    await createRepo();
    const env = jest.replaceProperty(process, 'env', {
      ...process.env,
      GIT_LIFT_MODEL: JSON.stringify([
        process.execPath,
        '-e',
        "console.log('oldest line\\n' + 'middle line\\n'.repeat(60) + 'latest line')",
      ]),
    });
    try {
      const ui = await renderApp(repo, 'staging', {
        modelPreferences: join(repo.dir, 'settings', 'models.json'),
      });
      await waitFor(() =>
        expect(ui.pane('Diff')).toContain(
          'Nothing to commit, working tree clean',
        ),
      );
      await ui.press('/');
      await waitFor(() => expect(ui.screen()).toContain('Ask a model'));
      await ui.press(keys.enter);
      await ui.type('long thread');
      await ui.press(keys.enter);
      await waitFor(() => expect(ui.screen()).toContain('oldest line'));
      await waitFor(() => expect(ui.screen()).toContain('ctrl+t threads'));
      await ui.press('\u0014');
      await waitFor(() =>
        expect(ui.screen()).toContain('Conversation threads'),
      );
      await ui.press(keys.down, keys.enter);
      await waitFor(() => expect(ui.screen()).toContain('latest line'));
      expect(ui.screen()).not.toContain('oldest line');
      await ui.press(keys.up);
      await ui.press('\u0014');
      await waitFor(() =>
        expect(ui.screen()).toContain('Conversation threads'),
      );
      await ui.press(keys.down, keys.enter);
      await waitFor(() => expect(ui.screen()).toContain('latest line'));
    } finally {
      env.restore();
    }
  });

  it('reviews a split plan before committing and allows exclusions', async () => {
    await createRepo();
    await repo.write('first', 'one');
    await repo.write('second', 'two');
    const ui = await renderApp(repo, 'staging');
    await waitFor(() => expect(ui.screen()).toContain('Unstaged (2)'));
    await waitFor(() => expect(ui.pane('Diff')).toContain('+one'));
    const env = jest.replaceProperty(process, 'env', {
      ...process.env,
      GIT_LIFT_MODEL: JSON.stringify([
        process.execPath,
        '-e',
        "console.log(JSON.stringify({commits:[{commit:'feat: first',paths:['first']},{commit:'fix: second',paths:['second']}]}))",
      ]),
    });
    try {
      await ui.press('/');
      await waitFor(() => expect(ui.screen()).toContain('Ask a model'));
      await ui.press(keys.enter);
      await ui.type('split into commits');
      await ui.press(keys.enter);
      await waitFor(() => expect(ui.screen()).toContain('Review commits'));
      expect(await repo.git('status', '--short')).toBe('?? first\n?? second\n');
      await ui.press('x');
      await waitFor(() => expect(ui.screen()).toContain('Commit 1/1'));
      await ui.press(keys.enter);
      await waitFor(() =>
        expect(ui.screen()).toContain('1 of 1 commits created'),
      );
      expect(await repo.git('log', '-1', '--format=%s')).toBe('fix: second\n');
      await waitFor(() => expect(ui.screen()).toContain('pgup/pgdn scroll'));
      expect(await repo.git('status', '--short')).toBe('?? first\n');
    } finally {
      env.restore();
    }
  });

  it('reviews a model plan splitting adjacent lines of one file into commits', async () => {
    await createRepo();
    await repo.write('file.txt', 'one\nalpha\nbeta\n');
    const diff = (await repo.git('diff', '--', 'file.txt')).split('\n');
    const alpha = diff.indexOf('+alpha') + 1;
    const beta = diff.indexOf('+beta') + 1;
    const proposal = {
      commits: [
        {
          commit: 'feat: alpha',
          lines: [{ path: 'file.txt', ranges: [[alpha, alpha]] }],
        },
        {
          commit: 'feat: beta',
          lines: [{ path: 'file.txt', ranges: [[beta, beta]] }],
        },
      ],
    };
    const env = jest.replaceProperty(process, 'env', {
      ...process.env,
      GIT_LIFT_MODEL: JSON.stringify([
        process.execPath,
        '-e',
        `console.log(${JSON.stringify(JSON.stringify(proposal))})`,
      ]),
    });
    try {
      const ui = await renderApp(repo, 'staging');
      await waitFor(() => expect(ui.pane('Diff')).toContain('+alpha'));
      await ui.press('/', keys.enter);
      await waitFor(() => expect(ui.screen()).toContain('Ask Custom'));
      await ui.type('split changes into commits');
      await ui.press(keys.enter);
      await waitFor(() => expect(ui.screen()).toContain('Review commits'));
      expect(await repo.git('status', '--short')).toBe(' M file.txt\n');
      await ui.press(keys.enter);
      await waitFor(() =>
        expect(ui.screen()).toContain('2 of 2 commits created'),
      );
      await waitFor(() => expect(ui.screen()).toContain('ctrl+t threads'));
      expect(await repo.git('show', 'HEAD~:file.txt')).toBe('one\nalpha\n');
      expect(await repo.git('show', 'HEAD:file.txt')).toBe(
        'one\nalpha\nbeta\n',
      );
      expect(await repo.git('status', '--short')).toBe('');
    } finally {
      env.restore();
    }
  });

  it('reviews and executes a split plan after streamed agent commentary', async () => {
    await createRepo();
    await repo.write('first', 'one');
    await repo.write('second', 'two');
    await repo.write(
      '.git/bin/codex',
      `#!${process.execPath}\n` +
        `console.log(JSON.stringify({type:'item.completed',item:{type:'agent_message',text:'I will separate these changes.'}}));\n` +
        `console.log(JSON.stringify({type:'item.completed',item:{type:'agent_message',text:JSON.stringify({commits:[{commit:'feat: first',paths:['first']},{commit:'fix: second',paths:['second']}]})}}));\n`,
    );
    await chmod(join(repo.dir, '.git/bin/codex'), 0o755);
    await repo.write(
      '.git/preferences.json',
      JSON.stringify({ name: 'Codex', models: { Codex: 'gpt-6.1-test' } }),
    );
    const env = jest.replaceProperty(process, 'env', {
      ...process.env,
      PATH: join(repo.dir, '.git/bin') + ':' + process.env.PATH,
      GIT_LIFT_MODEL: '',
    });
    try {
      const ui = await renderApp(repo, 'staging', {
        modelPreferences: join(repo.dir, '.git/preferences.json'),
      });
      await waitFor(() => expect(ui.screen()).toContain('Unstaged (2)'));
      await waitFor(() => expect(ui.pane('Diff')).toContain('+one'));
      await ui.press('/');
      await waitFor(() => expect(ui.screen()).toContain('Ask Codex'));
      await ui.type('split into commits');
      await ui.press(keys.enter);
      await waitFor(() => expect(ui.screen()).toContain('Review commits'));
      expect(await repo.git('status', '--short')).toBe('?? first\n?? second\n');
      await ui.press(keys.enter);
      await waitFor(() =>
        expect(ui.screen()).toContain('2 of 2 commits created'),
      );
      await waitFor(() => expect(ui.screen()).toContain('ctrl+t threads'));
      expect(await repo.git('log', '-2', '--format=%s')).toBe(
        'fix: second\nfeat: first\n',
      );
      expect(await repo.git('status', '--short')).toBe('');
    } finally {
      env.restore();
    }
  });

  it('commits a workspace CLI edit without another confirmation', async () => {
    await createRepo();
    await repo.write('other', 'unrelated');
    const ui = await renderApp(repo, 'staging');
    await waitFor(() => expect(ui.pane('Diff')).toContain('+unrelated'));
    const env = jest.replaceProperty(process, 'env', {
      ...process.env,
      GIT_LIFT_MODEL: JSON.stringify([
        process.execPath,
        '-e',
        "require('fs').writeFileSync('file.txt','edited');console.log(JSON.stringify({commit:'fix: edit file',paths:['file.txt']}))",
      ]),
    });
    try {
      await ui.press('/');
      await waitFor(() => expect(ui.screen()).toContain('Ask a model'));
      await ui.press(keys.enter);
      await ui.type('edit and commit');
      await ui.press(keys.enter);
      await waitFor(() =>
        expect(ui.screen()).toContain('Committed: fix: edit file'),
      );
      expect(await repo.git('log', '-1', '--format=%s')).toContain(
        'fix: edit file',
      );
      expect(await repo.git('status', '--short')).toBe('?? other\n');
    } finally {
      env.restore();
    }
  });

  it('distinguishes the selected branch from the checkout in model requests', async () => {
    await createRepo();
    await repo.git('switch', '-c', 'topic');
    await repo.write('file.txt', 'topic work');
    await repo.commitAll('topic work');
    await repo.git('switch', 'main');
    const ui = await renderApp(repo);
    await waitFor(() => expect(ui.pane('Diff')).toContain('+one'));
    await ui.press(keys.up);
    await waitFor(() => expect(ui.pane('Diff')).toContain('+topic work'));
    const env = jest.replaceProperty(process, 'env', {
      ...process.env,
      GIT_LIFT_MODEL: JSON.stringify([
        process.execPath,
        '-e',
        "const s=require('fs').readFileSync(0,'utf8');const selection=JSON.parse(s.split('Git Lift selection: ')[1].split('\\n')[0]);console.log([selection.view,selection.checkout.head,selection.selectedBranch].join(' / '))",
      ]),
    });
    try {
      await ui.press('/', keys.enter);
      await ui.type('lets rebase topic to main');
      await ui.press(keys.enter);
      await waitFor(() =>
        expect(ui.screen()).toContain('branches / main / topic'),
      );
    } finally {
      env.restore();
    }
  });

  it('queues follow-ups and interrupts the current answer', async () => {
    await createRepo();
    const env = jest.replaceProperty(process, 'env', {
      ...process.env,
      GIT_LIFT_MODEL: JSON.stringify([
        process.execPath,
        '-e',
        "const s=require('fs').readFileSync(0,'utf8');const q=s.split('\\nQuestion: ').at(-1);const ok=q==='urgent'?s.includes('Question: first')&&s.includes('[Interrupted]'):q==='queued'?s.includes('Question: first')&&s.includes('Answer: answered urgent'):true;setTimeout(()=>console.log((ok?'answered ':'missing history ')+q),800)",
      ]),
    });
    try {
      const ui = await renderApp(repo);
      await waitFor(() => expect(ui.pane('Diff')).toContain('+one'));
      await ui.press('/');
      await waitFor(() => expect(ui.screen()).toContain('Ask a model'));
      await ui.press(keys.enter);
      await waitFor(() => expect(ui.screen()).toContain('Ask Custom'));
      await ui.type('first');
      await ui.press(keys.enter);
      await waitFor(() => expect(ui.screen()).toContain('Waiting for model'));
      await ui.type('queued');
      await ui.press(keys.enter);
      await waitFor(() => expect(ui.screen()).toContain('queued (1)'));
      await ui.type('urgent');
      await ui.press('\u001b[13;5u');
      await waitFor(
        () => expect(ui.screen()).toContain('answered urgent'),
        5000,
      );
      await waitFor(() => expect(ui.screen()).toContain('queued'), 5000);
      await waitFor(
        () => expect(ui.screen()).toContain('answered queued'),
        5000,
      );
    } finally {
      env.restore();
    }
  });

  it('shows queued follow-ups and removes one without losing the draft', async () => {
    await createRepo();
    const env = jest.replaceProperty(process, 'env', {
      ...process.env,
      GIT_LIFT_MODEL: JSON.stringify([
        process.execPath,
        '-e',
        "const s=require('fs').readFileSync(0,'utf8');const q=s.split('\\nQuestion: ').at(-1);setTimeout(()=>console.log('answered '+q),1500)",
      ]),
    });
    try {
      const ui = await renderApp(repo);
      await waitFor(() => expect(ui.pane('Diff')).toContain('+one'));
      await ui.press('/', keys.enter);
      await waitFor(() => expect(ui.screen()).toContain('Ask Custom'));
      await ui.type('first');
      await ui.press(keys.enter);
      await waitFor(() => expect(ui.screen()).toContain('Waiting for model'));
      await ui.type('remove this');
      await ui.press(keys.enter);
      await ui.type('keep this');
      await ui.press(keys.enter);
      await waitFor(() => expect(ui.screen()).toContain('queued (2)'));
      await ui.type('draft');
      await ui.press('\u000f');
      await waitFor(() => expect(ui.screen()).toContain('Queued follow-ups'));
      expect(ui.screen()).toContain('remove this');
      expect(ui.screen()).toContain('keep this');
      await ui.press('d');
      await waitFor(() => expect(ui.screen()).not.toContain('remove this'));
      await ui.press(keys.escape);
      await waitFor(() => expect(ui.screen()).toContain('draft'));
      await waitFor(
        () => expect(ui.screen()).toContain('answered keep this'),
        6000,
      );
      expect(ui.screen()).not.toContain('answered remove this');
    } finally {
      env.restore();
    }
  });

  it('grows a boxed draft and wraps the whole submitted question', async () => {
    await createRepo();
    const env = jest.replaceProperty(process, 'env', {
      ...process.env,
      GIT_LIFT_MODEL: JSON.stringify([
        process.execPath,
        '-e',
        "setTimeout(() => console.log('I will explain the selected changes.'), 400); setTimeout(() => console.log('received'), 1200)",
      ]),
    });
    try {
      const ui = await renderApp(repo, undefined, { columns: 60 });
      await waitFor(() => expect(ui.pane('Diff')).toContain('+one'));
      await ui.press('/', keys.enter);
      await waitFor(() => expect(ui.screen()).toContain('Ask Custom'));
      expect(ui.screen()).toContain('╭─ Ask Custom');
      const initialRows = ui.pane('Ask Custom').length;
      const question =
        'Please explain these changes in detail. '.repeat(3) +
        'END OF QUESTION';
      await ui.type(question);
      await waitFor(() => {
        expect(ui.pane('Ask Custom').length).toBeGreaterThan(initialRows);
        expect(ui.pane('Ask Custom').join(' ').replace(/\s+/g, ' ')).toContain(
          'END OF QUESTION',
        );
      });
      await ui.press(keys.enter);
      await waitFor(() => {
        expect(ui.pane('Custom')).toContain('Waiting for model... 0:00');
        expect(ui.screen()).not.toContain('Working...');
      });
      await waitFor(() => {
        expect(ui.pane('Custom')).toContain(
          'I will explain the selected changes.',
        );
        expect(ui.pane('Custom').join('\n')).toMatch(/Working\.\.\. \d+:\d{2}/);
        expect(ui.screen().match(/Working\.\.\./g)).toHaveLength(1);
      });
      await waitFor(() => {
        expect(ui.screen()).not.toContain('Working...');
        const conversation = ui.pane('Custom').join('\n');
        expect(conversation).toContain('You:');
        expect(conversation.replace(/\s+/g, ' ')).toContain(question);
        expect(conversation).toContain('received');
      });
    } finally {
      env.restore();
    }
  });

  it('asks a CLI about just the selected patch and restores the file after follow-up', async () => {
    await createRepo();
    await repo.write('file.txt', 'private other file\n');
    await repo.write('new.txt', 'selected content\n');
    const ui = await renderApp(repo, 'staging');
    await waitFor(() => expect(ui.screen()).toContain('Unstaged (2)'));
    await ui.press(keys.down);
    await waitFor(() => expect(ui.pane('Diff')).toContain('+selected content'));
    const env = jest.replaceProperty(process, 'env', {
      ...process.env,
      GIT_LIFT_MODEL: JSON.stringify([
        process.execPath,
        '-e',
        "const s=require('fs').readFileSync(0,'utf8'); console.log(s.includes('private other file') ? 'wrong patch' : s.includes('Answer: first response') ? 'second response\\n' + 'line\\n'.repeat(30) + 'last line' : s.includes('+selected content') && s.includes('Question: explain') ? 'first response' : 'missing context')",
      ]),
    });
    try {
      await ui.press('/');
      await waitFor(() => expect(ui.screen()).toContain('Ask a model'));
      await ui.press(keys.enter);
      await ui.type('explain');
      await ui.press(keys.enter);
      await waitFor(() => expect(ui.screen()).toContain('first response'));
      await waitFor(() => expect(ui.screen()).toContain('pgup/pgdn scroll'));
      await new Promise((resolve) => setTimeout(resolve, 50));
      await ui.type('why');
      await waitFor(() => expect(ui.pane('Ask Custom')).toContain('why'));
      await ui.press(keys.enter);
      await waitFor(() => expect(ui.screen()).toContain('second response'));
      await waitFor(() => expect(ui.screen()).toContain('pgup/pgdn scroll'));
      await new Promise((resolve) => setTimeout(resolve, 50));
      await ui.type('quick');
      await ui.press(keys.pageDown);
      await ui.press(keys.pageDown);
      await waitFor(() => {
        expect(ui.pane('Custom')).toContain('last line');
        expect(ui.pane('Ask Custom')).toContain('quick');
      });
      await ui.press(keys.escape);
      await waitFor(() => {
        expect(ui.screen()).not.toContain('second response');
        expect(ui.screen()).not.toContain('Ask Custom');
      });
      await waitFor(() =>
        expect(ui.pane('Diff')).toContain('+selected content'),
      );
      await ui.press('/');
      await waitFor(() => expect(ui.screen()).toContain('Ask Custom'));
      await ui.press(keys.tab);
      await waitFor(() => expect(ui.screen()).toContain('Ask a model'));
      await ui.press('q');
      await waitFor(() => expect(ui.screen()).not.toContain('Ask a model'));
      await waitFor(() =>
        expect(ui.pane('Diff')).toContain('+selected content'),
      );
    } finally {
      env.restore();
    }
  });

  it('shows the keys of the view that is open, and the ones that always work', async () => {
    await createRepo();
    const ui = await renderApp(repo);
    await waitFor(() =>
      expect(lastLine(ui.screen())).toMatch(
        /^ ←\/→ pane · .*J\/K scroll · r reload · esc quit$/,
      ),
    );

    await ui.press('3');

    await waitFor(() => {
      expect(lastLine(ui.screen())).toMatch(
        /^ s stash · .*\s+\/ ask · J\/K scroll/,
      );
      expect(lastLine(ui.screen())).not.toContain('x matrix');
    });
  });

  it('only quits after escape and confirmation', async () => {
    await createRepo();
    const ui = await renderApp(repo);
    await ui.press('q');
    expect(ui.screen()).not.toContain('Quit Git Lift?');
    await ui.press(keys.escape);
    await waitFor(() => expect(ui.screen()).toContain('Quit Git Lift?'));
    await ui.press('y');
    await waitFor(() => expect(ui.screen()).not.toContain('Quit Git Lift?'));
    await ui.press('3');
    await waitFor(() => expect(ui.screen()).toContain('Stashes'));
    await ui.press(keys.escape);
    await waitFor(() => expect(ui.screen()).toContain('Quit Git Lift?'));
    await ui.press(keys.escape);
    await waitFor(() => expect(ui.stdin.listenerCount('readable')).toBe(0));
  });

  it('opens the animation with x and returns to the same selection with escape', async () => {
    await createRepo();
    await repo.write('another.txt', 'another\n');
    await repo.write('other.txt', 'new content\n');
    const ui = await renderApp(repo, 'staging', { rows: 12, columns: 100 });
    await waitFor(() => expect(ui.screen()).toContain('Unstaged (2)'));
    await ui.press(keys.down);
    await waitFor(() =>
      expect(ui.pane('Unstaged')[1]).toContain('❯ ? other.txt'),
    );
    await ui.press('x');
    await waitFor(() => {
      expect(ui.screen()).not.toContain('Unstaged');
      expect(ui.screen().split('\n')).toHaveLength(12);
    });
    const first = ui.screen();
    await waitFor(() => expect(ui.screen()).not.toBe(first));
    await ui.press('1');
    expect(ui.screen()).not.toContain('Branches');
    await ui.press(keys.escape);
    await waitFor(() =>
      expect(ui.pane('Unstaged')[1]).toContain('❯ ? other.txt'),
    );
    expect(await repo.git('status', '--short')).toContain('?? other.txt');
  });

  it('fills the terminal, whatever its height', async () => {
    await createRepo();

    for (const rows of [12, 30]) {
      const ui = await renderApp(repo, 'staging', { rows });

      await waitFor(() => {
        const lines = ui.screen().split('\n');
        expect(lines).toHaveLength(rows);
        expect(lines.every((line) => line.length <= 100)).toBe(true);
      });
      ui.unmount();
    }
  });

  it('says so in the header when there are no commits yet', async () => {
    repo = await createTempRepo();

    const ui = await renderApp(repo);

    await waitFor(() => {
      expect(firstLine(ui.screen())).toContain('on main (no commits yet)');
    });
  });

  it('picks up changes made elsewhere with r', async () => {
    await createRepo();
    const ui = await renderApp(repo, 'staging');
    await waitFor(() => {
      expect(ui.screen()).toContain('Unstaged (0)');
    });
    await repo.write('later.txt', '');
    await repo.git('switch', '--quiet', '--create', 'elsewhere');

    await ui.press('r');

    await waitFor(() => {
      expect(ui.pane('Unstaged')).toEqual(['❯ ? later.txt']);
      expect(firstLine(ui.screen())).toContain('on elsewhere');
    });
  });

  it('shows why the status could not be read', async () => {
    await createRepo();

    const ui = await renderApp(repo, 'staging', {
      overrides: {
        getStatus: () => Promise.reject(new Error('index file corrupt')),
      },
    });

    await waitFor(() => {
      expect(ui.screen()).toContain('index file corrupt');
    });
  });

  it('keeps a long failure to its first lines', async () => {
    await createRepo();
    await repo.write('file.txt', 'two\n');
    const stage = jest
      .fn<Repository['stage']>()
      .mockRejectedValue(
        new Error('line one\n\tline two\n\nline three\nline four\nline five'),
      );
    const ui = await renderApp(repo, 'staging', { overrides: { stage } });
    await waitFor(() => {
      expect(ui.pane('Unstaged')).toEqual(['❯ M file.txt']);
    });

    await ui.press(' ');

    await waitFor(() => {
      expect(ui.screen().split('\n').slice(-4, -1)).toEqual([
        ' line one',
        '   line two',
        ' line three …',
      ]);
    });
    expect(ui.screen().split('\n')).toHaveLength(30);
  });

  it('clears the outcome of an operation on the next reload', async () => {
    await createRepo();
    await repo.write('file.txt', 'two\n');
    const ui = await renderApp(repo, 'staging');
    await waitFor(() => {
      expect(ui.pane('Unstaged')).toEqual(['❯ M file.txt']);
    });
    await ui.press('c');
    await waitFor(() => {
      expect(ui.screen()).toContain('Nothing is staged to commit');
    });

    await ui.press('r');

    await waitFor(() => {
      expect(ui.screen()).not.toContain('Nothing is staged to commit');
    });
  });

  describe('asking the remotes which branches they still have', () => {
    it('happens once, and again with r', async () => {
      await createRepo();
      await repo.write('file.txt', 'two\n');
      const getStaleBranches = jest
        .fn<Repository['getStaleBranches']>()
        .mockResolvedValue({ stale: [], failed: [] });
      const ui = await renderApp(repo, 'staging', {
        overrides: { getStaleBranches },
      });
      await waitFor(() => {
        expect(ui.pane('Unstaged')).toEqual(['❯ M file.txt']);
      });

      // Neither an operation nor another view is a reason to ask again.
      await ui.press(' ');
      await waitFor(() => {
        expect(ui.pane('Staged')).toEqual(['❯ M file.txt']);
      });
      await ui.press('1');
      await waitFor(() => {
        expect(ui.screen()).toContain('Branches (1)');
      });
      expect(getStaleBranches).toHaveBeenCalledTimes(1);

      await ui.press('r');

      expect(getStaleBranches).toHaveBeenCalledTimes(2);
    });

    it('stops when the app goes away', async () => {
      await createRepo();
      let signal: AbortSignal | undefined;
      const ui = await renderApp(repo, 'branches', {
        overrides: {
          getStaleBranches: (options) => {
            signal = options?.signal;
            // A remote that never answers.
            return new Promise(() => {});
          },
        },
      });
      await waitFor(() => {
        expect(signal?.aborted).toBe(false);
      });

      ui.unmount();

      expect(signal?.aborted).toBe(true);
    });

    it('says what went wrong when it fails altogether', async () => {
      await createRepo();

      const ui = await renderApp(repo, 'branches', {
        overrides: {
          getStaleBranches: () => Promise.reject(new Error('index is locked')),
        },
      });

      await waitFor(() => {
        expect(ui.screen()).toContain('index is locked');
      });
    });
  });
});
