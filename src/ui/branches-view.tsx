import { Box, Text, useInput } from 'ink';
import { useCallback, useEffect, useMemo, useState } from 'react';
import type { Branch, Distance } from '../git/branches.js';
import type { HistoryRow } from '../git/history.js';
import { createAncestry } from './ancestry.js';
import { orderBranches } from './branch-order.js';
import { baseBranchOf, describeDistance, formatDistance } from './distance.js';
import { DiffView, diffRows } from './diff-view.js';
import { judgeBranches } from './branch-visibility.js';
import { collapseGraph } from './graph-collapse.js';
import { GraphLine } from './graph.js';
import { trimGraph } from './graph-trim.js';
import { ownCommits } from './own-commits.js';
import { moveSelection, scrollAmount } from './navigation.js';
import { Pane, PANE_CHROME_ROWS } from './pane.js';
import { SelectList } from './select-list.js';
import { scrollWindow } from './scroll-window.js';
import { useLoader } from './use-loader.js';
import { useScroll } from './use-scroll.js';
import type { ViewProps } from './view.js';

export const BRANCHES_HINTS =
  '←/→ pane · enter checkout · f fetch · p pull · P push · h all · n new · R rename · d/D delete · m merge';

/** Commits the graph goes back. Older ones only matter in ancient branches. */
const GRAPH_LIMIT = 500;

/** The least of a name that is worth showing next to the distance. */
const MIN_NAME = 6;

const WORKTREE = 'worktree';
const worktreeRow: HistoryRow = { graph: '', commit: undefined };
const NO_ROWS: readonly HistoryRow[] = [];

/**
 * The branches on the left, their graph in the middle, and the selected
 * commit's diff on the right. The arrows move focus between the panes.
 *
 * The graph includes branches that `judgeBranches` lets in; `h` shows all of
 * them. The list has local branches in the order of the graph.
 *
 * The graph is reduced to the commits that give it its shape
 * (`collapseGraph`) and ends where the oldest branches fork (`trimGraph`),
 * which is what makes the branches easy to tell apart. The commits of the
 * branch that is checked out stay in it. `c` shows every commit. The graph
 * also expands while navigating commits, so none of the loaded commits are
 * skipped.
 */
export function BranchesView({
  repository,
  status,
  isActive,
  setHints,
  revision,
  staleBranches,
  width,
  height,
  run,
  push,
  pull,
  fetch,
  askModel,
  ask,
  notify,
}: ViewProps) {
  // The cursor stays on a branch, not on a row: branches come and go around
  // it. Until the user moves it, it is on the branch that is checked out.
  const [cursor, setCursor] = useState<{ ref: string; index: number }>();
  const [showAll, setShowAll] = useState(false);
  const [isCollapsed, setCollapsed] = useState(true);
  const [focus, setFocus] = useState<'branches' | 'graph' | 'diff'>('branches');
  const [commitCursor, setCommitCursor] = useState<{
    branch: string | undefined;
    key: string;
    /** Keep the old selection until the rewritten history has loaded. */
    previousKey?: string;
  }>();

  const pushInfo = useLoader(repository.getPushInfo, revision);
  const rewordAvailability = useLoader(repository.canRewordCommits, revision);
  function askPush(local: Branch) {
    const info = pushInfo.value;
    if (!info || pushInfo.isLoading || !info.remotes.length) {
      notify({
        kind: 'error',
        text:
          pushInfo.error ??
          (pushInfo.isLoading
            ? 'Loading remotes…'
            : 'No Git remote configured'),
      });
      return;
    }
    const upstream = info.upstreams.get(local.ref);
    function confirm(remote: string) {
      const target = upstream ?? {
        remote,
        ref: local.ref,
        setUpstream: !local.upstream,
      };
      const name = target.ref.slice('refs/heads/'.length);
      ask({
        kind: 'confirm',
        confirmWithPushKey: true,
        question:
          'Push ' +
          local.name +
          ' to ' +
          remote +
          '/' +
          name +
          (target.setUpstream ? ' and set upstream' : '') +
          '?',
        onConfirm: () => push(local, target),
      });
    }
    if (upstream) confirm(upstream.remote);
    else if (info.remotes.length === 1) confirm(info.remotes[0]!);
    else
      ask({
        kind: 'text',
        label: 'Remote (' + info.remotes.join(', ') + ')',
        initialValue: info.remotes.includes('origin') ? 'origin' : '',
        onSubmit: (remote) => {
          if (info.remotes.includes(remote)) confirm(remote);
          else notify({ kind: 'error', text: 'Unknown remote: ' + remote });
        },
      });
  }

  const loadBranches = useCallback(
    () => repository.getBranches(),
    [repository],
  );
  const branches = useLoader(loadBranches, revision);
  const all = branches.value;
  const verdicts = useMemo(
    () => judgeBranches(all ?? [], staleBranches),
    [all, staleBranches],
  );
  const visible = useMemo(
    () =>
      (all ?? []).filter(
        (candidate) => showAll || !verdicts.get(candidate.ref)?.hidden,
      ),
    [all, verdicts, showAll],
  );

  // The graph draws the branches of the list, so it waits for them. Joined
  // into a string so that it only loads again when the set changes.
  const drawn = showAll
    ? undefined
    : visible.map((candidate) => candidate.ref).join('\n');
  const isListLoaded = all !== undefined;
  const loadGraph = useMemo(
    () =>
      isListLoaded
        ? () =>
            repository.getHistory({
              limit: GRAPH_LIMIT,
              ...(drawn !== undefined && {
                branches: drawn ? drawn.split('\n') : [],
              }),
            })
        : undefined,
    [repository, isListLoaded, drawn],
  );
  // While other branches are being drawn the last graph stays: it is the
  // same history, and an empty pane in between would only flicker.
  const graph = useLoader(loadGraph, revision, { keepPrevious: true });
  const history = graph.value ?? NO_ROWS;
  // The order of the list is the order of the commits, which the rows that
  // are left out do not change.
  const tips = useMemo(
    () => visible.map((candidate) => candidate.oid),
    [visible],
  );
  const base = useMemo(() => baseBranchOf(all ?? []), [all]);
  // Show checked-out topic work in full, but collapse the base branch too.
  const checkedOut = visible.find((candidate) => candidate.current);
  const isBase =
    checkedOut &&
    base &&
    (checkedOut.ref === base.ref ||
      checkedOut.upstream === base.ref ||
      (base.kind === 'remote' && base.name.endsWith(`/${checkedOut.name}`)));
  const unpushed = useMemo(() => {
    const ancestry = createAncestry(history);
    const keep = new Set<string>();
    if (checkedOut?.kind === 'local' && checkedOut.upstream) {
      const upstream = visible.find(
        (branch) => branch.ref === checkedOut.upstream,
      );
      if (
        !upstream ||
        !ancestry.has(checkedOut.oid) ||
        !ancestry.has(upstream.oid)
      )
        return keep;
      const pushed = ancestry.of(upstream.oid);
      for (const oid of ancestry.of(checkedOut.oid)) {
        if (!pushed.has(oid)) keep.add(oid);
      }
    }
    return keep;
  }, [history, visible, checkedOut]);
  const graphRows = useMemo(
    () =>
      isCollapsed && focus === 'branches'
        ? collapseGraph(
            trimGraph(history, tips),
            new Set([
              ...unpushed,
              ...(checkedOut && !isBase
                ? ownCommits(history, checkedOut.oid, tips)
                : []),
            ]),
          )
        : history,
    [history, tips, checkedOut, isBase, isCollapsed, focus, unpushed],
  );

  // The list goes by the graph, so the two change together. Until the graph
  // of the branches to list is in, the list stays as it was: listing them
  // first and moving them into place afterwards would be restless.
  const isSettled =
    all !== undefined && !branches.isLoading && !graph.isLoading;
  // The graph draws the remote branches as well, the list is for the local
  // ones: the branches there is something to do with.
  const ordered = useMemo(
    () =>
      orderBranches(visible, history).filter(
        (candidate) => candidate.kind === 'local',
      ),
    [visible, history],
  );
  const [settled, setSettled] = useState<readonly Branch[]>([]);
  if (isSettled && settled !== ordered) {
    setSettled(ordered);
  }
  const list = isSettled ? ordered : settled;
  const hiddenCount = showAll
    ? 0
    : (all ?? []).filter((candidate) => verdicts.get(candidate.ref)?.hidden)
        .length;
  const current = list.find((candidate) => candidate.current);
  const selected = indexOfCursor(list, cursor, current);
  const branch = list[selected];
  const remoteBranches = useMemo(
    () =>
      new Set(
        (all ?? [])
          .filter((candidate) => candidate.kind === 'remote')
          .map((candidate) => candidate.name),
      ),
    [all],
  );

  // How far each branch is from the base: it is of no use for the list, and
  // an older git cannot tell, so it comes in on its own and may not come.
  const baseRef = base?.ref;
  const loadDistances = useMemo(
    () => (baseRef ? () => repository.getDistances(baseRef) : undefined),
    [repository, baseRef],
  );
  const distances = useLoader(loadDistances, revision, {
    keepPrevious: true,
  }).value;
  const distance =
    branch && branch.ref !== baseRef ? distances?.get(branch.ref) : undefined;

  const leftWidth = Math.min(
    width,
    Math.max(0, Math.min(32, Math.max(30, Math.floor(width * 0.25)))),
  );
  const graphWidth = Math.floor((width - leftWidth) / 2);
  const diffWidth = width - leftWidth - graphWidth;
  // Room for a row of the list: not the border, the padding and the cursor.
  const rowWidth = leftWidth - 4 - 2;
  const listHeight = Math.max(0, height - PANE_CHROME_ROWS);
  // Row of the commit the selected branch points at, or -1 when the graph
  // does not go back that far.
  const files = status?.files;
  const dirty = Boolean(files?.length);
  const rows = dirty ? [worktreeRow, ...graphRows] : graphRows;
  const tipRow = rows.findIndex(
    (row) => row.commit && row.commit.oid === branch?.oid,
  );
  const defaultKey =
    dirty && (!branch || branch.current) ? WORKTREE : branch?.oid;
  const keys = rows.map((row) =>
    row === worktreeRow ? WORKTREE : row.commit?.oid,
  );
  const selectable = keys.filter((key) => key !== undefined);
  const matchingCursor =
    commitCursor?.branch === branch?.ref ? commitCursor : undefined;
  const cursorKey =
    matchingCursor &&
    !selectable.includes(matchingCursor.key) &&
    matchingCursor.previousKey &&
    selectable.includes(matchingCursor.previousKey)
      ? matchingCursor.previousKey
      : matchingCursor?.key;
  const selectedKey =
    focus === 'branches'
      ? defaultKey
      : cursorKey && selectable.includes(cursorKey)
        ? cursorKey
        : defaultKey && selectable.includes(defaultKey)
          ? defaultKey
          : selectable[0];
  const commitIndex = selectedKey ? selectable.indexOf(selectedKey) : 0;
  const selectedRow = selectedKey ? keys.indexOf(selectedKey) : -1;
  const canEditMessage =
    focus === 'graph' &&
    isSettled &&
    !graph.error &&
    rows[selectedRow]?.commit !== undefined &&
    status !== undefined &&
    !status.files.some((file) => file.conflicted) &&
    !rewordAvailability.isLoading &&
    rewordAvailability.value === true;
  const hints = [
    '←/→ pane',
    ...(focus === 'branches' && branch && !branch.current
      ? ['enter checkout']
      : focus === 'graph' &&
          rows[selectedRow]?.commit &&
          isSettled &&
          !graph.error
        ? ['enter checkout']
        : []),
    ...(pushInfo.value?.remotes.length && !pushInfo.isLoading
      ? ['f fetch']
      : []),
    ...(status?.branch.upstream ? ['p pull'] : []),
    ...((focus === 'branches' || focus === 'graph') &&
    branch &&
    pushInfo.value?.remotes.length &&
    !pushInfo.isLoading
      ? ['P push']
      : []),
    'h all',
    ...(focus === 'branches' ? ['c commits'] : []),
    ...(canEditMessage ? ['e edit message', 'u/d move', 's squash'] : []),
    ...(focus === 'graph' && selectedKey === WORKTREE
      ? ['c prepare commits']
      : []),
    ...(focus === 'branches' && branch
      ? [
          'n new',
          'R rename',
          ...(!branch.current ? ['d/D delete', 'm merge'] : []),
        ]
      : []),
  ].join(' · ');
  useEffect(() => {
    setHints(hints);
  }, [hints, setHints]);
  const pendingFiles = selectedKey === WORKTREE ? files : undefined;
  const loadDiff = useMemo(() => {
    if (pendingFiles) return () => repository.getUncommittedDiff(pendingFiles);
    return selectedKey
      ? () => repository.getCommitDiff(selectedKey)
      : undefined;
  }, [repository, selectedKey, pendingFiles]);
  const diff = useLoader(loadDiff, revision);
  const diffScroll = useScroll(
    selectedKey ?? '',
    diffRows(diff.value ?? '', diffWidth - 4).length,
    listHeight,
  );
  const scroll = useScroll(
    // Start over when another branch is selected, and when its tip moves.
    `${branch?.ref ?? ''}:${tipRow}:${defaultKey ?? ''}`,
    rows.length,
    listHeight,
    // A tip on the first page is in view without scrolling. Further down,
    // show it with some of what leads up to it.
    selectedKey === WORKTREE || tipRow < listHeight
      ? 0
      : tipRow - Math.floor(listHeight / 3),
  );
  const graphOffset =
    focus === 'branches'
      ? scroll.offset
      : scrollWindow(rows.length, Math.max(0, selectedRow), listHeight).start;

  function checkoutBranch(target: Branch) {
    if (target.current) {
      notify({ kind: 'info', text: `Already on ${target.name}` });
    } else {
      run(async () => {
        await repository.checkout(target);
        setCursor(undefined);
        setCommitCursor({ branch: target.ref, key: target.oid });
      }, `Checked out ${target.name}`);
    }
  }

  useInput(
    (input, key) => {
      if (input === '/') {
        askModel(
          selectedKey === WORKTREE
            ? 'Uncommitted changes'
            : selectedKey
              ? 'Commit ' +
                selectedKey +
                ' ' +
                (rows[selectedRow]?.commit?.subject ?? '')
              : 'Branches',
          diff,
          branch?.name,
        );
        return;
      }
      const moved = moveSelection(
        input,
        key,
        focus === 'graph' ? commitIndex : selected,
        focus === 'graph' ? selectable.length : list.length,
      );
      const scrolled = scrollAmount(input, key, listHeight);

      if (key.leftArrow || key.rightArrow) {
        const panes = ['branches', 'graph', 'diff'] as const;
        const next = Math.max(
          0,
          Math.min(2, panes.indexOf(focus) + (key.rightArrow ? 1 : -1)),
        );
        setFocus(panes[next] ?? 'branches');
      } else if ((key.pageUp || key.pageDown) && focus === 'branches') {
        const index = Math.max(
          0,
          Math.min(list.length - 1, selected + (scrolled ?? 0)),
        );
        const target = list[index];
        setCommitCursor(undefined);
        setCursor(target && { ref: target.ref, index });
      } else if ((key.pageUp || key.pageDown) && focus === 'graph') {
        const destination = Math.max(
          0,
          Math.min(rows.length - 1, selectedRow + (scrolled ?? 0)),
        );
        const candidates = key.pageDown
          ? keys.slice(destination)
          : keys.slice(0, destination + 1).reverse();
        const target =
          candidates.find((candidate) => candidate !== undefined) ??
          (key.pageDown ? selectable.at(-1) : selectable[0]);
        if (target) setCommitCursor({ branch: branch?.ref, key: target });
      } else if (
        focus === 'diff' &&
        (key.upArrow || input === 'k' || key.downArrow || input === 'j')
      ) {
        diffScroll.scrollBy(key.upArrow || input === 'k' ? -1 : 1);
      } else if (moved !== undefined && focus === 'graph') {
        const target = selectable[moved];
        if (target) setCommitCursor({ branch: branch?.ref, key: target });
      } else if (moved !== undefined && focus === 'branches') {
        const target = list[moved];
        setCommitCursor(undefined);
        setCursor(target && { ref: target.ref, index: moved });
      } else if (scrolled !== undefined) {
        if (focus !== 'branches') diffScroll.scrollBy(scrolled);
        else scroll.scrollBy(scrolled);
      } else if (input === 'h') {
        setShowAll(!showAll);
      } else if (input === 'c' && focus === 'branches') {
        setCollapsed(!isCollapsed);
      } else if (
        input === 'c' &&
        focus === 'graph' &&
        selectedKey === WORKTREE
      ) {
        askModel(
          'Uncommitted changes',
          diff,
          branch?.name,
          'Prepare commits for all uncommitted changes, including staged, unstaged and untracked files. Group them into as many logical commits as appropriate.',
        );
      } else if ((input === 'u' || input === 'd') && canEditMessage) {
        const commit = rows[selectedRow]?.commit;
        if (commit) {
          run(
            async () => {
              const rewritten = await repository.moveCommit(
                commit.oid,
                input === 'u' ? 'up' : 'down',
              );
              setCommitCursor({
                branch: branch?.ref,
                key: rewritten,
                previousKey: commit.oid,
              });
            },
            `Moved ${commit.hash} ${input === 'u' ? 'up' : 'down'}`,
          );
        }
      } else if (input === 's' && canEditMessage) {
        const commit = rows[selectedRow]?.commit;
        const parent =
          commit?.parents.length === 1 ? commit.parents[0] : undefined;
        if (commit && parent) {
          run(async () => {
            const [older, newer] = await Promise.all([
              repository.getCommitMessage(parent),
              repository.getCommitMessage(commit.oid),
            ]);
            ask({
              kind: 'text',
              label: `Squash ${commit.hash} into its parent`,
              multiline: true,
              initialValue: `${older}\n\n${newer}`,
              onSubmit: (message) => {
                run(async () => {
                  const rewritten = await repository.squashCommit(
                    commit.oid,
                    message,
                  );
                  setCommitCursor({
                    branch: branch?.ref,
                    key: rewritten,
                    previousKey: commit.oid,
                  });
                }, `Squashed ${commit.hash}`);
              },
            });
          });
        } else if (commit) {
          notify({
            kind: 'error',
            text: 'Cannot squash a root or merge commit',
          });
        }
      } else if (input === 'e' && canEditMessage) {
        const commit = rows[selectedRow]?.commit;
        if (commit) {
          run(async () => {
            const message = await repository.getCommitMessage(commit.oid);
            ask({
              kind: 'text',
              label: `Edit message · ${commit.hash}`,
              multiline: true,
              initialValue: message,
              onSubmit: (edited) => {
                if (edited === message) return;
                run(async () => {
                  const rewritten = await repository.rewordCommit(
                    commit.oid,
                    edited,
                  );
                  setCommitCursor({
                    branch: branch?.ref,
                    key: rewritten,
                    previousKey: commit.oid,
                  });
                }, `Updated message for ${commit.hash}`);
              },
            });
          });
        }
      } else if (key.return && focus === 'graph') {
        const commit = rows[selectedRow]?.commit;
        if (commit && isSettled && !graph.error) {
          const matches = list.filter(
            (candidate) => candidate.oid === commit.oid,
          );
          if (matches.length === 1) {
            checkoutBranch(matches[0]!);
            return;
          }

          run(async () => {
            await repository.checkoutCommit(commit.oid);
            // Keep the selection when detaching removes the current branch.
            if (branch) setCursor({ ref: branch.ref, index: selected });
            setCommitCursor({ branch: branch?.ref, key: commit.oid });
          }, `Checked out ${commit.hash} (detached HEAD)`);
        }
      } else if (input === 'f') {
        fetch();
      } else if (input === 'p') {
        pull();
      } else if (input === 'P' && branch && focus !== 'diff') {
        askPush(branch);
      } else if (!branch || focus !== 'branches') {
        // Every other key acts on the selected branch.
      } else if (key.return) {
        checkoutBranch(branch);
      } else if (input === 'n') {
        ask({
          kind: 'text',
          label: `New branch from ${branch.name}`,
          onSubmit: (name) => {
            run(async () => {
              await repository.createBranch(name, branch.ref);
              setCursor(undefined);
            }, `Created ${name} from ${branch.name}`);
          },
        });
      } else if (input === 'R') {
        ask({
          kind: 'text',
          label: `Rename ${branch.name} to`,
          initialValue: branch.name,
          onSubmit: (name) => {
            run(
              () => repository.renameBranch(branch.name, name),
              `Renamed ${branch.name} to ${name}`,
            );
          },
        });
      } else if (input === 'd' || input === 'D') {
        const force = input === 'D';
        ask({
          kind: 'confirm',
          question: force
            ? `Delete ${branch.name} even if its commits are not merged anywhere?`
            : `Delete the branch ${branch.name}?`,
          onConfirm: () => {
            run(
              () => repository.deleteBranch(branch.name, { force }),
              `Deleted ${branch.name}`,
            );
          },
        });
      } else if (input === 'm') {
        if (branch.current) {
          notify({
            kind: 'error',
            text: 'A branch cannot be merged into itself',
          });
        } else {
          ask({
            kind: 'confirm',
            question: `Merge ${branch.name} into ${current?.name ?? 'the detached HEAD'}?`,
            onConfirm: () => {
              run(() => repository.merge(branch.ref), `Merged ${branch.name}`);
            },
          });
        }
      }
    },
    { isActive },
  );

  return (
    <Box width={width} height={height}>
      <Pane
        title={listTitle(list.length, hiddenCount, showAll)}
        width={leftWidth}
        height={height}
        isFocused={isActive && focus === 'branches'}
      >
        {branches.error ? (
          <Text color="red">{branches.error}</Text>
        ) : (
          <SelectList
            items={list}
            selected={selected}
            height={listHeight}
            showCursor={isActive && focus === 'branches'}
            getKey={(item) => item.ref}
            renderItem={(item) => (
              <BranchLabel
                branch={item}
                isGone={verdicts.get(item.ref)?.gone ?? false}
                distance={
                  item.ref === baseRef ? undefined : distances?.get(item.ref)
                }
                width={rowWidth}
              />
            )}
            emptyText={isSettled ? 'No branches yet' : 'Loading…'}
          />
        )}
      </Pane>
      <Pane
        title={graphTitle(
          branch,
          tipRow,
          graph.value !== undefined,
          isCollapsed && focus === 'branches',
          distance && base && describeDistance(distance, base.name),
          focus !== 'branches',
        )}
        width={graphWidth}
        height={height}
        isFocused={isActive && focus === 'graph'}
      >
        {graph.error ? (
          <Text color="red">{graph.error}</Text>
        ) : (
          rows.slice(graphOffset, graphOffset + listHeight).map((row, index) =>
            row === worktreeRow ? (
              <Text
                key={WORKTREE}
                wrap="truncate-end"
                color="yellow"
                inverse={selectedKey === WORKTREE}
              >
                Uncommitted changes ({files?.length})
              </Text>
            ) : (
              <GraphLine
                key={`${row.commit?.oid ?? row.graph}:${index}`}
                row={row}
                remoteBranches={remoteBranches}
                highlighted={branch}
                selected={
                  focus === 'branches'
                    ? undefined
                    : row.commit !== undefined && row.commit.oid === selectedKey
                }
              />
            ),
          )
        )}
      </Pane>
      <Pane
        title="Diff"
        width={diffWidth}
        height={height}
        isFocused={isActive && focus === 'diff'}
      >
        {diff.error ? (
          <Text color="red">{diff.error}</Text>
        ) : (
          <DiffView
            text={diff.value ?? ''}
            width={diffWidth - 4}
            offset={diffScroll.offset}
            height={listHeight}
          />
        )}
      </Pane>
    </Box>
  );
}

/** Finds the row the cursor is on in a list that may have changed. */
function indexOfCursor(
  list: readonly Branch[],
  cursor: { ref: string; index: number } | undefined,
  current: Branch | undefined,
): number {
  if (!cursor) {
    return current ? list.indexOf(current) : 0;
  }

  const index = list.findIndex((candidate) => candidate.ref === cursor.ref);
  // The branch is gone (deleted, renamed): stay on the row it was on.
  return index === -1
    ? Math.min(cursor.index, Math.max(0, list.length - 1))
    : index;
}

function BranchLabel({
  branch,
  isGone,
  distance,
  width,
}: {
  branch: Branch;
  /** Whether the branch it tracks is deleted on the remote. */
  isGone: boolean;
  /** How far the branch is from the base, when it is known. */
  distance: Distance | undefined;
  /** Room for the row: the distance goes to its right end. */
  width: number;
}) {
  // Same color as `git branch`.
  const color = branch.current ? 'green' : undefined;

  const mark = branch.current ? '* ' : '  ';
  const upstream = [
    ...(branch.ahead > 0 ? [` ↑${branch.ahead}`] : []),
    ...(branch.behind > 0 ? [` ↓${branch.behind}`] : []),
  ];
  const gone = isGone ? ' (remote gone)' : '';
  const aside = distance ? formatDistance(distance) : '';

  // Whatever is there is a row of text and cannot be cut at the end of the
  // name, so the name is cut to make room for the rest.
  const rest = upstream.join('').length + gone.length;
  const room = width - mark.length - rest - (aside ? aside.length + 2 : 0);
  const showsAside = aside !== '' && room >= MIN_NAME;
  const name =
    branch.name.length > room && showsAside
      ? `${branch.name.slice(0, room - 1)}…`
      : branch.name;
  const gap = width - (mark + name).length - rest - aside.length;

  return (
    <>
      <Text color={color}>
        {mark}
        {name}
      </Text>
      {branch.ahead > 0 && <Text color="green">{` ↑${branch.ahead}`}</Text>}
      {branch.behind > 0 && <Text color="red">{` ↓${branch.behind}`}</Text>}
      {/* Not dimmed: these are the ones to clean up. */}
      {gone && <Text color="yellow">{gone}</Text>}
      {showsAside && (
        <Text dimColor={aside === '='}>
          {' '.repeat(Math.max(2, gap))}
          {aside}
        </Text>
      )}
    </>
  );
}

function graphTitle(
  branch: Branch | undefined,
  tipRow: number,
  isLoaded: boolean,
  isCollapsed: boolean,
  /** How far the branch is from the base, in words. */
  distance: string | undefined,
  navigatingCommits: boolean,
): string {
  // The key is named here, as for `h` in the list.
  const mode = navigatingCommits
    ? 'select commit'
    : isCollapsed
      ? 'collapsed (c)'
      : 'all commits (c)';
  if (!branch || !isLoaded) {
    return `Graph · ${mode}`;
  }

  return tipRow === -1
    ? `Graph · ${branch.name} is older than the last ${GRAPH_LIMIT} commits`
    : `Graph · ${[branch.name, distance, mode].filter(Boolean).join(' · ')}`;
}

function listTitle(shown: number, hidden: number, showAll: boolean): string {
  // The key is named here as well: this is where the reason to press it is.
  if (hidden > 0) {
    return `Branches (${shown}) · ${hidden} hidden (h)`;
  }

  return showAll ? `Branches (${shown}) · all (h)` : `Branches (${shown})`;
}
