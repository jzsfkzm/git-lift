import chalk from 'chalk';
import { Box, Transform } from 'ink';
import { useEffect, useMemo, useState } from 'react';
import type { CommitActivity } from '../git/history.js';
import type { Repository } from '../git/repository.js';
import { errorMessage } from '../error-message.js';

const INTERVAL_MS = 70;
const REFRESH_MS = 5000;
const TRAIL_FRAMES = 100;
const EMPTY_COMMITS: readonly CommitActivity[] = [];
const GLYPHS = '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ@#$%&*+=:;';

type Tone =
  | 'empty'
  | 'faint'
  | 'trail'
  | 'bright'
  | 'amberFaint'
  | 'amber'
  | 'amberBright'
  | 'head';
export type Segment = { tone: Tone; text: string };

function hash(text: string, value = 2166136261): number {
  for (const char of text)
    value = Math.imul(value ^ char.charCodeAt(0), 16777619);
  return value >>> 0;
}

/** A logarithmic scale lets small and large commits both have visible trails. */
export function streamLength(changedLines: number): number {
  return Math.min(
    60,
    3 + Math.ceil(Math.log2(1 + Math.max(0, changedLines)) * 2),
  );
}

/** Emit commits in order, then reverse at each end of the history. */
export function playback(commits: readonly CommitActivity[], frame: number) {
  if (!commits.length) return { date: undefined, active: [] };
  // More commits produce a denser rain. Every commit still gets a turn.
  const interval = Math.max(
    1,
    Math.min(8, Math.floor(600 / Math.max(1, commits.length - 1))),
  );
  const step = Math.floor(frame / interval);
  const period = Math.max(1, 2 * (commits.length - 1));
  function commitAt(occurrence: number) {
    const index = occurrence % period;
    return commits[index < commits.length ? index : period - index]!;
  }
  const active = [];
  const earliest = Math.max(
    0,
    Math.ceil((frame - TRAIL_FRAMES + 1) / interval),
  );
  for (let occurrence = earliest; occurrence <= step; occurrence++) {
    active.push({
      commit: commitAt(occurrence),
      age: frame - occurrence * interval,
    });
  }
  return { date: commitAt(step).committedAt, active };
}

/** Each commit creates streams whose length reflects changed lines. */
export function rainFrame(
  width: number,
  height: number,
  frame: number,
  commits: readonly CommitActivity[],
): Segment[][] {
  const columns = Math.max(0, Math.floor(width));
  const rows = Math.max(0, Math.floor(height));
  const tick = Math.floor(frame);
  const grid: Segment[][] = Array.from({ length: rows }, () =>
    Array.from({ length: columns }, () => ({ tone: 'empty', text: ' ' })),
  );
  if (rows === 0 || columns === 0 || !commits.length) return grid;
  const copies = Math.min(24, Math.max(1, Math.floor(columns / 4)));
  const phase = ':' + Math.floor(tick / 8);
  // Newer streams cover older ones. Only compute glyphs for visible cells.
  for (const { commit, age } of playback(commits, tick).active.reverse()) {
    const seed = hash(commit.oid);
    const length = streamLength(commit.changedLines);
    for (let copy = 0; copy < copies; copy++) {
      const column = (seed + Math.floor((copy * columns) / copies)) % columns;
      const key = hash(':' + copy, seed);
      const speed = 1 + (key % 3);
      const head = Math.floor(age / speed);
      const start = Math.max(0, head - rows + 1);
      const end = Math.min(length, head + 1);
      const amber = commit.changedLines >= 100 && copy === 0;
      // Dimmer streams recede into the background; the brightest heads lead.
      const distant = copy % 3 === 2;
      for (let position = start; position < end; position++) {
        const row = head - position;
        if (grid[row]![column]!.tone !== 'empty') continue;
        const tone: Tone =
          position === 0 && !distant
            ? 'head'
            : position < 3 && !distant
              ? amber
                ? 'amberBright'
                : 'bright'
              : position < length * 0.65 && !distant
                ? amber
                  ? 'amber'
                  : 'trail'
                : amber
                  ? 'amberFaint'
                  : 'faint';
        const glyph =
          GLYPHS[hash(':' + position + phase, key) % GLYPHS.length]!;
        grid[row]![column] = { tone, text: glyph };
      }
    }
  }
  return grid.map((line) => {
    const result: Segment[] = [];
    for (const cell of line) {
      const previous = result.at(-1);
      if (previous?.tone === cell.tone) previous.text += cell.text;
      else result.push({ ...cell });
    }
    return result;
  });
}

// Apply color after Ink measures the plain text so layout never parses ANSI codes.
const styles: Record<Tone, (text: string) => string> = {
  empty: (text) => text,
  faint: chalk.hex('#124522'),
  trail: chalk.hex('#188c3e'),
  bright: chalk.hex('#58f875'),
  head: chalk.bold.hex('#e1ffed'),
  amberFaint: chalk.hex('#6f440c'),
  amber: chalk.hex('#b7a91c'),
  amberBright: chalk.hex('#efff64'),
};

function renderRow(segments: Segment[]) {
  return segments.map(({ tone, text }) => styles[tone](text)).join('');
}

type MatrixData = { commits: CommitActivity[]; error?: string };
export function Matrix({
  repository,
  revision,
  width,
  height,
}: {
  repository: Repository;
  revision: number;
  width: number;
  height: number;
}) {
  const [frame, setFrame] = useState(0);
  const [data, setData] = useState<MatrixData>();
  const playing = Boolean(data?.commits.length && !data.error);
  useEffect(() => {
    if (!playing) return;
    // A slow terminal can miss a tick. Keep motion tied to elapsed time.
    const start = performance.now();
    const timer = setInterval(() => {
      setFrame(Math.round((performance.now() - start) / INTERVAL_MS));
    }, INTERVAL_MS);
    return () => clearInterval(timer);
  }, [playing]);
  useEffect(() => {
    let stopped = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    async function refresh() {
      try {
        const commits = await repository.getCommitActivity();
        if (!stopped) setData({ commits });
      } catch (error) {
        if (!stopped)
          setData((previous) => ({
            commits: previous?.commits ?? [],
            error: errorMessage(error),
          }));
      } finally {
        if (!stopped)
          timer = setTimeout(() => {
            void refresh();
          }, REFRESH_MS);
      }
    }
    void refresh();
    return () => {
      stopped = true;
      if (timer) clearTimeout(timer);
    };
  }, [repository, revision]);

  const commits = data?.commits ?? EMPTY_COMMITS;
  const rainHeight = Math.max(0, height);
  const lines = useMemo(
    () => rainFrame(width, rainHeight, frame, commits),
    [width, rainHeight, frame, commits],
  );
  return (
    <Box flexDirection="column" width={width} height={height} overflow="hidden">
      {playing && (
        <Transform transform={(_, row) => renderRow(lines[row]!)}>
          {lines
            .map((line) => line.map(({ text }) => text).join(''))
            .join('\n')}
        </Transform>
      )}
    </Box>
  );
}
