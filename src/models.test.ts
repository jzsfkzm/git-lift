import { describe, expect, it } from '@jest/globals';
import { chmod, writeFile } from 'node:fs/promises';
import { createTempRepo } from './test/temp-repo.js';
import { providers, runModel } from './models.js';

describe('model commands', () => {
  it('passes the configured version explicitly in the workspace', async () => {
    const repo = await createTempRepo();
    try {
      await writeFile(
        repo.dir + '/codex',
        '#!' +
          process.execPath +
          '\nconsole.log(process.argv.slice(2).join(" "))',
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
    } finally {
      await repo.remove();
    }
  });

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
