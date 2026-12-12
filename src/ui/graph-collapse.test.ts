import { describe, expect, it } from '@jest/globals';
import type { HistoryRow } from '../git/history.js';
import { collapseGraph } from './graph-collapse.js';

describe('collapseGraph', () => {
  const commit = (
    graph: string,
    oid: string,
    parents: string[],
    ...refs: string[]
  ): HistoryRow => ({
    graph,
    commit: {
      oid,
      parents,
      hash: oid,
      refs,
      subject: '',
      author: '',
      committedAt: 0,
    },
  });
  const connector = (graph: string): HistoryRow => ({
    graph,
    commit: undefined,
  });

  /** Each row as the graph, and the commit or the count it stands for. */
  const shape = (rows: readonly HistoryRow[], keep?: ReadonlySet<string>) =>
    collapseGraph(rows, keep).map((row) => [
      row.graph,
      'collapsed' in row ? row.collapsed : row.commit?.oid,
    ]);

  it('turns a run of commits in one line into a single row', () => {
    expect(
      shape([
        commit('*', 'tip', ['a'], 'main'),
        commit('*', 'a', ['b']),
        commit('*', 'b', ['c']),
        commit('*', 'c', ['root']),
        commit('*', 'root', []),
      ]),
    ).toEqual([
      ['*', 'tip'],
      [':', 3],
      ['*', 'root'],
    ]);
  });

  it('keeps a run of one commit as it is', () => {
    expect(
      shape([
        commit('*', 'tip', ['a'], 'main'),
        commit('*', 'a', ['root']),
        commit('*', 'root', []),
      ]),
    ).toEqual([
      ['*', 'tip'],
      ['*', 'a'],
      ['*', 'root'],
    ]);
  });

  it('keeps what a branch, HEAD or a remote branch points at', () => {
    expect(
      shape([
        commit('*', 'tip', ['a'], 'HEAD -> main'),
        commit('*', 'a', ['b'], 'origin/main'),
        commit('*', 'b', ['c'], 'topic'),
        commit('*', 'c', ['d'], 'HEAD'),
        commit('*', 'd', []),
      ]).map(([, what]) => what),
    ).toEqual(['tip', 'a', 'b', 'c', 'd']);
  });

  it('does not keep a commit for a tag, or for the head of a remote', () => {
    expect(
      shape([
        commit('*', 'tip', ['a'], 'main'),
        commit('*', 'a', ['b'], 'tag: v2'),
        commit('*', 'b', ['c'], 'origin/HEAD'),
        commit('*', 'c', ['root']),
        commit('*', 'root', []),
      ]),
    ).toEqual([
      ['*', 'tip'],
      [':', 3],
      ['*', 'root'],
    ]);
  });

  it('keeps the commits where lines fork, and the rows that bend them', () => {
    expect(
      shape([
        commit('*', 'm3', ['m2'], 'main'),
        commit('| *', 't2', ['t1'], 'topic'),
        commit('| *', 't1', ['m2']),
        connector('|/'),
        commit('*', 'm2', ['m1']),
        commit('*', 'm1', ['root']),
        commit('*', 'root', []),
      ]),
    ).toEqual([
      ['*', 'm3'],
      ['| *', 't2'],
      ['| *', 't1'],
      ['|/', undefined],
      ['*', 'm2'],
      ['*', 'm1'],
      ['*', 'root'],
    ]);
  });

  it('keeps a merge, and counts what was merged in its own line', () => {
    expect(
      shape([
        commit('*', 'merge', ['m1', 't3'], 'main'),
        connector('|\\'),
        commit('| *', 't3', ['t2']),
        commit('| *', 't2', ['t1']),
        commit('| *', 't1', ['m1']),
        connector('|/'),
        commit('*', 'm1', []),
      ]),
    ).toEqual([
      ['*', 'merge'],
      ['|\\', undefined],
      ['| :', 3],
      ['|/', undefined],
      ['*', 'm1'],
    ]);
  });

  it('counts each line of development apart', () => {
    expect(
      shape([
        commit('*', 'a1', ['a2'], 'a'),
        commit('| *', 'b1', ['b2'], 'b'),
        commit('* |', 'a2', ['a3']),
        commit('| *', 'b2', ['b3']),
        commit('* |', 'a3', ['a4']),
        commit('| *', 'b3', ['b4']),
        commit('* |', 'a4', ['root']),
        commit('| *', 'b4', ['root']),
        connector('|/'),
        commit('*', 'root', []),
      ]),
    ).toEqual([
      ['*', 'a1'],
      ['| *', 'b1'],
      [': |', 3],
      ['| :', 3],
      ['|/', undefined],
      ['*', 'root'],
    ]);
  });

  it('starts a new run after a row that bends the lines', () => {
    expect(
      shape([
        commit('*', 'tip', ['a'], 'main'),
        commit('*', 'a', ['b']),
        commit('*', 'b', ['c']),
        connector('|\\'),
        commit('*', 'c', ['d']),
        commit('*', 'd', ['root']),
        commit('*', 'root', []),
      ]).map(([graph]) => graph),
    ).toEqual(['*', ':', '|\\', ':', '*']);
  });

  it('keeps the commits it is told to, wherever they are', () => {
    expect(
      shape(
        [
          commit('*', 'tip', ['a'], 'main'),
          commit('*', 'a', ['b']),
          commit('*', 'b', ['c']),
          commit('*', 'c', ['d']),
          commit('*', 'd', ['e']),
          commit('*', 'e', ['root']),
          commit('*', 'root', []),
        ],
        new Set(['a', 'b']),
      ),
    ).toEqual([
      ['*', 'tip'],
      ['*', 'a'],
      ['*', 'b'],
      [':', 3],
      ['*', 'root'],
    ]);
  });

  it('leaves its input as it was', () => {
    const rows = [
      commit('*', 'tip', ['a'], 'main'),
      commit('*', 'a', ['b']),
      commit('*', 'b', []),
    ];

    collapseGraph(rows);

    expect(rows.map((row) => row.graph)).toEqual(['*', '*', '*']);
  });
});
