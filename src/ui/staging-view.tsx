import { patchTargets } from '../git/partial-patch.js';
import { Box, Text, useInput } from 'ink';
import { useMemo, useState } from 'react';
import {
  hasStagedChanges,
  hasUnstagedChanges,
  type FileStatus,
} from '../git/status.js';
import { diffRows, DiffView } from './diff-view.js';
import { moveSelection, scrollAmount } from './navigation.js';
import { Pane, PANE_CHROME_ROWS } from './pane.js';
import { SelectList } from './select-list.js';
import { useLoader } from './use-loader.js';
import { useScroll } from './use-scroll.js';
import type { ViewProps } from './view.js';

export const STAGING_HINTS =
  '←/→ pane · space stage · d diff · a/u all · X discard · c commit · A amend';

type ListId = 'unstaged' | 'staged';

const STAGING_MESSAGE_MS = 2500;

/**
 * The selected diff sits between the two file lists. Its source list
 * determines whether acting on a change stages or unstages it.
 */
export function StagingView({
  repository,
  status,
  isActive,
  revision,
  width,
  height,
  run,
  askModel,
  ask,
  notify,
}: ViewProps) {
  const [focus, setFocus] = useState<ListId>('unstaged');
  const [inDiff, setInDiff] = useState(false);
  const [cursors, setCursors] = useState({ unstaged: 0, staged: 0 });

  // Git lists tracked files before untracked ones, so staging a new file would
  // move it. A single order by path keeps every row where it is.
  const lists = useMemo(() => {
    const files = [...(status?.files ?? [])].sort(byPath);
    return {
      unstaged: files.filter(hasUnstagedChanges),
      staged: files.filter(hasStagedChanges),
    };
  }, [status]);

  // An empty list has nothing to act on: work in the other one instead.
  const other = focus === 'unstaged' ? 'staged' : 'unstaged';
  const active =
    lists[focus].length === 0 && lists[other].length > 0 ? other : focus;
  // Keep the new focus when the empty list gains files again.
  if (active !== focus) {
    setFocus(active);
  }
  const isStaged = active === 'staged';
  // Follow the selected file across refreshes, even if another file
  // appears above it while the user is in Branches.
  const [previous, setPrevious] = useState({ lists, active });
  if (previous.lists !== lists || previous.active !== active) {
    setPrevious({ lists, active });
    if (previous.active === active) {
      const path = previous.lists[active][cursors[active]]?.path;
      const index = lists[active].findIndex((file) => file.path === path);
      if (index >= 0 && index !== cursors[active]) {
        setCursors({ ...cursors, [active]: index });
      }
    }
  }
  const selected = Math.min(
    cursors[active],
    Math.max(0, lists[active].length - 1),
  );
  const file = lists[active][selected];

  const { path, origPath, index } = file ?? {};
  const loadDiff = useMemo(
    () =>
      path === undefined || index === undefined
        ? undefined
        : () =>
            repository.getDiff({ path, origPath, index }, { staged: isStaged }),
    [repository, path, origPath, index, isStaged],
  );
  const diff = useLoader(loadDiff, revision);

  const targets = useMemo(() => patchTargets(diff.value ?? ''), [diff.value]);
  const [cursor, setCursor] = useState(0);
  const position = Math.min(cursor, Math.max(0, targets.length - 1));
  const target = targets[position];
  const fileKey = active + ':' + (path ?? '');
  const [previousKey, setPreviousKey] = useState(fileKey);
  if (previousKey !== fileKey) {
    setPreviousKey(fileKey);
    setCursor(0);
    setInDiff(false);
  }

  const listWidth = Math.min(42, Math.floor(width / 4));
  const diffHeight = Math.max(0, height - PANE_CHROME_ROWS);
  const visibleRows = Math.max(1, diffHeight - Number(inDiff));
  const rows = useMemo(
    () => diffRows(diff.value ?? '', width - 2 * listWidth - 4),
    [diff.value, width, listWidth],
  );
  const diffLineCount = rows.length;
  const screenRow = (row: number) => rows.findIndex((item) => item.row === row);
  const scroll = useScroll(fileKey, diffLineCount, visibleRows);

  const offset =
    inDiff && target
      ? Math.max(
          screenRow(target.row) - visibleRows + 1,
          Math.min(scroll.offset, screenRow(target.row)),
        )
      : scroll.offset;

  function enterDiff() {
    if (inDiff || !file) return;
    if (
      !target ||
      screenRow(target.row) < scroll.offset ||
      screenRow(target.row) >= scroll.offset + visibleRows
    ) {
      const first = targets.findIndex(
        (item) => screenRow(item.row) >= scroll.offset,
      );
      setCursor(first < 0 ? Math.max(0, targets.length - 1) : first);
    }
    setInDiff(true);
  }

  useInput(
    (input, key) => {
      if (input === '/') {
        askModel(file ? active + ' · ' + file.path : 'Staging', diff);
        return;
      }
      const moved = moveSelection(input, key, selected, lists[active].length);
      const scrolled = scrollAmount(input, key, diffHeight);

      if (input === 'd') {
        enterDiff();
      } else if (key.tab) {
        setInDiff(false);
        setFocus(other);
      } else if (key.leftArrow || key.rightArrow) {
        const side = key.leftArrow ? 'unstaged' : 'staged';
        if (inDiff) {
          if (lists[side].length > 0) {
            setInDiff(false);
            setFocus(side);
          }
        } else if (side !== active) {
          enterDiff();
        }
      } else if (inDiff && target) {
        const step = moveSelection(input, key, position, targets.length);
        if (step !== undefined || scrolled !== undefined) {
          const next =
            step ??
            Math.max(
              0,
              Math.min(targets.length - 1, position + (scrolled ?? 0)),
            );
          setCursor(next);
          scroll.scrollBy(
            offset -
              scroll.offset +
              screenRow(targets[next]!.row) -
              screenRow(target.row),
          );
        } else if (input === ' ' || key.return || input === 'h') {
          const patch = diff.value;
          if (!file || !patch || diff.isLoading) return;
          const row = input === 'h' ? target.hunk : target.row;
          run(
            () => repository.applySelection(file, isStaged, patch, row),
            (row === target.hunk ? 'Hunk' : 'Line') +
              (isStaged ? ' unstaged' : ' staged'),
            STAGING_MESSAGE_MS,
          );
        }
      } else if (scrolled !== undefined) {
        scroll.scrollBy(scrolled);
      } else if (inDiff) {
        if (key.upArrow || input === 'k') scroll.scrollBy(-1);
        if (key.downArrow || input === 'j') scroll.scrollBy(1);
      } else if (moved !== undefined) {
        setCursors({ ...cursors, [active]: moved });
      } else if (input === ' ' || key.return) {
        if (file) {
          run(
            () =>
              isStaged
                ? repository.unstage(pathsOf(file))
                : repository.stage([file.path]),
            isStaged ? 'File unstaged' : 'File staged',
            STAGING_MESSAGE_MS,
          );
        }
      } else if (input === 'a') {
        run(() => repository.stageAll());
      } else if (input === 'u') {
        run(() => repository.unstageAll());
      } else if (input === 'X') {
        if (file && !isStaged) {
          ask({
            kind: 'confirm',
            question:
              file.index === '?'
                ? `Delete the new file ${file.path}? This cannot be undone.`
                : `Discard the unstaged changes to ${file.path}? This cannot be undone.`,
            onConfirm: () => {
              run(() => repository.discard(file));
            },
          });
        } else if (file) {
          notify({ kind: 'error', text: 'Unstage the file to discard it' });
        }
      } else if (input === 'c') {
        if (lists.staged.length === 0) {
          notify({ kind: 'error', text: 'Nothing is staged to commit' });
        } else {
          ask({
            kind: 'text',
            label: 'Commit message',
            onSubmit: (message) => {
              run(() => repository.commit(message), 'Committed');
            },
          });
        }
      } else if (input === 'A') {
        if (lists.staged.length === 0) {
          notify({ kind: 'error', text: 'Nothing is staged to amend with' });
        } else {
          ask({
            kind: 'confirm',
            question: 'Add the staged changes to the last commit?',
            onConfirm: () => {
              run(() => repository.amend(), 'Amended the last commit');
            },
          });
        }
      }
    },
    { isActive },
  );

  const back = isStaged ? '→ back' : '← back';
  const renderList = (id: ListId) => (
    <Pane
      title={`${id === 'unstaged' ? 'Unstaged' : 'Staged'} (${lists[id].length})`}
      width={listWidth}
      height={height}
      isFocused={isActive && !inDiff && active === id}
    >
      <SelectList
        items={lists[id]}
        selected={id === active ? selected : cursors[id]}
        height={diffHeight}
        showCursor={isActive && !inDiff && active === id}
        getKey={(item) => item.path}
        renderItem={(item) => <FileLabel file={item} list={id} />}
        emptyText={id === 'unstaged' ? 'No unstaged changes' : 'Nothing staged'}
      />
    </Pane>
  );

  return (
    <Box width={width} height={height}>
      {renderList('unstaged')}
      <Pane
        title={file ? `Diff · ${describe(file, active)}` : 'Diff'}
        width={width - 2 * listWidth}
        isFocused={isActive && inDiff}
        height={height}
      >
        {diff.error ? (
          <Text color="red">{diff.error}</Text>
        ) : !file ? (
          <Text dimColor>
            {status ? 'Nothing to commit, working tree clean' : 'Loading…'}
          </Text>
        ) : diff.value === '' ? (
          <Text dimColor>No changes to show</Text>
        ) : (
          <DiffView
            text={diff.value ?? ''}
            width={width - 2 * listWidth - 4}
            offset={offset}
            height={visibleRows}
            selectedRow={inDiff ? target?.row : undefined}
          />
        )}
        {inDiff && (
          <Text color="cyan" wrap="truncate-end">
            {target
              ? `space ${isStaged ? 'unstage' : 'stage'} ${target.row === target.hunk ? 'hunk' : 'line'} · h hunk · ${back}`
              : `${back} · whole file only`}
          </Text>
        )}
      </Pane>
      {renderList('staged')}
    </Box>
  );
}

function FileLabel({ file, list }: { file: FileStatus; list: ListId }) {
  // Same colors as `git status --short`: staged in green, the rest in red.
  return list === 'staged' ? (
    <>
      <Text color="green">{file.index}</Text> {describe(file, list)}
    </>
  ) : (
    <>
      {/* Git has seven codes for the ways two sides can conflict. */}
      <Text color="red">{file.conflicted ? 'U' : file.worktree}</Text>{' '}
      {file.path}
    </>
  );
}

/** A staged rename is shown with where the file came from. */
function describe(file: FileStatus, list: ListId): string {
  return list === 'staged' && file.origPath
    ? `${file.origPath} → ${file.path}`
    : file.path;
}

/** A staged rename covers two index entries: the new path and the old one. */
function pathsOf(file: FileStatus): string[] {
  return file.origPath ? [file.path, file.origPath] : [file.path];
}

function byPath(a: FileStatus, b: FileStatus): number {
  return a.path < b.path ? -1 : a.path > b.path ? 1 : 0;
}
