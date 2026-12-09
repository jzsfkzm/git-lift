import { describe, expect, it } from '@jest/globals';
import type { Branch } from '../git/branches.js';
import { judgeBranches } from './branch-visibility.js';

describe('judgeBranches', () => {
  const branch = (name: string, details: Partial<Branch> = {}): Branch => {
    const kind = details.kind ?? 'local';

    return {
      ref: kind === 'local' ? `refs/heads/${name}` : `refs/remotes/${name}`,
      name,
      kind,
      current: false,
      remoteDefault: false,
      oid: 'abc',
      upstream: undefined,
      upstreamGone: false,
      ahead: 0,
      behind: 0,
      subject: '',
      committedAt: 0,
      ...details,
    };
  };
  const local = (name: string, details: Partial<Branch> = {}) =>
    branch(name, { upstream: `refs/remotes/origin/${name}`, ...details });
  const remote = (name: string, details: Partial<Branch> = {}) =>
    branch(`origin/${name}`, { kind: 'remote', ...details });

  /** The verdicts by branch name: `in`, `hidden`, and `gone` where it is. */
  const judge = (
    branches: Branch[],
    stale: string[] = [],
  ): Record<string, string> =>
    Object.fromEntries(
      [...judgeBranches(branches, new Set(stale))].map(([ref, verdict]) => [
        branches.find((candidate) => candidate.ref === ref)?.name ?? ref,
        [verdict.hidden ? 'hidden' : 'in', ...(verdict.gone ? ['gone'] : [])]
          .join(', ')
          .trim(),
      ]),
    );

  it('keeps the local branches, and the remote branches they track', () => {
    expect(
      judge([
        local('mine'),
        branch('never-pushed'),
        remote('mine'),
        remote('somebody-elses'),
      ]),
    ).toEqual({
      mine: 'in',
      'never-pushed': 'in',
      'origin/mine': 'in',
      'origin/somebody-elses': 'hidden',
    });
  });

  it('keeps the default branch of a remote without a local branch for it', () => {
    expect(
      judge([
        local('mine'),
        remote('develop', { remoteDefault: true }),
        remote('mine'),
      ]),
    ).toMatchObject({ 'origin/develop': 'in' });
  });

  it('hides a branch that was deleted on the remote, on both sides', () => {
    expect(
      judge(
        [local('main'), local('merged'), remote('main'), remote('merged')],
        ['refs/remotes/origin/merged'],
      ),
    ).toEqual({
      main: 'in',
      merged: 'hidden, gone',
      'origin/main': 'in',
      'origin/merged': 'hidden, gone',
    });
  });

  it('hides a local branch once git knows that its upstream is gone', () => {
    // After a prune there is no remote branch left to compare with.
    expect(
      judge([local('main'), local('merged', { upstreamGone: true })]),
    ).toEqual({ main: 'in', merged: 'hidden, gone' });
  });

  it('never hides the branch that is checked out', () => {
    expect(
      judge(
        [local('merged', { current: true }), remote('merged')],
        ['refs/remotes/origin/merged'],
      ),
    ).toEqual({ merged: 'in, gone', 'origin/merged': 'hidden, gone' });
  });

  it('never hides main or master', () => {
    expect(
      judge([
        local('main', { upstreamGone: true }),
        local('master', { upstreamGone: true }),
        local('mainline', { upstreamGone: true }),
      ]),
    ).toEqual({
      main: 'in, gone',
      master: 'in, gone',
      mainline: 'hidden, gone',
    });
  });

  it('hides a default branch that is gone from the remote', () => {
    expect(
      judge(
        [remote('old-default', { remoteDefault: true })],
        ['refs/remotes/origin/old-default'],
      ),
    ).toEqual({ 'origin/old-default': 'hidden, gone' });
  });

  it('does not take a local branch for a remote one of the same name', () => {
    // A local branch called `origin/x`, tracked by another local branch.
    const lookalike = branch('origin/x');
    const follower = branch('follower', { upstream: lookalike.ref });

    const verdicts = judgeBranches(
      [lookalike, follower, remote('x')],
      new Set(),
    );

    expect(verdicts.get('refs/remotes/origin/x')).toEqual({
      gone: false,
      hidden: true,
    });
    expect(verdicts.get('refs/heads/origin/x')).toEqual({
      gone: false,
      hidden: false,
    });
  });
});
