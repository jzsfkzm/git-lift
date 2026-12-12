import { describe, expect, it } from '@jest/globals';
import type { Branch } from '../git/branches.js';
import { baseBranchOf, describeDistance, formatDistance } from './distance.js';

describe('baseBranchOf', () => {
  const branch = (name: string, details: Partial<Branch> = {}): Branch => ({
    ref: `refs/heads/${name}`,
    name,
    kind: 'local',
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
  });
  const remote = (name: string, remoteDefault = false) =>
    branch(name, { kind: 'remote', remoteDefault });
  const name = (branches: Branch[]) => baseBranchOf(branches)?.name;

  it('is the default branch of the remote', () => {
    expect(
      name([branch('main'), remote('origin/dev'), remote('origin/dev', true)]),
    ).toBe('origin/dev');
  });

  it('prefers origin to other remotes', () => {
    expect(
      name([remote('fork/main', true), remote('origin/trunk', true)]),
    ).toBe('origin/trunk');
  });

  it('is main or master where there is no remote', () => {
    expect(name([branch('topic'), branch('master'), branch('main')])).toBe(
      'main',
    );
    expect(name([branch('topic'), branch('master')])).toBe('master');
  });

  it('is nothing when no branch qualifies', () => {
    expect(name([branch('topic'), remote('origin/topic')])).toBeUndefined();
  });
});

describe('formatDistance', () => {
  it('gives the commits ahead and behind, leaving out what is none', () => {
    expect(formatDistance({ ahead: 5, behind: 3 })).toBe('↑5 ↓3');
    expect(formatDistance({ ahead: 5, behind: 0 })).toBe('↑5');
    expect(formatDistance({ ahead: 0, behind: 3 })).toBe('↓3');
  });

  it('marks a branch that is level', () => {
    expect(formatDistance({ ahead: 0, behind: 0 })).toBe('=');
  });
});

describe('describeDistance', () => {
  it('says it in words', () => {
    expect(describeDistance({ ahead: 5, behind: 3 }, 'main')).toBe(
      '5 ahead, 3 behind main',
    );
    expect(describeDistance({ ahead: 5, behind: 0 }, 'main')).toBe(
      '5 ahead of main',
    );
    expect(describeDistance({ ahead: 0, behind: 3 }, 'main')).toBe(
      '3 behind main',
    );
    expect(describeDistance({ ahead: 0, behind: 0 }, 'main')).toBe(
      'level with main',
    );
  });
});
