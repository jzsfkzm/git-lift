/**
 * One column of a status entry, as printed by `git status --short`:
 * `.` unmodified, `M` modified, `T` type changed, `A` added, `D` deleted,
 * `R` renamed, `C` copied, `U` unmerged, `?` untracked.
 */
export type StatusCode = '.' | 'M' | 'T' | 'A' | 'D' | 'R' | 'C' | 'U' | '?';

export type BranchInfo = {
  /** Current branch name, or `undefined` when HEAD is detached. */
  head: string | undefined;
  /** Current commit, or `undefined` before the first commit. */
  oid: string | undefined;
  /** Upstream branch (e.g. `origin/main`), if one is configured. */
  upstream: string | undefined;
  ahead: number;
  behind: number;
};

export type FileStatus = {
  /** Path relative to the repository root. */
  path: string;
  /** Previous path of a renamed or copied file. */
  origPath?: string;
  /** State of the file in the index, i.e. what is staged. */
  index: StatusCode;
  /** State of the file in the working tree, i.e. what is not staged. */
  worktree: StatusCode;
  /** Whether the file has merge conflicts. */
  conflicted: boolean;
};

export type RepoStatus = {
  branch: BranchInfo;
  files: FileStatus[];
};

const STATUS_CODES = new Set<string>('.MTADRCU?');

/** Whether the file has changes that are not staged yet (or is untracked). */
export function hasUnstagedChanges(file: FileStatus): boolean {
  return file.worktree !== '.';
}

/** Whether the file has changes staged for the next commit. */
export function hasStagedChanges(file: FileStatus): boolean {
  return !file.conflicted && file.index !== '.' && file.index !== '?';
}

/**
 * Parses the output of `git status --porcelain=v2 --branch -z`.
 *
 * @see https://git-scm.com/docs/git-status#_porcelain_format_version_2
 */
export function parseStatus(output: string): RepoStatus {
  const branch: BranchInfo = {
    head: undefined,
    oid: undefined,
    upstream: undefined,
    ahead: 0,
    behind: 0,
  };
  const files: FileStatus[] = [];
  const records = output.split('\0');

  for (let i = 0; i < records.length; i++) {
    const record = records[i];
    if (!record) {
      continue;
    }

    switch (record[0]) {
      case '#':
        parseHeader(record, branch);
        break;

      case '1':
        files.push({
          path: fieldsAfter(record, 8),
          ...parseXY(record),
          conflicted: false,
        });
        break;

      case '2': {
        // With -z the original path follows as a record of its own.
        const origPath = records[++i];
        if (origPath === undefined) {
          throw malformed(record);
        }

        files.push({
          path: fieldsAfter(record, 9),
          origPath,
          ...parseXY(record),
          conflicted: false,
        });
        break;
      }

      case 'u':
        files.push({
          path: fieldsAfter(record, 10),
          ...parseXY(record),
          conflicted: true,
        });
        break;

      case '?':
        files.push({
          path: record.slice(2),
          index: '?',
          worktree: '?',
          conflicted: false,
        });
        break;

      case '!':
        // Ignored files are only listed with --ignored, which we never pass.
        break;

      default:
        throw malformed(record);
    }
  }

  return { branch, files };
}

function parseHeader(record: string, branch: BranchInfo): void {
  const [, key, ...values] = record.split(' ');
  const value = values.join(' ');

  switch (key) {
    case 'branch.oid':
      branch.oid = value === '(initial)' ? undefined : value;
      break;

    case 'branch.head':
      branch.head = value === '(detached)' ? undefined : value;
      break;

    case 'branch.upstream':
      branch.upstream = value;
      break;

    case 'branch.ab': {
      const match = /^\+(\d+) -(\d+)$/.exec(value);
      if (!match) {
        throw malformed(record);
      }

      branch.ahead = Number(match[1]);
      branch.behind = Number(match[2]);
      break;
    }

    default:
      // Headers we do not use (e.g. `# stash`) are safe to skip.
      break;
  }
}

/** Reads the two-letter `XY` field that follows the record type. */
function parseXY(record: string): Pick<FileStatus, 'index' | 'worktree'> {
  const index = record[2];
  const worktree = record[3];
  if (!isStatusCode(index) || !isStatusCode(worktree)) {
    throw malformed(record);
  }

  return { index, worktree };
}

function isStatusCode(value: string | undefined): value is StatusCode {
  return value !== undefined && STATUS_CODES.has(value);
}

/**
 * Returns what follows the first `count` space-separated fields. Paths come
 * last in a record and may themselves contain spaces.
 */
function fieldsAfter(record: string, count: number): string {
  let start = 0;
  for (let field = 0; field < count; field++) {
    start = record.indexOf(' ', start) + 1;
    if (start === 0) {
      throw malformed(record);
    }
  }

  return record.slice(start);
}

function malformed(record: string): Error {
  return new Error(`Unexpected git status record: ${JSON.stringify(record)}`);
}
