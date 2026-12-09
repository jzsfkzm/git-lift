import path from 'node:path';
import { Box, Text, useInput, useWindowSize } from 'ink';
import { useMemo, useState } from 'react';
import type { Repository } from '../git/repository.js';
import {
  hasUnstagedChanges,
  type BranchInfo,
  type FileStatus,
  type StatusCode,
} from '../git/status.js';
import { scrollWindow } from './scroll-window.js';
import { useStatus } from './use-status.js';

/** Terminal rows taken by everything around the file list. */
const CHROME_ROWS = 8;

export type StatusViewProps = {
  repository: Repository;
  /** Whether key presses are available; without them the view is read-only. */
  interactive: boolean;
};

/**
 * Lists the changed files of a repository and lets the user move through them
 * and stage or unstage the selected one.
 */
export function StatusView({ repository, interactive }: StatusViewProps) {
  const { status, error, run } = useStatus(repository);
  const { rows } = useWindowSize();
  const [cursor, setCursor] = useState(0);

  // Git lists tracked files before untracked ones, so staging a new file would
  // move it. A single order by path keeps every row where it is.
  const files = useMemo(
    () => [...(status?.files ?? [])].sort(byPath),
    [status],
  );
  // The list can shrink under the cursor (e.g. after a commit elsewhere).
  const selected = Math.min(cursor, Math.max(0, files.length - 1));

  useInput(
    (input, key) => {
      if (key.upArrow || input === 'k') {
        setCursor(Math.max(0, selected - 1));
      } else if (key.downArrow || input === 'j') {
        setCursor(Math.min(files.length - 1, selected + 1));
      } else if (input === ' ') {
        const file = files[selected];
        if (file) {
          run(() => toggleStaged(repository, file));
        }
      } else if (input === 'r') {
        run();
      }
    },
    { isActive: interactive },
  );

  if (!status) {
    return error ? (
      <Text color="red">{error}</Text>
    ) : (
      <Text dimColor>Loading…</Text>
    );
  }

  const window = scrollWindow(files.length, selected, rows - CHROME_ROWS);
  const hiddenAbove = window.start;
  const hiddenBelow = files.length - window.end;

  return (
    <Box flexDirection="column">
      <Text>
        <Text bold>{path.basename(repository.root)}</Text>
        {' on '}
        <BranchLabel branch={status.branch} />
      </Text>

      <Box flexDirection="column" marginY={1}>
        {files.length === 0 && (
          <Text dimColor>Nothing to commit, working tree clean</Text>
        )}
        {hiddenAbove > 0 && <Text dimColor>{`  ↑ ${hiddenAbove} more`}</Text>}
        {files.slice(window.start, window.end).map((file, offset) => (
          <FileRow
            key={file.path}
            file={file}
            isSelected={interactive && window.start + offset === selected}
          />
        ))}
        {hiddenBelow > 0 && <Text dimColor>{`  ↓ ${hiddenBelow} more`}</Text>}
      </Box>

      {error && <Text color="red">{error}</Text>}
      {interactive && (
        <Text dimColor>
          ↑/↓ move · space stage/unstage · r refresh · q quit
        </Text>
      )}
    </Box>
  );
}

function BranchLabel({ branch }: { branch: BranchInfo }) {
  const name =
    branch.head ?? `detached HEAD at ${branch.oid?.slice(0, 7) ?? 'unknown'}`;

  return (
    <Text>
      <Text color="cyan">{name}</Text>
      {branch.oid === undefined && <Text dimColor> (no commits yet)</Text>}
      {branch.ahead > 0 && <Text color="green">{` ↑${branch.ahead}`}</Text>}
      {branch.behind > 0 && <Text color="red">{` ↓${branch.behind}`}</Text>}
    </Text>
  );
}

function FileRow({
  file,
  isSelected,
}: {
  file: FileStatus;
  isSelected: boolean;
}) {
  // Same colors as `git status --short`: staged in green, the rest in red.
  const indexColor = file.conflicted || file.index === '?' ? 'red' : 'green';

  return (
    <Text wrap="truncate-middle" bold={isSelected}>
      <Text color="cyan">{isSelected ? '❯' : ' '}</Text>{' '}
      <Text color={indexColor}>{codeLabel(file.index)}</Text>
      <Text color="red">{codeLabel(file.worktree)}</Text>{' '}
      {file.origPath ? `${file.origPath} → ${file.path}` : file.path}
    </Text>
  );
}

function codeLabel(code: StatusCode): string {
  return code === '.' ? ' ' : code;
}

function byPath(a: FileStatus, b: FileStatus): number {
  return a.path < b.path ? -1 : a.path > b.path ? 1 : 0;
}

/** Stages whatever is left to stage; unstages a file that is fully staged. */
function toggleStaged(repository: Repository, file: FileStatus): Promise<void> {
  if (hasUnstagedChanges(file)) {
    return repository.stage([file.path]);
  }

  // A staged rename covers two index entries: the new path and the old one.
  return repository.unstage(
    file.origPath ? [file.path, file.origPath] : [file.path],
  );
}
