import { afterEach, describe, expect, it } from '@jest/globals';
import { Box } from 'ink';
import { cleanup } from 'ink-testing-library';
import type { HistoryRow } from '../git/history.js';
import { renderUi } from '../test/render-ui.js';
import { GraphLine, parseRefs } from './graph.js';
import type { GraphRow } from './graph-collapse.js';

afterEach(cleanup);

describe('parseRefs', () => {
  const remotes = new Set(['origin/main', 'origin/topic']);

  it('tells local branches, remote branches and tags apart', () => {
    expect(parseRefs(['topic', 'origin/topic', 'tag: v1.0'], remotes)).toEqual([
      { name: 'topic', kind: 'local', current: false },
      { name: 'origin/topic', kind: 'remote', current: false },
      { name: 'v1.0', kind: 'tag', current: false },
    ]);
  });

  it('puts the local branches first, then the remote ones, then the tags', () => {
    expect(
      parseRefs(
        ['origin/topic', 'tag: v1.0', 'origin/main', 'topic', 'main'],
        remotes,
      ).map((label) => label.name),
    ).toEqual(['topic', 'main', 'origin/topic', 'origin/main', 'v1.0']);
  });

  it('marks the branch that HEAD is on', () => {
    expect(parseRefs(['HEAD -> main', 'origin/main'], remotes)).toEqual([
      { name: 'main', kind: 'local', current: true },
      { name: 'origin/main', kind: 'remote', current: false },
    ]);
  });

  it('keeps a detached HEAD as a ref of its own', () => {
    expect(parseRefs(['HEAD', 'main'], remotes)).toEqual([
      { name: 'HEAD', kind: 'head', current: true },
      { name: 'main', kind: 'local', current: false },
    ]);
  });

  it('drops the pointer to the default branch of a remote', () => {
    expect(parseRefs(['origin/main', 'origin/HEAD'], remotes)).toEqual([
      { name: 'origin/main', kind: 'remote', current: false },
    ]);
  });

  it('takes a local branch with a slash in its name for what it is', () => {
    expect(parseRefs(['feature/login'], remotes)).toEqual([
      { name: 'feature/login', kind: 'local', current: false },
    ]);
  });
});

describe('GraphLine', () => {
  const NOW = Math.floor(Date.now() / 1000);

  const row = (graph: string, refs?: string[]): HistoryRow => ({
    graph,
    commit: refs && {
      oid: 'a1b2c3d4e5f6',
      parents: [],
      hash: 'a1b2c3d',
      refs,
      subject: 'add login',
      author: 'Ann',
      committedAt: NOW - 3 * 60 * 60,
    },
  });

  const line = (historyRow: GraphRow, width = 80) =>
    renderUi(
      <Box width={width}>
        <GraphLine row={historyRow} remoteBranches={new Set(['origin/main'])} />
      </Box>,
    ).screen();

  it('shows a commit after the lines that pass it', () => {
    expect(line(row('| *', []))).toBe('│ ● a1b2c3d add login · Ann, 3h');
  });

  it('lists the refs that point at the commit', () => {
    expect(
      line(row('*', ['HEAD -> main', 'origin/main', 'tag: v1.0', 'topic'])),
    ).toBe(
      '● a1b2c3d (* main, topic, origin/main, tag: v1.0) add login · Ann, 3h',
    );
  });

  it('joins the drawing of git into lines', () => {
    expect(line(row('| |\\ \\'))).toBe('│ │╲ ╲');
    expect(line(row('|/ /'))).toBe('│╱ ╱');
    expect(line(row('*-.', []))).toMatch(/^●─╮ a1b2c3d/);
  });

  it('says how many commits a collapsed row stands for', () => {
    expect(line({ graph: ': |', commit: undefined, collapsed: 42 })).toBe(
      '┆ │ 42 commits',
    );
  });

  it('cuts a row that is too long instead of wrapping it', () => {
    expect(line(row('*', []), 20)).toBe('● a1b2c3d add login…');
  });
});
