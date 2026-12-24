import { execFile, spawn } from 'node:child_process';
import { claudeUsage, type ModelUsage } from './model-usage.js';
import {
  accessSync,
  constants,
  mkdirSync,
  readFileSync,
  writeFileSync,
  statSync,
} from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { dirname, delimiter, join, resolve } from 'node:path';
import { promisify, stripVTControlCharacters } from 'node:util';

export type Provider = {
  name: string;
  command: string;
  args: string[];
  configuredModel?: string;
  modelFlag?: string;
  needsModel?: boolean;
  outputFormat?: 'codex' | 'claude';
};

const presets: Provider[] = [
  {
    name: 'Claude',
    args: [
      '-p',
      '--output-format',
      'stream-json',
      '--verbose',
      '--no-session-persistence',
      '--permission-mode',
      'acceptEdits',
      '--tools',
      'Read,Glob,Grep,Edit,Write',
    ],
    command: 'claude',
    outputFormat: 'claude',
    modelFlag: '--model',
  },
  {
    name: 'Codex',
    args: ['exec', '--ephemeral', '--sandbox', 'workspace-write', '--json'],
    command: 'codex',
    outputFormat: 'codex',
    modelFlag: '--model',
  },
  {
    name: 'Gemini',
    args: [
      '--approval-mode',
      'auto_edit',
      '-p',
      'Follow the request on stdin.',
    ],
    command: 'gemini',
    modelFlag: '--model',
  },
  { name: 'Ollama', command: 'ollama', args: ['run'], needsModel: true },
  { name: 'LLM', command: 'llm', args: [], modelFlag: '-m' },
];

// Only use a concrete configured ID. Routing aliases can resolve differently
// by account or request, so the picker asks for a version in that case.
function configuredModel(
  name: string,
  env: NodeJS.ProcessEnv,
): string | undefined {
  const home = env.HOME ?? homedir();
  try {
    if (name === 'Codex') {
      const config = readFileSync(
        join(env.CODEX_HOME ?? join(home, '.codex'), 'config.toml'),
        'utf8',
      );
      const root = config.split(/^\s*\[/m, 1)[0] ?? '';
      const id = root.match(/^\s*model\s*=\s*["']([^"']+)["']/m)?.[1];
      return id && /\d/.test(id) ? id : undefined;
    }
    if (name === 'Claude') {
      const config: unknown = env.ANTHROPIC_MODEL
        ? { model: env.ANTHROPIC_MODEL }
        : JSON.parse(
            readFileSync(
              join(
                env.CLAUDE_CONFIG_DIR ?? join(home, '.claude'),
                'settings.json',
              ),
              'utf8',
            ),
          );
      if (
        config &&
        typeof config === 'object' &&
        'model' in config &&
        typeof config.model === 'string'
      ) {
        const id = config.model;
        return /^claude-\w+-\d/.test(id) ? id : undefined;
      }
    }
    if (name === 'Gemini') {
      const config: unknown = env.GEMINI_MODEL
        ? { model: { name: env.GEMINI_MODEL } }
        : JSON.parse(
            readFileSync(join(home, '.gemini', 'settings.json'), 'utf8'),
          );
      if (
        config &&
        typeof config === 'object' &&
        'model' in config &&
        config.model &&
        typeof config.model === 'object' &&
        'name' in config.model &&
        typeof config.model.name === 'string' &&
        /^gemini-\d/.test(config.model.name)
      )
        return config.model.name;
    }
  } catch {
    // Missing or unreadable preferences still allow explicit selection.
  }
  return undefined;
}

export function providers(env = process.env): Provider[] {
  const found: Provider[] = [];
  const customModel = env.GIT_LIFT_MODEL;
  if (customModel) {
    const argv: unknown = JSON.parse(customModel);
    if (
      !Array.isArray(argv) ||
      !argv.length ||
      !argv.every((arg: unknown) => typeof arg === 'string') ||
      !argv[0]
    ) {
      throw new Error(
        'GIT_LIFT_MODEL must be a JSON array like ["my-cli","--print"]',
      );
    }
    const [command, ...args] = argv as [string, ...string[]];
    found.push({
      name: 'Custom · ' + command,
      command,
      args,
      needsModel: args.includes('{model}'),
    });
  }
  for (const preset of presets) {
    for (const dir of (env.PATH ?? '').split(delimiter)) {
      if (!dir) continue;
      const command = resolve(dir, preset.command);
      try {
        accessSync(command, constants.X_OK);
        if (!statSync(command).isFile()) continue;
        found.push({
          ...preset,
          command,
          configuredModel: configuredModel(preset.name, env),
        });
        break;
      } catch {
        // Not installed in this PATH entry.
      }
    }
  }
  return found;
}

export function cleanOutput(text: string) {
  return stripVTControlCharacters(text)
    .replaceAll('\r', '')
    .replace(/[^\S\n\t ]/gu, ' ')
    .replace(/\p{Cc}/gu, (c) => (c === '\n' || c === '\t' ? c : ''));
}

// Read only assistant messages. Tool results and reasoning are not replies.
function streamedText(line: string, format: Provider['outputFormat']): string {
  const event: unknown = JSON.parse(line);
  if (!event || typeof event !== 'object' || !('type' in event)) return '';
  if (
    format === 'codex' &&
    event.type === 'item.completed' &&
    'item' in event
  ) {
    const item = event.item;
    if (
      item &&
      typeof item === 'object' &&
      'type' in item &&
      item.type === 'agent_message' &&
      'text' in item &&
      typeof item.text === 'string'
    )
      return item.text;
  }
  if (format === 'claude' && event.type === 'assistant' && 'message' in event) {
    const message = event.message;
    if (
      message &&
      typeof message === 'object' &&
      'content' in message &&
      Array.isArray(message.content)
    )
      return message.content
        .flatMap((block: unknown) =>
          block &&
          typeof block === 'object' &&
          'type' in block &&
          block.type === 'text' &&
          'text' in block &&
          typeof block.text === 'string'
            ? [block.text]
            : [],
        )
        .join('\n');
  }
  return '';
}

// Activity is display-only: it must never become part of the model's reply.
function streamedActivity(
  event: unknown,
  format: Provider['outputFormat'],
): string {
  if (!event || typeof event !== 'object' || !('type' in event)) return '';
  if (format === 'codex' && event.type === 'item.started' && 'item' in event) {
    const item = event.item;
    if (!item || typeof item !== 'object' || !('type' in item)) return '';
    if (item.type === 'command_execution') {
      const command =
        'command' in item && typeof item.command === 'string'
          ? item.command
          : '';
      return command ? 'Running: ' + command : 'Running a command';
    }
    if (item.type === 'file_change') return 'Changing files';
    if (item.type === 'mcp_tool_call') {
      const tool =
        'tool' in item && typeof item.tool === 'string' ? item.tool : '';
      return tool ? 'Using tool: ' + tool : 'Using a tool';
    }
    if (item.type === 'web_search') return 'Searching the web';
  }
  if (format === 'claude' && event.type === 'assistant' && 'message' in event) {
    const message = event.message;
    if (
      !message ||
      typeof message !== 'object' ||
      !('content' in message) ||
      !Array.isArray(message.content)
    )
      return '';
    const tool = (message.content as unknown[]).find(
      (block: unknown) =>
        block &&
        typeof block === 'object' &&
        'type' in block &&
        block.type === 'tool_use',
    );
    if (
      tool &&
      typeof tool === 'object' &&
      'name' in tool &&
      typeof tool.name === 'string'
    )
      return 'Using tool: ' + tool.name;
  }
  return '';
}

export async function runModel(
  provider: Provider,
  model: string,
  input: string,
  signal: AbortSignal,
  update: (text: string) => void,
  workspace: string,
  updateUsage?: (usage: ModelUsage) => void,
  updateActivity?: (activity: string) => void,
) {
  signal.throwIfAborted();
  const template = provider.args;
  const args = template.map((arg) => (arg === '{model}' ? model : arg));
  if (model && !template.includes('{model}'))
    args.push(...(provider.modelFlag ? [provider.modelFlag] : []), model);
  const cwd = workspace;
  let finalMessage = '';
  await new Promise<void>((done, fail: (error: Error) => void) => {
    const child = spawn(
      provider.command,
      args.map((arg) => (arg === '{prompt}' ? input : arg)),
      {
        cwd,
        detached: true,
        env: { ...process.env, PWD: cwd, NO_COLOR: '1' },
        stdio: 'pipe',
      },
    );
    let output = '';
    let error = '';
    let pending = '';
    function receive(chunk: string) {
      if (!provider.outputFormat) {
        output += chunk;
        finalMessage = output;
      } else {
        pending += chunk;
        let newline: number;
        while ((newline = pending.indexOf('\n')) !== -1) {
          const line = pending.slice(0, newline);
          pending = pending.slice(newline + 1);
          if (!line.trim()) continue;
          if (updateActivity) {
            try {
              const activity = streamedActivity(
                JSON.parse(line),
                provider.outputFormat,
              );
              if (activity)
                updateActivity(
                  cleanOutput(activity).replace(/\s+/g, ' ').slice(0, 200),
                );
            } catch {
              // Malformed events are handled by the stream parser below.
            }
          }
          if (provider.outputFormat === 'claude' && updateUsage) {
            try {
              const usage = claudeUsage(JSON.parse(line));
              if (usage) updateUsage(usage);
            } catch {
              // Ignore malformed stream events.
            }
          }
          const text = streamedText(line, provider.outputFormat);
          if (text) {
            finalMessage = text;
            output += (output ? '\n\n' : '') + text;
          }
        }
      }
      if (output.length > 256000 || pending.length > 256000) {
        throw new Error('Model response exceeded 256,000 characters');
      }
      if (output) update(cleanOutput(output));
    }
    function stop() {
      if (child.pid) {
        try {
          process.kill(-child.pid, 'SIGKILL');
        } catch {
          child.kill('SIGKILL');
        }
      }
      fail(new Error('Model request cancelled or timed out'));
    }
    signal.addEventListener('abort', stop, { once: true });
    child.on('error', fail);
    child.stdout.setEncoding('utf8').on('data', (chunk: string) => {
      try {
        receive(chunk);
      } catch (error) {
        fail(error instanceof Error ? error : new Error(String(error)));
        stop();
      }
    });
    child.stderr.setEncoding('utf8').on('data', (chunk: string) => {
      error = (error + chunk).slice(-4096);
    });
    child.stdin.on('error', (err: NodeJS.ErrnoException) => {
      if (err.code !== 'EPIPE') fail(err);
    });
    child.stdin.end(args.includes('{prompt}') ? '' : input + '\n');
    child.once('close', (code) => {
      signal.removeEventListener('abort', stop);
      if (pending.trim()) {
        try {
          receive('\n');
        } catch (error) {
          fail(error instanceof Error ? error : new Error(String(error)));
          return;
        }
      }
      if (code !== 0 || !output.trim())
        fail(
          new Error(
            cleanOutput(error).trim() ||
              provider.name + ' returned no answer (exit ' + String(code) + ')',
          ),
        );
      else done();
    });
  });
  return cleanOutput(finalMessage);
}

export async function listModels(
  provider: Provider,
  signal: AbortSignal,
): Promise<string[]> {
  const { name, command } = provider;
  if (name === 'Claude')
    return [
      'claude-fable-5-2',
      'claude-sonnet-5-5',
      'claude-opus-5-5',
      'claude-haiku-5-5',
      'claude-sonnet-4-6',
      'claude-opus-4-6',
      'claude-haiku-4-5',
    ];
  const args =
    name === 'Codex'
      ? ['debug', 'models', '--bundled']
      : name === 'Gemini'
        ? ['models', '-o', 'json']
        : name === 'Ollama'
          ? ['list']
          : name === 'LLM'
            ? ['models', 'list']
            : undefined;
  if (!args) return [];
  const { stdout } = await promisify(execFile)(command, args, {
    signal,
    timeout: 15000,
    maxBuffer: 8 * 1024 * 1024,
    cwd: tmpdir(),
    env: { ...process.env, NO_COLOR: '1' },
  });
  if (name === 'Ollama')
    return stdout
      .trim()
      .split('\n')
      .slice(1)
      .map((line) => line.split(/\s+/)[0] ?? '')
      .filter(Boolean);
  if (name === 'LLM')
    return stdout
      .split('\n')
      .flatMap((line) => line.match(/: (\S+)/)?.[1] ?? []);
  const data: unknown = JSON.parse(stdout);
  const items =
    data && typeof data === 'object' && 'models' in data ? data.models : data;
  if (!Array.isArray(items)) return [];
  return items.flatMap((item: unknown) => {
    if (
      !item ||
      typeof item !== 'object' ||
      ('visibility' in item && item.visibility === 'hide')
    )
      return [];
    const id =
      'slug' in item
        ? item.slug
        : 'modelId' in item
          ? item.modelId
          : 'id' in item
            ? item.id
            : undefined;
    return typeof id === 'string' && !/^auto(?:-|$)/i.test(id) ? [id] : [];
  });
}

export type ModelPreference = { name: string; models: Map<string, string> };
export function preferencePath() {
  return join(
    process.env.XDG_CONFIG_HOME || join(homedir(), '.config'),
    'git-lift',
    'models.json',
  );
}
export function readPreference(path?: string): ModelPreference {
  if (path) {
    try {
      const data: unknown = JSON.parse(readFileSync(path, 'utf8'));
      if (
        data &&
        typeof data === 'object' &&
        'name' in data &&
        typeof data.name === 'string' &&
        'models' in data &&
        data.models &&
        typeof data.models === 'object'
      ) {
        const models = new Map<string, string>();
        for (const [name, id] of Object.entries(data.models))
          if (typeof id === 'string') models.set(name, id);
        return { name: data.name, models };
      }
    } catch {
      // First launch or a corrupt preference file: show the picker.
    }
  }
  return { name: '', models: new Map() };
}
export function savePreference(path: string, preference: ModelPreference) {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(
    path,
    JSON.stringify({
      name: preference.name,
      models: Object.fromEntries(preference.models),
    }),
    { mode: 0o600 },
  );
}
