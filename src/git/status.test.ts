import { describe, expect, it } from '@jest/globals';
import {
  hasStagedChanges,
  hasUnstagedChanges,
  parseStatus,
  type FileStatus,
} from './status.js';

const OID = '1f3c0d9e5a7b4c2d8e6f0a1b3c5d7e9f2a4b6c8d';
const ZERO = '0'.repeat(40);

/** Joins records the way `git status -z` does. */
function porcelain(...records: string[]): string {
  return records.map((record) => `${record}\0`).join('');
}

describe('parseStatus', () => {
  it('reads the branch headers', () => {
    const { branch } = parseStatus(
      porcelain(
        `# branch.oid ${OID}`,
        '# branch.head main',
        '# branch.upstream origin/main',
        '# branch.ab +2 -3',
      ),
    );

    expect(branch).toEqual({
      head: 'main',
      oid: OID,
      upstream: 'origin/main',
      ahead: 2,
      behind: 3,
    });
  });

  it('reports no commit before the first one and no branch when detached', () => {
    expect(
      parseStatus(porcelain('# branch.oid (initial)', '# branch.head main'))
        .branch,
    ).toMatchObject({ head: 'main', oid: undefined });

    expect(
      parseStatus(porcelain(`# branch.oid ${OID}`, '# branch.head (detached)'))
        .branch,
    ).toMatchObject({ head: undefined, oid: OID });
  });

  it('ignores headers it does not know', () => {
    expect(parseStatus(porcelain('# stash 2', '# branch.head main'))).toEqual({
      branch: expect.objectContaining({ head: 'main' }),
      files: [],
    });
  });

  it('parses changed, added and untracked files', () => {
    const { files } = parseStatus(
      porcelain(
        `1 .M N... 100644 100644 100644 ${OID} ${OID} src/app.tsx`,
        `1 A. N... 000000 100644 100644 ${ZERO} ${OID} added.ts`,
        `1 MD N... 100644 100644 000000 ${OID} ${OID} both.ts`,
        '? notes.txt',
      ),
    );

    expect(files).toEqual([
      { path: 'src/app.tsx', index: '.', worktree: 'M', conflicted: false },
      { path: 'added.ts', index: 'A', worktree: '.', conflicted: false },
      { path: 'both.ts', index: 'M', worktree: 'D', conflicted: false },
      { path: 'notes.txt', index: '?', worktree: '?', conflicted: false },
    ]);
  });

  it('keeps spaces in paths', () => {
    const { files } = parseStatus(
      porcelain(
        `1 .M N... 100644 100644 100644 ${OID} ${OID} my docs/read me.md`,
        '? new folder/a b.txt',
      ),
    );

    expect(files.map((file) => file.path)).toEqual([
      'my docs/read me.md',
      'new folder/a b.txt',
    ]);
  });

  it('pairs a rename with its original path', () => {
    const { files } = parseStatus(
      porcelain(
        `2 R. N... 100644 100644 100644 ${OID} ${OID} R100 new name.ts`,
        'old name.ts',
        '? after.txt',
      ),
    );

    expect(files).toEqual([
      {
        path: 'new name.ts',
        origPath: 'old name.ts',
        index: 'R',
        worktree: '.',
        conflicted: false,
      },
      { path: 'after.txt', index: '?', worktree: '?', conflicted: false },
    ]);
  });

  it('marks unmerged files as conflicted', () => {
    const { files } = parseStatus(
      porcelain(
        `u UU N... 100644 100644 100644 100644 ${OID} ${OID} ${OID} merge me.ts`,
      ),
    );

    expect(files).toEqual([
      { path: 'merge me.ts', index: 'U', worktree: 'U', conflicted: true },
    ]);
  });

  it('returns no files for a clean tree', () => {
    expect(parseStatus(porcelain('# branch.head main')).files).toEqual([]);
    expect(parseStatus('').files).toEqual([]);
  });

  it('rejects output it does not understand', () => {
    expect(() => parseStatus(porcelain('x what is this'))).toThrow(
      'Unexpected git status record: "x what is this"',
    );
    expect(() => parseStatus(porcelain('1 .M truncated'))).toThrow(
      'Unexpected git status record',
    );
    expect(() => parseStatus(porcelain('# branch.ab nonsense'))).toThrow(
      'Unexpected git status record',
    );
  });
});

describe('hasUnstagedChanges / hasStagedChanges', () => {
  const file = (
    index: FileStatus['index'],
    worktree: FileStatus['worktree'],
    conflicted = false,
  ): FileStatus => ({ path: 'file', index, worktree, conflicted });

  it.each([
    ['unstaged modification', file('.', 'M'), true, false],
    ['staged modification', file('M', '.'), false, true],
    ['partially staged file', file('M', 'M'), true, true],
    ['untracked file', file('?', '?'), true, false],
    ['conflict', file('U', 'U', true), true, false],
  ])('%s', (_name, status, unstaged, staged) => {
    expect(hasUnstagedChanges(status)).toBe(unstaged);
    expect(hasStagedChanges(status)).toBe(staged);
  });
});
