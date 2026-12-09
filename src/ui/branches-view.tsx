import { Box, Text, useInput } from 'ink';
import { useCallback, useMemo, useState } from 'react';
import type { Branch } from '../git/branches.js';
import { GraphLine } from './graph.js';
import { moveSelection, scrollAmount } from './navigation.js';
import { Pane, PANE_CHROME_ROWS } from './pane.js';
import { SelectList } from './select-list.js';
import { useLoader } from './use-loader.js';
import { useScroll } from './use-scroll.js';
import { splitColumns, type ViewProps } from './view.js';

export const BRANCHES_HINTS =
  'enter checkout · n new · R rename · d/D delete · m merge';

/** Commits the graph goes back. Older ones only matter in ancient branches. */
const GRAPH_LIMIT = 500;

/**
 * Every branch of the repository on the left. On the right the graph of how
 * they all relate: where they forked, what was merged, how far apart they
 * are. The selected branch stands out in it and is scrolled into view.
 */
/**
 * A local branch whose upstream no longer exists was most likely merged and
 * deleted on the remote. It stays out of sight unless asked for. The branch
 * that is checked out is never hidden: it is where the user is.
 */
function isLeftover(branch: Branch): boolean {
  return branch.upstreamGone && !branch.current;
}

export function BranchesView({
  repository,
  isActive,
  revision,
  width,
  height,
  run,
  ask,
  notify,
}: ViewProps) {
  // The cursor stays on a branch, not on a row: branches come and go around
  // it. Until the user moves it, it is on the branch that is checked out.
  const [cursor, setCursor] = useState<{ ref: string; index: number }>();
  const [showLeftovers, setShowLeftovers] = useState(false);

  const loadBranches = useCallback(
    () => repository.getBranches(),
    [repository],
  );
  const branches = useLoader(loadBranches, revision);
  const all = branches.value;
  const leftovers = useMemo(() => (all ?? []).filter(isLeftover), [all]);
  const list = useMemo(
    () => (all ?? []).filter((it) => showLeftovers || !isLeftover(it)),
    [all, showLeftovers],
  );
  const current = list.find((candidate) => candidate.current);
  const selected = indexOfCursor(list, cursor, current);
  const branch = list[selected];

  // What the list leaves out, the graph leaves out too. Joined into a
  // string so that the graph only loads again when the set changes.
  const excluded = showLeftovers
    ? ''
    : leftovers.map((leftover) => leftover.ref).join('\n');
  const isListLoaded = all !== undefined;
  const loadGraph = useMemo(
    () =>
      // Not before the branches are known: it would show the ones to hide.
      isListLoaded
        ? () =>
            repository.getHistory({
              limit: GRAPH_LIMIT,
              exclude: excluded ? excluded.split('\n') : [],
            })
        : undefined,
    [repository, isListLoaded, excluded],
  );
  const graph = useLoader(loadGraph, revision);
  const rows = graph.value ?? [];
  const remoteBranches = useMemo(
    () =>
      new Set(
        (all ?? [])
          .filter((candidate) => candidate.kind === 'remote')
          .map((candidate) => candidate.name),
      ),
    [all],
  );

  const columns = splitColumns(width);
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
        setShowLeftovers(!showLeftovers);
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
        title={listTitle(list.length, leftovers.length, showLeftovers)}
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
            renderItem={(item) => <BranchLabel branch={item} />}
            emptyText={branches.value ? 'No branches yet' : 'Loading…'}
          />
        )}
      </Pane>
      <Pane
        title={graphTitle(branch, tipRow, graph.value !== undefined)}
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

function BranchLabel({ branch }: { branch: Branch }) {
  // Same colors as `git branch --all`.
  const color = branch.current
    ? 'green'
    : branch.kind === 'remote'
      ? 'red'
      : undefined;

  return (
    <>
      <Text color={color}>
        {branch.current ? '* ' : '  '}
        {branch.name}
      </Text>
      {branch.ahead > 0 && <Text color="green">{` ↑${branch.ahead}`}</Text>}
      {branch.behind > 0 && <Text color="red">{` ↓${branch.behind}`}</Text>}
      {branch.upstreamGone && <Text dimColor> (upstream gone)</Text>}
    </>
  );
}

function graphTitle(
  branch: Branch | undefined,
  tipRow: number,
  isLoaded: boolean,
): string {
  if (!branch || !isLoaded) {
    return 'Graph';
  }

  return tipRow === -1
    ? `Graph · ${branch.name} is older than the last ${GRAPH_LIMIT} commits`
    : `Graph · ${branch.name}`;
}

function listTitle(
  shown: number,
  leftovers: number,
  showLeftovers: boolean,
): string {
  // The key is named here: it only matters when there is something to show.
  return leftovers > 0 && !showLeftovers
    ? `Branches (${shown}) · ${leftovers} gone hidden (h)`
    : `Branches (${shown})`;
}
