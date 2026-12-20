import { partialPatch } from './partial-patch.js';
import { GitError, type Git } from './run-git.js';
import {
  hasStagedChanges,
  parseStatus,
  type FileStatus,
  type RepoStatus,
} from './status.js';

export type StagedSnapshot = {
  branch: string;
  files: string[];
  paths: readonly string[];
  fingerprint: string;
  patch: string;
};

/** Operations on the working tree and the index. */
export type StagingOperations = {
  getStatus: () => Promise<RepoStatus>;
  /** Stages the given paths (relative to the root), deletions included. */
  stage: (paths: readonly string[]) => Promise<void>;
  /** Removes the given paths (relative to the root) from the index. */
  unstage: (paths: readonly string[]) => Promise<void>;
  /** Stages every change in the working tree, new files included. */
  stageAll: () => Promise<void>;
  /** Empties the index, leaving the working tree as it is. */
  unstageAll: () => Promise<void>;
  /**
   * Throws away the unstaged changes of a file: a tracked file goes back to
   * what is in the index, an untracked one is deleted. This cannot be undone.
   */
  discard: (file: Pick<FileStatus, 'path' | 'index'>) => Promise<void>;
  /**
   * Returns the patch of one file: what is staged compared to the last
   * commit, or what is in the working tree compared to the index.
   */
  getDiff: (
    file: Pick<FileStatus, 'path' | 'origPath' | 'index'>,
    options: { staged: boolean },
  ) => Promise<string>;
  applySelection: (
    file: FileStatus,
    staged: boolean,
    patch: string,
    row: number,
  ) => Promise<void>;
  getUncommittedDiff: (files: readonly FileStatus[]) => Promise<string>;
  getStagedSnapshot: (paths?: readonly string[]) => Promise<StagedSnapshot>;
  /** Commits what is staged, optionally including reviewed working files. */
  commit: (message: string, expected?: StagedSnapshot) => Promise<void>;
  /** Adds what is staged to the last commit, keeping its message. */
  amend: () => Promise<void>;
};

/** The user's diff tools and colors would not survive being parsed. */
const DIFF = [
  'diff',
  '--no-color',
  '--no-ext-diff',
  '--no-textconv',
  '--src-prefix=a/',
  '--dst-prefix=b/',
];

export function createStagingOperations(
  git: Git,
  apply: (patch: string) => Promise<string>,
): StagingOperations {
  /**
   * Runs a command that takes paths, which are passed literally: a file
   * named `*.ts` or `:x` is just a file. Only for those commands, because
   * others (e.g. `git stash`) use pathspec patterns internally and break.
   */
  const gitWithPaths: Git = (...args) => git('--literal-pathspecs', ...args);

  async function untrackedDiff(path: string) {
    // Git has nothing to compare an untracked file with, so compare it
    // with an empty file to get it as a patch that adds every line.
    try {
      return await gitWithPaths(
        ...DIFF,
        '--full-index',
        '--no-index',
        '--',
        '/dev/null',
        path,
      );
    } catch (error) {
      // With --no-index, status 1 means "they differ", which they always
      // do. It is also the status of a real failure, which says why.
      if (
        error instanceof GitError &&
        error.exitCode === 1 &&
        error.stderr === ''
      ) {
        return error.stdout;
      }

      throw error;
    }
  }

  async function snapshot(
    paths: readonly string[] = [],
  ): Promise<StagedSnapshot> {
    const status = parseStatus(
      await git(
        '--no-optional-locks',
        'status',
        '--porcelain=v2',
        '--branch',
        '--untracked-files=all',
        '-z',
      ),
    );
    if (status.files.some((file) => file.conflicted))
      throw new Error('Resolve merge conflicts before committing');
    const files = new Set(
      status.files.filter(hasStagedChanges).map((file) => file.path),
    );
    const raw = await git(
      ...DIFF,
      '--cached',
      '--raw',
      '--no-abbrev',
      '-z',
      '--',
    );
    const patches = [await git(...DIFF, '--cached', '--no-textconv', '--')];
    const hashes: string[] = [];
    for (const path of new Set(paths)) {
      const file = status.files.find((item) => item.path === path);
      if (!file) throw new Error('No pending changes for ' + path);
      if (file.worktree === '.') continue;
      files.add(path);
      hashes.push(
        file.worktree === 'D'
          ? 'deleted'
          : await gitWithPaths('hash-object', '--no-filters', '--', path),
      );
      patches.push(
        file.index === '?'
          ? await untrackedDiff(path)
          : await gitWithPaths(...DIFF, '--no-textconv', '--', path),
      );
    }
    if (!files.size)
      throw new Error('Nothing staged. Stage files in Staging first.');
    const patch = patches.join('\n');
    return {
      branch: status.branch.head ?? 'detached HEAD',
      files: [...files],
      paths,
      patch,
      fingerprint: JSON.stringify([
        status.branch.head,
        status.branch.oid,
        raw,
        hashes,
      ]),
    };
  }

  const getDiff: StagingOperations['getDiff'] = async (file, { staged }) => {
    if (staged) {
      // Both sides of a rename, or git shows it as an unrelated new file.
      const paths = file.origPath ? [file.path, file.origPath] : [file.path];
      return gitWithPaths(...DIFF, '--cached', '--', ...paths);
    }

    if (file.index !== '?') {
      return gitWithPaths(...DIFF, '--full-index', '--', file.path);
    }

    return untrackedDiff(file.path);
  };

  return {
    getStagedSnapshot: snapshot,
    async getStatus() {
      // Reading the status must not take locks that would make a git command
      // the user runs in another terminal fail.
      const output = await git(
        '--no-optional-locks',
        'status',
        '--porcelain=v2',
        '--branch',
        // Every new file on its own, not just the directory it is in, so
        // that each one can be reviewed and staged separately.
        '--untracked-files=all',
        '-z',
      );
      return parseStatus(output);
    },

    async stage(paths) {
      await gitWithPaths('add', '--', ...paths);
    },

    async unstage(paths) {
      // Unlike `git restore --staged`, this also works before the first commit.
      await gitWithPaths('reset', '--quiet', '--', ...paths);
    },

    async stageAll() {
      await git('add', '--all');
    },

    async unstageAll() {
      await git('reset', '--quiet');
    },

    async discard(file) {
      if (file.index === '?') {
        await gitWithPaths('clean', '--force', '--', file.path);
      } else {
        await gitWithPaths('restore', '--worktree', '--', file.path);
      }
    },

    getDiff,
    async applySelection(file, staged, patch, row) {
      if (file.conflicted || (staged && file.origPath))
        throw new Error('Use whole-file staging for conflicts and renames');
      if ((await getDiff(file, { staged })) !== patch)
        throw new Error('The diff changed. Review it again.');
      await apply(partialPatch(patch, row, staged));
    },

    async getUncommittedDiff(files) {
      // Keep both patches even when an unstaged edit cancels a staged one.
      const [staged, unstaged] = await Promise.all([
        git(...DIFF, '--cached', '--'),
        git(...DIFF, '--'),
      ]);
      const sections = [];
      if (staged) sections.push('Staged\n' + staged);
      if (unstaged) sections.push('Unstaged\n' + unstaged);
      const untracked = files.filter((file) => file.index === '?');
      if (untracked.length) {
        sections.push('Untracked');
        for (const file of untracked)
          sections.push(await untrackedDiff(file.path));
      }
      return sections.join('\n');
    },

    async commit(message, expected) {
      if (expected) {
        const current = await snapshot(expected.paths);
        if (
          current.fingerprint !== expected.fingerprint ||
          current.patch !== expected.patch
        )
          throw new Error(
            'HEAD or files changed. Review them before committing.',
          );
        if (expected.paths.length)
          await gitWithPaths('add', '--', ...expected.paths);
      }
      await git('commit', '--quiet', '--message', message);
    },

    async amend() {
      await git('commit', '--quiet', '--amend', '--no-edit');
    },
  };
}
