import { describe, expect, it } from '@jest/globals';
import type { HistoryRow } from '../git/history.js';
import { ownCommits } from './own-commits.js';

describe('ownCommits', () => {
  const commit = (oid: string, ...parents: string[]): HistoryRow => ({
    graph: '*',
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

  /** `main` and `topic` fork from `f`, on top of `r`. */
  const forked = [
    commit('m2', 'm1'),
    commit('t2', 't1'),
    commit('m1', 'f'),
    commit('t1', 'f'),
    commit('f', 'r'),
    commit('r'),
  ];

  const own = (tip: string, others: string[], rows = forked) =>
    [...ownCommits(rows, tip, others)].sort();

  it('is what the branch has done since it forked', () => {
    expect(own('m2', ['t2'])).toEqual(['m1', 'm2']);
    expect(own('t2', ['m2'])).toEqual(['t1', 't2']);
  });

  it('is all there is for a branch alone', () => {
    expect(own('m2', [])).toEqual(['f', 'm1', 'm2', 'r']);
  });

  it('leaves out what a branch that is behind has', () => {
    // `old` is on `m1`.
    expect(own('m2', ['m1'])).toEqual(['m2']);
  });

  it('does not take away what a branch that is ahead has', () => {
    // `ahead` builds on `m2`, and so has all that `m2` has.
    const rows = [commit('a1', 'm2'), ...forked];

    expect(own('m2', ['a1', 't2'], rows)).toEqual(['m1', 'm2']);
  });

  it('does not take away what another branch at the same commit has', () => {
    expect(own('m2', ['m2', 't2'])).toEqual(['m1', 'm2']);
  });

  it('is empty for a branch that the graph does not reach', () => {
    expect(own('gone', ['t2'])).toEqual([]);
  });
});
