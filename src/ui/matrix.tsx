import { Box, Text } from 'ink';
import { useEffect, useMemo, useRef, useState } from 'react';
import type { CommitActivity } from '../git/history.js';
import type { Repository } from '../git/repository.js';
import { errorMessage } from '../error-message.js';

const INTERVAL_MS = 120;
const REFRESH_MS = 5000;
const TRAIL_FRAMES = 100;
const EMPTY_COMMITS: readonly CommitActivity[] = [];
const GLYPHS = '日月水火木山人大中天川田';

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

function hash(text: string): number {
  let value = 2166136261;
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
  const visible = playback(commits, frame).active;
  const grid: Segment[][] = Array.from({ length: rows }, () =>
    Array.from({ length: columns }, () => ({ tone: 'empty', text: ' ' })),
  );
  if (rows === 0 || columns < 2 || !visible.length) return grid;
  visible.forEach(({ commit, age }) => {
    // A commit keeps its column throughout the replay, even as others arrive.
    const seed = hash(commit.oid);
    const lanes = Math.floor(columns / 2);
    const copies = Math.min(5, lanes);
    const length = streamLength(commit.changedLines);
    for (let copy = 0; copy < copies; copy++) {
      const column = ((seed + Math.floor((copy * lanes) / copies)) % lanes) * 2;
      const speed = 1 + (hash(commit.oid + ':' + copy) % 2);
      const head = Math.floor(age / speed);
      for (let position = 0; position < length; position++) {
        const row = head - position;
        if (row < 0 || row >= rows) continue;
        const amber = commit.changedLines >= 100 && copy === 0;
        const tone: Tone =
          position === 0
            ? 'head'
            : position < 3
              ? amber
                ? 'amberBright'
                : 'bright'
              : position < length * 0.65
                ? amber
                  ? 'amber'
                  : 'trail'
                : amber
                  ? 'amberFaint'
                  : 'faint';
        const glyph =
          GLYPHS[
            hash(
              commit.oid +
                ':' +
                copy +
                ':' +
                position +
                ':' +
                Math.floor(frame / 8),
            ) % GLYPHS.length
          ]!;
        const cells = grid[row]!;
        cells[column] = { tone, text: glyph };
        cells[column + 1] = { tone, text: '' };
      }
    }
  });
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

const COLORS: Record<Tone, string | undefined> = {
  empty: undefined,
  faint: '#14522b',
  trail: '#169b4b',
  bright: '#5cff8e',
  head: '#e1ffed',
  amberFaint: '#6f440c',
  amber: '#d88b22',
  amberBright: '#ffd17b',
};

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
  const initialized = useRef(false);
  useEffect(() => {
    const timer = setInterval(
      () => setFrame((value) => value + 1),
      INTERVAL_MS,
    );
    return () => clearInterval(timer);
  }, []);
  useEffect(() => {
    let stopped = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    async function refresh() {
      try {
        const commits = await repository.getCommitActivity();
        if (!stopped) {
          if (!initialized.current) {
            initialized.current = true;
            setFrame(0);
          }
          setData({ commits });
        }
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
      {data && !data.error && commits.length > 0 && (
        <>
          {lines.map((segments, row) => (
            <Text key={row} wrap="truncate-end">
              {segments.map((segment, index) => (
                <Text
                  key={index}
                  color={COLORS[segment.tone]}
                  bold={segment.tone === 'head'}
                >
                  {segment.text}
                </Text>
              ))}
            </Text>
          ))}
        </>
      )}
    </Box>
  );
}
