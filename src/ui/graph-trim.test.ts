import { describe, expect, it } from '@jest/globals';
import type { HistoryRow } from '../git/history.js';
import { trimGraph } from './graph-trim.js';

describe('trimGraph', () => {
  const commit = (
    graph: string,
    oid: string,
    ...parents: string[]
  ): HistoryRow => ({
    graph,
    commit: {
      oid,
      parents,
      hash: oid,
      refs: [],
      subject: '',
      author: '',
      committedAt: 0,
    },
  });
  const connector = (graph: string): HistoryRow => ({
    graph,
    commit: undefined,
  });

  /** `m1` and `t1` fork from `a3`, which has `a2` and `a1` behind it. */
  const forked = [
    commit('*', 'm1', 'a3'),
    commit('| *', 't1', 'a3'),
    connector('|/'),
    commit('*', 'a3', 'a2'),
    commit('*', 'a2', 'a1'),
    commit('*', 'a1'),
  ];

  const oids = (rows: readonly HistoryRow[]) =>
    rows.map((row) => row.commit?.oid ?? row.graph);

  it('cuts off what is older than where the branches fork', () => {
    expect(oids(trimGraph(forked, ['m1', 't1']))).toEqual([
      'm1',
      't1',
      '|/',
      'a3',
    ]);
  });

  it('cuts at the oldest fork when there are several', () => {
    const rows = [
      commit('*', 'x1', 'm3'),
      commit('| *', 'y1', 'm3'),
      connector('|/'),
      commit('*', 'm3', 'm2'),
      commit('| *', 'z1', 'm2'),
      connector('|/'),
      commit('*', 'm2', 'm1'),
      commit('*', 'm1'),
    ];

    expect(oids(trimGraph(rows, ['x1', 'y1', 'z1']))).toEqual([
      'x1',
      'y1',
      '|/',
      'm3',
      'z1',
      '|/',
      'm2',
    ]);
  });

  it('keeps a branch that is behind the others, and what it leads to', () => {
    const rows = [
      commit('*', 'tip', 'a3'),
      commit('*', 'a3', 'a2'),
      commit('*', 'a2', 'a1'),
      commit('*', 'a1'),
    ];

    // `old` is on `a2`: the two fork there.
    expect(oids(trimGraph(rows, ['tip', 'a2']))).toEqual(['tip', 'a3', 'a2']);
  });

  it('cuts nothing for fewer than two branches', () => {
    expect(trimGraph(forked, ['m1'])).toBe(forked);
    expect(trimGraph(forked, [])).toBe(forked);
  });

  it('cuts nothing where the branches do not meet in the commits at hand', () => {
    const rows = [
      commit('*', 'x2', 'x1'),
      commit('| *', 'y2', 'y1'),
      commit('*', 'x1'),
      commit('| *', 'y1'),
    ];

    expect(trimGraph(rows, ['x2', 'y2'])).toBe(rows);
  });

  it('ignores a branch that the graph does not reach', () => {
    expect(oids(trimGraph(forked, ['m1', 't1', 'gone']))).toEqual([
      'm1',
      't1',
      '|/',
      'a3',
    ]);
  });

  it('cuts nothing when the branches fork at the first commit', () => {
    const rows = [
      commit('*', 'm1', 'a1'),
      commit('| *', 't1', 'a1'),
      connector('|/'),
      commit('*', 'a1'),
    ];

    expect(trimGraph(rows, ['m1', 't1'])).toBe(rows);
  });
});
