import { spawn } from 'node:child_process';

export type UsageWindow = { duration: number; reset: number; used: number };
export type ModelUsage = { session?: UsageWindow; weekly?: UsageWindow };

export function usageWindow(entry: UsageWindow | undefined, now: number) {
  if (!entry || entry.reset <= now)
    return { time: '?', tokens: '?', color: undefined };
  const clamp = (n: number) => Math.max(0, Math.min(100, n));
  const time = clamp(((entry.reset - now) / entry.duration) * 100);
  const tokens = clamp(100 - entry.used);
  const color =
    tokens < time * 0.2 ? 'red' : tokens < time * 0.5 ? 'yellow' : undefined;
  return {
    time: `${Math.round(time)}%`,
    tokens: `${Math.round(tokens)}%`,
    color,
  };
}

function object(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object'
    ? (value as Record<string, unknown>)
    : {};
}

export function codexUsage(value: unknown): ModelUsage {
  const limits = object(object(value).rateLimits);
  const usage: ModelUsage = {};
  for (const raw of [limits.primary, limits.secondary]) {
    const window = object(raw);
    const { usedPercent, windowDurationMins, resetsAt } = window;
    if (
      typeof usedPercent !== 'number' ||
      typeof windowDurationMins !== 'number' ||
      typeof resetsAt !== 'number' ||
      !Number.isFinite(usedPercent) ||
      !Number.isFinite(windowDurationMins) ||
      !Number.isFinite(resetsAt)
    )
      continue;
    const entry = {
      used: usedPercent,
      duration: windowDurationMins * 60,
      reset: resetsAt,
    };
    if (windowDurationMins === 10080) usage.weekly = entry;
    else if (windowDurationMins === 300) usage.session = entry;
  }
  return usage;
}

export function claudeUsage(value: unknown): ModelUsage | undefined {
  const event = object(value);
  if (event.type !== 'rate_limit_event') return undefined;
  const info = object(event.rate_limit_info);
  const windows = object(info.unifiedWindows);
  const usage: ModelUsage = {};
  for (const [key, name, duration] of [
    ['five_hour', 'session', 18000],
    ['seven_day', 'weekly', 604800],
  ] as const) {
    const item = object(
      windows[key] ?? (info.rateLimitType === key ? info : undefined),
    );
    if (
      typeof item.utilization === 'number' &&
      Number.isFinite(item.utilization) &&
      typeof item.resetsAt === 'number' &&
      Number.isFinite(item.resetsAt)
    )
      usage[name] = {
        used: item.utilization * 100,
        reset: item.resetsAt,
        duration,
      };
  }
  return usage;
}

export function formatUsage(
  usage: ModelUsage,
  now = Date.now() / 1000,
): string {
  const format = (entry?: UsageWindow) => {
    const window = usageWindow(entry, now);
    return `${window.time}/${window.tokens}`;
  };
  return `session: ${format(usage.session)} weekly: ${format(usage.weekly)} [time/tokens]`;
}

export function readCodexUsage(
  command: string,
  signal: AbortSignal,
): Promise<ModelUsage> {
  return new Promise((resolve) => {
    const child = spawn(command, ['app-server'], {
      stdio: ['pipe', 'pipe', 'ignore'],
    });
    let pending = '';
    let finished = false;
    const finish = (value: ModelUsage = {}) => {
      if (finished) return;
      finished = true;
      clearTimeout(timer);
      signal.removeEventListener('abort', abort);
      child.kill();
      resolve(value);
    };
    const abort = () => finish();
    const timer = setTimeout(abort, 10000);
    signal.addEventListener('abort', abort, { once: true });
    child.on('error', abort);
    child.on('close', abort);
    child.stdin.on('error', abort);
    const send = (value: unknown) =>
      child.stdin.write(JSON.stringify(value) + '\n');
    child.stdout.setEncoding('utf8').on('data', (chunk: string) => {
      pending += chunk;
      if (pending.length > 1000000) return finish();
      let end: number;
      while ((end = pending.indexOf('\n')) >= 0) {
        const line = pending.slice(0, end);
        pending = pending.slice(end + 1);
        try {
          const message = object(JSON.parse(line));
          if (message.id === 0) {
            if (message.error) return finish();
            send({ method: 'initialized', params: {} });
            send({ id: 1, method: 'account/rateLimits/read' });
          } else if (message.id === 1)
            return finish(codexUsage(message.result));
        } catch {
          /* Ignore non-JSON output. */
        }
      }
    });
    if (signal.aborted) return finish();
    send({
      id: 0,
      method: 'initialize',
      params: { clientInfo: { name: 'git_lift', version: '0.1.0' } },
    });
  });
}
