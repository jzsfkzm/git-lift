import { describe, expect, it } from '@jest/globals';
import type { Branch } from '../git/branches.js';
import type { HistoryRow } from '../git/history.js';
import { orderBranches } from './branch-order.js';

describe('orderBranches', () => {
  const branch = (
    name: string,
    oid: string,
    kind: Branch['kind'] = 'local',
  ): Branch => ({
    ref: kind === 'local' ? `refs/heads/${name}` : `refs/remotes/${name}`,
    name,
    kind,
    current: false,
    remoteDefault: false,
    oid,
    upstream: undefined,
    upstreamGone: false,
    ahead: 0,
    behind: 0,
    subject: '',
    committedAt: 0,
  });
  const commit = (oid: string, ...refs: string[]): HistoryRow => ({
    graph: '*',
    commit: {
      oid,
      parents: [],
      hash: oid,
      refs,
      subject: '',
      author: '',
      committedAt: 0,
    },
  });
  const lines: HistoryRow = { graph: '|/', commit: undefined };

  const order = (branches: Branch[], rows: HistoryRow[]) =>
    orderBranches(branches, rows).map((it) => it.name);

  it('follows the rows of the graph, from the top down', () => {
    expect(
      order(
        [branch('alpha', 'c1'), branch('beta', 'c3'), branch('gamma', 'c2')],
        [commit('c3', 'beta'), lines, commit('c2', 'gamma'), commit('c1')],
      ),
    ).toEqual(['beta', 'gamma', 'alpha']);
  });

  it('follows the labels where branches point at the same commit', () => {
    expect(
      order(
        [branch('alpha', 'c1'), branch('main', 'c1'), branch('zeta', 'c1')],
        [commit('c1', 'HEAD -> main', 'tag: v1', 'zeta', 'alpha')],
      ),
    ).toEqual(['main', 'zeta', 'alpha']);
  });

  it('lists the local branches first, and the remote ones after them', () => {
    expect(
      order(
        [
          branch('main', 'c1'),
          branch('topic', 'c2'),
          branch('origin/main', 'c1', 'remote'),
          branch('origin/newest', 'c3', 'remote'),
          branch('origin/topic', 'c2', 'remote'),
        ],
        [
          commit('c3', 'origin/newest'),
          // On the commit the remote branch is named first; not in the list.
          commit('c2', 'origin/topic', 'topic'),
          commit('c1', 'HEAD -> main', 'origin/main'),
        ],
      ),
    ).toEqual([
      'topic',
      'main',
      'origin/newest',
      'origin/topic',
      'origin/main',
    ]);
  });

  it('puts the branches that the graph does not reach last, as they were', () => {
    expect(
      order(
        [branch('old-b', 'x2'), branch('main', 'c1'), branch('old-a', 'x1')],
        [commit('c1', 'main')],
      ),
    ).toEqual(['main', 'old-b', 'old-a']);
  });

  it('keeps the order it was given when there is no graph', () => {
    expect(order([branch('b', 'c2'), branch('a', 'c1')], [])).toEqual([
      'b',
      'a',
    ]);
  });

  it('leaves its input as it was', () => {
    const branches = [branch('a', 'c1'), branch('b', 'c2')];

    orderBranches(branches, [commit('c2', 'b'), commit('c1', 'a')]);

    expect(branches.map((it) => it.name)).toEqual(['a', 'b']);
  });
});
