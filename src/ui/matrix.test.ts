import { describe, expect, it } from '@jest/globals';
import type { CommitActivity } from '../git/history.js';
import { playback, rainFrame, streamLength } from './matrix.js';

describe('commit rain', () => {
  it('creates longer streams for larger commits', () => {
    expect(streamLength(0)).toBeGreaterThan(0);
    expect(streamLength(10)).toBeGreaterThan(streamLength(1));
    expect(streamLength(1000)).toBeGreaterThan(streamLength(10));
    expect(streamLength(1e12)).toBeLessThanOrEqual(60);
  });

  it('replays every commit forwards and backwards across long date gaps', () => {
    const commits: CommitActivity[] = [
      { oid: 'old', changedLines: 5, binaryFiles: 0, committedAt: 0 },
      { oid: 'middle', changedLines: 100, binaryFiles: 0, committedAt: 50 },
      { oid: 'new', changedLines: 5, binaryFiles: 0, committedAt: 999999999 },
    ];
    const justStarted = (frame: number) =>
      playback(commits, frame).active.at(-1)?.commit.oid;
    expect([0, 8, 16, 24, 32, 40].map(justStarted)).toEqual([
      'old',
      'middle',
      'new',
      'middle',
      'old',
      'middle',
    ]);
    expect(playback(commits, 16).date).toBe(999999999);
    expect(playback(commits, 24).date).toBe(50);
  });

  it('keeps varied falling code at terminal width throughout playback', () => {
    const commits = [
      { oid: 'one', changedLines: 500, binaryFiles: 0, committedAt: 0 },
    ];
    let characters = '';
    for (const frame of [25, 45, 62, 92, 122, 153]) {
      for (const row of rainFrame(81, 24, frame, commits)) {
        const text = row.map((segment) => segment.text).join('');
        expect(text).toHaveLength(81);
        characters += text;
      }
    }
    expect(characters).toMatch(/[A-Z]/);
    expect(characters).toMatch(/[2-9]/);
    expect(characters).toMatch(/[@#$%&*+=:;]/);
  });

  it('keeps drawing through many loops, including a one-commit repository', () => {
    const one: CommitActivity[] = [
      { oid: 'one', changedLines: 0, binaryFiles: 0, committedAt: 100 },
    ];
    for (let frame = 0; frame < 1500; frame++) {
      const image = rainFrame(20, 24, frame, one);
      expect(image.flat().some((segment) => segment.tone !== 'empty')).toBe(
        true,
      );
    }
  });

  it('keeps a stream in its column when another arrives and uses amber for large commits', () => {
    const commits: CommitActivity[] = [
      { oid: 'one', changedLines: 500, binaryFiles: 0, committedAt: 0 },
      { oid: 'two', changedLines: 1, binaryFiles: 0, committedAt: 10 },
      { oid: 'three', changedLines: 1, binaryFiles: 0, committedAt: 600 },
    ];
    function amberColumns(frame: number) {
      const columns = new Set<number>();
      for (const row of rainFrame(80, 24, frame, commits)) {
        let column = 0;
        for (const segment of row) {
          if (segment.tone.startsWith('amber')) columns.add(column);
          column += Array.from(segment.text).reduce(
            (size, char) => size + (char.charCodeAt(0) > 127 ? 2 : 1),
            0,
          );
        }
      }
      return columns;
    }
    const before = amberColumns(4);
    expect(before.size).toBe(1);
    expect(amberColumns(8)).toEqual(before);
    const tones = new Set(
      rainFrame(80, 24, 4, commits)
        .flat()
        .map((segment) => segment.tone),
    );
    expect(tones.has('amberBright')).toBe(true);
    expect(tones.has('bright')).toBe(true);
  });

  it('creates a moving stream for each commit within the available width', () => {
    const commits: CommitActivity[] = [
      { oid: 'one', changedLines: 5, binaryFiles: 0, committedAt: 100 },
      { oid: 'two', changedLines: 50, binaryFiles: 0, committedAt: 200 },
    ];
    expect(playback(commits, 0).active.map((item) => item.commit.oid)).toEqual([
      'one',
    ]);
    expect(playback(commits, 8).active.at(-1)?.commit.oid).toBe('two');
    expect(playback(commits, 16).active.at(-1)?.commit.oid).toBe('one');
    const allTones = new Set(
      rainFrame(80, 24, 20, commits)
        .flat()
        .map((cell) => cell.tone),
    );
    expect(allTones.has('empty')).toBe(true);
    expect([...allTones].some((tone) => tone !== 'empty')).toBe(true);
    expect(rainFrame(80, 24, 20, commits)).not.toEqual(
      rainFrame(80, 24, 40, commits),
    );
    expect(rainFrame(0, 0, 0, commits)).toEqual([]);
    expect(rainFrame(1, 1, 0, commits)).toHaveLength(1);
    for (const row of rainFrame(80, 24, 0, commits)) {
      const line = row.map((segment) => segment.text).join('');
      expect(
        Array.from(line).reduce(
          (width, char) => width + (char.charCodeAt(0) > 127 ? 2 : 1),
          0,
        ),
      ).toBe(80);
    }
  });
});
