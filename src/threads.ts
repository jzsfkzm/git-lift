import { createHash, randomUUID } from 'node:crypto';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';

export type Thread = { id: string; title: string; history: string };

export function threadPath(preferences: string, workspace: string) {
  const key = createHash('sha256').update(workspace).digest('hex');
  return join(dirname(preferences), 'threads', key + '.json');
}

export function readThreads(path?: string): Thread[] {
  if (!path) return [];
  let content: string;
  try {
    content = readFileSync(path, 'utf8');
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return [];
    throw error;
  }
  const data: unknown = JSON.parse(content);
  if (
    !Array.isArray(data) ||
    !data.every(
      (item: unknown) =>
        item &&
        typeof item === 'object' &&
        'id' in item &&
        typeof item.id === 'string' &&
        'title' in item &&
        typeof item.title === 'string' &&
        'history' in item &&
        typeof item.history === 'string',
    )
  )
    throw new Error('Invalid thread file');
  return data as Thread[];
}

export function saveThreads(path: string, threads: Thread[]) {
  mkdirSync(dirname(path), { recursive: true, mode: 0o700 });
  writeFileSync(path, JSON.stringify(threads), { mode: 0o600 });
}

export function newThread(): Thread {
  return { id: randomUUID(), title: 'New thread', history: '' };
}
