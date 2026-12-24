import { describe, expect, it } from '@jest/globals';
import { chmod, writeFile } from 'node:fs/promises';
import { writeFileSync } from 'node:fs';
import { createTempRepo } from './test/temp-repo.js';
import { providers, runModel, type Provider } from './models.js';

describe('model commands', () => {
  it('passes the configured version explicitly in the workspace', async () => {
    const repo = await createTempRepo();
    try {
      await writeFile(
        repo.dir + '/codex',
        '#!' +
          process.execPath +
          '\nconsole.log(JSON.stringify({type:"item.completed",item:{type:"agent_message",text:process.argv.slice(2).join(" ")}}))',
      );
      await chmod(repo.dir + '/codex', 0o755);
      await repo.write(
        'config.toml',
        'model = "gpt-6.1-sol"\n[profiles.work]\nmodel = "other"\n',
      );
      const [provider] = providers({ PATH: repo.dir, CODEX_HOME: repo.dir });
      expect(provider?.configuredModel).toBe('gpt-6.1-sol');
      const workspace = repo.dir;
      let answer = '';
      await runModel(
        provider!,
        provider!.configuredModel!,
        'hello',
        AbortSignal.timeout(3000),
        (text) => {
          answer = text;
        },
        workspace,
      );
      expect(answer).toContain('--model gpt-6.1-sol');
      expect(answer).toContain('workspace-write');
      expect(answer).toContain('--json');
    } finally {
      await repo.remove();
    }
  });

  it.each(['codex', 'claude'] as const)(
    'shows %s commentary before the command finishes',
    async (outputFormat) => {
      const repo = await createTempRepo();
      const message = (text: string) =>
        outputFormat === 'codex'
          ? { type: 'item.completed', item: { type: 'agent_message', text } }
          : {
              type: 'assistant',
              message: { content: [{ type: 'text', text }] },
            };
      const first = JSON.stringify(message('I will inspect the patch.')) + '\n';
      const final = JSON.stringify(message('The fix is ready.'));
      const ignored =
        JSON.stringify({
          type: 'item.completed',
          item: { type: 'command_execution', text: 'private tool output' },
        }) + '\n';
      const provider: Provider = {
        name: 'test',
        command: process.execPath,
        outputFormat,
        args: [
          '-e',
          `const fs = require('node:fs');
           process.stdout.write(${JSON.stringify(ignored + first.slice(0, 15))});
           setTimeout(() => process.stdout.write(${JSON.stringify(first.slice(15))}), 10);
           const timer = setInterval(() => {
             if (!fs.existsSync('received')) return;
             clearInterval(timer);
             process.stdout.write(${JSON.stringify(final)});
           }, 10);`,
        ],
      };
      const updates: string[] = [];
      try {
        const finalMessage = await runModel(
          provider,
          '',
          'fix the patch',
          AbortSignal.timeout(3000),
          (text) => {
            updates.push(text);
            // The child cannot send the final answer until commentary is visible.
            if (text === 'I will inspect the patch.')
              writeFileSync(repo.dir + '/received', 'yes');
          },
          repo.dir,
        );
        expect(updates[0]).toBe('I will inspect the patch.');
        expect(updates.at(-1)).toBe(
          'I will inspect the patch.\n\nThe fix is ready.',
        );
        expect(finalMessage).toBe('The fix is ready.');
      } finally {
        await repo.remove();
      }
    },
  );

  it('passes a prompt argument literally without shell expansion', async () => {
    const [provider] = providers({
      PATH: '',
      GIT_LIFT_MODEL: JSON.stringify([
        process.execPath,
        '-e',
        'console.log(process.argv[1])',
        '{prompt}',
      ]),
    });
    const input = 'explain "$(echo test)" and $PATH';
    let answer = '';
    await runModel(
      provider!,
      '',
      input,
      AbortSignal.timeout(3000),
      (text) => {
        answer = text;
      },
      process.cwd(),
    );
    expect(answer.trim()).toBe(input);
  });
  it.each([
    [
      'codex',
      {
        type: 'item.started',
        item: { type: 'command_execution', command: 'git status' },
      },
      'Running: git status',
    ],
    [
      'claude',
      {
        type: 'assistant',
        message: { content: [{ type: 'tool_use', name: 'Read' }] },
      },
      'Using tool: Read',
    ],
  ] as const)(
    'reports %s activity before the reply without adding it to the answer',
    async (outputFormat, event, expected) => {
      const repo = await createTempRepo();
      try {
        const final =
          outputFormat === 'codex'
            ? {
                type: 'item.completed',
                item: { type: 'agent_message', text: 'Done' },
              }
            : {
                type: 'assistant',
                message: { content: [{ type: 'text', text: 'Done' }] },
              };
        const provider: Provider = {
          name: 'test',
          command: process.execPath,
          outputFormat,
          args: [
            '-e',
            `const fs = require('node:fs');
          console.log(${JSON.stringify(JSON.stringify(event))});
          const timer = setInterval(() => {
            if (!fs.existsSync('activity-seen')) return;
            clearInterval(timer);
            console.log(${JSON.stringify(JSON.stringify(final))});
          }, 10);`,
          ],
        };
        let answer = '';
        const activity: string[] = [];
        await runModel(
          provider,
          '',
          'test',
          AbortSignal.timeout(3000),
          (text) => {
            answer = text;
          },
          repo.dir,
          undefined,
          (text) => {
            activity.push(text);
            writeFileSync(repo.dir + '/activity-seen', 'yes');
          },
        );
        expect(activity).toEqual([expected]);
        expect(answer).toBe('Done');
      } finally {
        await repo.remove();
      }
    },
  );
  it('reports a failing CLI’s stderr without terminal controls', async () => {
    const provider = {
      name: 'test',
      command: process.execPath,
      args: [
        '-e',
        'console.error("\\x1b[31mlogin required\\x1b[0m");process.exit(1)',
      ],
    };
    await expect(
      runModel(
        provider,
        '',
        'test',
        AbortSignal.timeout(3000),
        () => {},
        process.cwd(),
      ),
    ).rejects.toEqual(new Error('login required'));
  });
  it('cancels a running command as soon as the panel closes', async () => {
    const controller = new AbortController();
    const provider = {
      name: 'test',
      command: process.execPath,
      args: ['-e', 'console.log("ready");setInterval(()=>{},1000)'],
    };
    await expect(
      runModel(
        provider,
        '',
        'test',
        controller.signal,
        () => controller.abort(),
        process.cwd(),
      ),
    ).rejects.toThrow('cancelled');
  });
});
