import { jest } from '@jest/globals';
import type { Repository } from '../git/repository.js';
import type { BranchInfo, FileStatus } from '../git/status.js';

export type FakeStatus = {
  branch?: Partial<BranchInfo>;
  files?: FileStatus[];
};

/**
 * An in-memory `Repository` that always reports the given status and records
 * calls. It does not simulate git: use a temp repo to test real behavior.
 */
export function createFakeRepository(
  status: FakeStatus = {},
): jest.Mocked<Repository> {
  return {
    root: '/work/demo',
    getStatus: jest.fn<Repository['getStatus']>().mockResolvedValue({
      branch: {
        head: 'main',
        oid: 'a1b2c3d4e5f60718293a4b5c6d7e8f9012345678',
        upstream: undefined,
        ahead: 0,
        behind: 0,
        ...status.branch,
      },
      files: status.files ?? [],
    }),
    stage: jest.fn<Repository['stage']>().mockResolvedValue(),
    unstage: jest.fn<Repository['unstage']>().mockResolvedValue(),
    stageAll: jest.fn<Repository['stageAll']>().mockResolvedValue(),
    unstageAll: jest.fn<Repository['unstageAll']>().mockResolvedValue(),
    discard: jest.fn<Repository['discard']>().mockResolvedValue(),
    getDiff: jest.fn<Repository['getDiff']>().mockResolvedValue(''),
    commit: jest.fn<Repository['commit']>().mockResolvedValue(),
    amend: jest.fn<Repository['amend']>().mockResolvedValue(),
    getBranches: jest.fn<Repository['getBranches']>().mockResolvedValue([]),
    checkout: jest.fn<Repository['checkout']>().mockResolvedValue(),
    createBranch: jest.fn<Repository['createBranch']>().mockResolvedValue(),
    renameBranch: jest.fn<Repository['renameBranch']>().mockResolvedValue(),
    deleteBranch: jest.fn<Repository['deleteBranch']>().mockResolvedValue(),
    merge: jest.fn<Repository['merge']>().mockResolvedValue(),
    getHistory: jest.fn<Repository['getHistory']>().mockResolvedValue([]),
    getStashes: jest.fn<Repository['getStashes']>().mockResolvedValue([]),
    stash: jest.fn<Repository['stash']>().mockResolvedValue(),
    applyStash: jest.fn<Repository['applyStash']>().mockResolvedValue(),
    popStash: jest.fn<Repository['popStash']>().mockResolvedValue(),
    dropStash: jest.fn<Repository['dropStash']>().mockResolvedValue(),
    getStashDiff: jest.fn<Repository['getStashDiff']>().mockResolvedValue(''),
  };
}

/** Builds a `FileStatus` from a two-letter code such as `.M`, `A.` or `??`. */
export function fileStatus(
  code: string,
  path: string,
  origPath?: string,
): FileStatus {
  return {
    path,
    ...(origPath === undefined ? {} : { origPath }),
    index: code[0] as FileStatus['index'],
    worktree: code[1] as FileStatus['worktree'],
    conflicted: code.includes('U'),
  };
}
