import { Box, Text, useInput } from 'ink';
import { useCallback, useMemo, useState } from 'react';
import type { Branch, Distance } from '../git/branches.js';
import type { HistoryRow } from '../git/history.js';
import { orderBranches } from './branch-order.js';
import { baseBranchOf, describeDistance, formatDistance } from './distance.js';
import { judgeBranches, type BranchVisibility } from './branch-visibility.js';
import { collapseGraph } from './graph-collapse.js';
import { GraphLine } from './graph.js';
import { trimGraph } from './graph-trim.js';
import { ownCommits } from './own-commits.js';
import { moveSelection, scrollAmount } from './navigation.js';
import { Pane, PANE_CHROME_ROWS } from './pane.js';
import { SelectList } from './select-list.js';
import { useLoader } from './use-loader.js';
import { useScroll } from './use-scroll.js';
import { splitColumns, type ViewProps } from './view.js';

export const BRANCHES_HINTS =
  'enter checkout · h all · n new · R rename · d/D delete · m merge';

/** Commits the graph goes back. Older ones only matter in ancient branches. */
const GRAPH_LIMIT = 500;

/** The least of a name that is worth showing next to the distance. */
const MIN_NAME = 6;

const NO_ROWS: readonly HistoryRow[] = [];

/**
 * The branches of the repository on the left. On the right the graph of how
 * they relate: where they forked, what was merged, how far apart they are.
 * The selected branch stands out in it and is scrolled into view.
 *
 * Both panes are about the branches that `judgeBranches` lets in, which in a
 * shared repository are few among many. `h` shows all of them. The list
 * has the local branches and then the remote ones, both in the order of the
 * graph, so going down either goes down the graph.
 *
 * The graph is reduced to the commits that give it its shape
 * (`collapseGraph`) and ends where the oldest branches fork (`trimGraph`),
 * which is what makes the branches easy to tell apart. The commits of the
 * branch that is checked out stay in it. `c` shows every commit.
 */
export function BranchesView({
  repository,
  isActive,
  revision,
  staleBranches,
  width,
  height,
  run,
  ask,
  notify,
}: ViewProps) {
  // The cursor stays on a branch, not on a row: branches come and go around
  // it. Until the user moves it, it is on the branch that is checked out.
  const [cursor, setCursor] = useState<{ ref: string; index: number }>();
  const [showAll, setShowAll] = useState(false);
  const [isCollapsed, setCollapsed] = useState(true);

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
  // The work on the branch that is checked out is shown in full, the rest
  // only as far as it gives the graph its shape.
  const checkedOut = visible.find((candidate) => candidate.current);
  const rows = useMemo(
    () =>
      isCollapsed
        ? collapseGraph(
            trimGraph(history, tips),
            checkedOut && ownCommits(history, checkedOut.oid, tips),
          )
        : history,
    [history, tips, checkedOut, isCollapsed],
  );

  // The list goes by the graph, so the two change together. Until the graph
  // of the branches to list is in, the list stays as it was: listing them
  // first and moving them into place afterwards would be restless.
  const isSettled =
    all !== undefined && !branches.isLoading && !graph.isLoading;
  const ordered = useMemo(
    () => orderBranches(visible, history),
    [visible, history],
  );
  const [settled, setSettled] = useState<readonly Branch[]>([]);
  if (isSettled && settled !== ordered) {
    setSettled(ordered);
  }
  const list = isSettled ? ordered : settled;
  const hiddenCount = (all?.length ?? list.length) - list.length;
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
  const base = useMemo(() => baseBranchOf(all ?? []), [all]);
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

  const columns = splitColumns(width);
  // Room for a row of the list: not the border, the padding and the cursor.
  const rowWidth = columns.left - 4 - 2;
  const listHeight = Math.max(0, height - PANE_CHROME_ROWS);
  // Row of the commit the selected branch points at, or -1 when the graph
  // does not go back that far.
  const tipRow = rows.findIndex((row) => row.commit?.oid === branch?.oid);
  const scroll = useScroll(
    // Start over when another branch is selected, and when its tip moves.
    `${branch?.ref ?? ''}:${tipRow}`,
    rows.length,
    listHeight,
    // A tip on the first page is in view without scrolling. Further down,
    // show it with some of what leads up to it.
    tipRow < listHeight ? 0 : tipRow - Math.floor(listHeight / 3),
  );

  const remoteOnly = (action: string) => {
    notify({
      kind: 'error',
      text: `Only local branches can be ${action}: check this one out first`,
    });
  };

  useInput(
    (input, key) => {
      const moved = moveSelection(input, key, selected, list.length);
      const scrolled = scrollAmount(input, key, listHeight);

      if (moved !== undefined) {
        const target = list[moved];
        setCursor(target && { ref: target.ref, index: moved });
      } else if (scrolled !== undefined) {
        scroll.scrollBy(scrolled);
      } else if (input === 'h') {
        setShowAll(!showAll);
      } else if (input === 'c') {
        setCollapsed(!isCollapsed);
      } else if (!branch) {
        // Every other key acts on the selected branch.
      } else if (key.return) {
        if (branch.current) {
          notify({ kind: 'info', text: `Already on ${branch.name}` });
        } else {
          run(async () => {
            await repository.checkout(branch);
            // Follow the checkout: for a remote branch that is a new row.
            setCursor(undefined);
          }, `Checked out ${branch.name}`);
        }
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
        if (branch.kind === 'remote') {
          remoteOnly('renamed');
        } else {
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
        }
      } else if (input === 'd' || input === 'D') {
        const force = input === 'D';
        if (branch.kind === 'remote') {
          remoteOnly('deleted');
        } else {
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
        }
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
        width={columns.left}
        height={height}
        isFocused={isActive}
      >
        {branches.error ? (
          <Text color="red">{branches.error}</Text>
        ) : (
          <SelectList
            items={list}
            selected={selected}
            height={listHeight}
            showCursor={isActive}
            getKey={(item) => item.ref}
            renderItem={(item) => (
              <BranchLabel
                branch={item}
                verdict={verdicts.get(item.ref)}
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
          isCollapsed,
          distance && base && describeDistance(distance, base.name),
        )}
        width={columns.right}
        height={height}
      >
        {graph.error ? (
          <Text color="red">{graph.error}</Text>
        ) : (
          rows
            .slice(scroll.offset, scroll.offset + listHeight)
            .map((row, index) => (
              <GraphLine
                key={scroll.offset + index}
                row={row}
                remoteBranches={remoteBranches}
                highlighted={branch}
              />
            ))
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
  verdict,
  distance,
  width,
}: {
  branch: Branch;
  verdict: BranchVisibility | undefined;
  /** How far the branch is from the base, when it is known. */
  distance: Distance | undefined;
  /** Room for the row: the distance goes to its right end. */
  width: number;
}) {
  // Same colors as `git branch --all`.
  const color = branch.current
    ? 'green'
    : branch.kind === 'remote'
      ? 'red'
      : undefined;

  const mark = branch.current ? '* ' : '  ';
  const upstream = [
    ...(branch.ahead > 0 ? [` ↑${branch.ahead}`] : []),
    ...(branch.behind > 0 ? [` ↓${branch.behind}`] : []),
  ];
  const gone = verdict?.gone
    ? branch.kind === 'local'
      ? ' (upstream gone)'
      : ' (gone)'
    : '';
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
      {/* Dimmed: only on screen because everything was asked for. */}
      <Text color={color} dimColor={verdict?.hidden}>
        {mark}
        {name}
      </Text>
      {branch.ahead > 0 && <Text color="green">{` ↑${branch.ahead}`}</Text>}
      {branch.behind > 0 && <Text color="red">{` ↓${branch.behind}`}</Text>}
      {gone && <Text dimColor>{gone}</Text>}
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
): string {
  // The key is named here, as for `h` in the list.
  const mode = isCollapsed ? 'collapsed (c)' : 'all commits (c)';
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
