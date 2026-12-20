import { Box, Text, useInput } from 'ink';
import { useCallback, useMemo, useState } from 'react';
import type { Stash } from '../git/stashes.js';
import { diffRows, DiffView } from './diff-view.js';
import { formatAge } from './format-age.js';
import { moveSelection, scrollAmount } from './navigation.js';
import { Pane, PANE_CHROME_ROWS } from './pane.js';
import { SelectList } from './select-list.js';
import { useLoader } from './use-loader.js';
import { useScroll } from './use-scroll.js';
import { splitColumns, type ViewProps } from './view.js';

export const STASHES_HINTS =
  's stash · S stash with new files · a apply · p pop · d drop';

/**
 * The changes put aside for later on the left, what the selected stash holds
 * on the right.
 */
export function StashesView({
  repository,
  isActive,
  revision,
  width,
  height,
  run,
  askModel,
  ask,
}: ViewProps) {
  const [cursor, setCursor] = useState(0);

  const loadStashes = useCallback(() => repository.getStashes(), [repository]);
  const stashes = useLoader(loadStashes, revision);
  const list = stashes.value ?? [];
  // The list can shrink under the cursor.
  const selected = Math.min(cursor, Math.max(0, list.length - 1));
  const stash = list[selected];

  const oid = stash?.oid;
  const loadDiff = useMemo(
    () =>
      oid === undefined ? undefined : () => repository.getStashDiff({ oid }),
    [repository, oid],
  );
  const diff = useLoader(loadDiff, revision);

  const columns = splitColumns(width);
  const listHeight = Math.max(0, height - PANE_CHROME_ROWS);
  const diffLineCount = useMemo(
    () => diffRows(diff.value ?? '', columns.right - 4).length,
    [diff.value, columns.right],
  );
  const scroll = useScroll(oid ?? '', diffLineCount, listHeight);

  const save = (includeUntracked: boolean) => {
    ask({
      kind: 'text',
      label: includeUntracked
        ? 'Message for the stash, new files included (optional)'
        : 'Message for the stash (optional)',
      allowEmpty: true,
      onSubmit: (message) => {
        run(
          () => repository.stash({ message, includeUntracked }),
          'Stashed the changes',
        );
      },
    });
  };

  useInput(
    (input, key) => {
      if (input === '/') {
        askModel(stash ? stash.ref + ' · ' + stash.message : 'Stashes', diff);
        return;
      }
      const moved = moveSelection(input, key, selected, list.length);
      const scrolled = scrollAmount(input, key, listHeight);

      if (moved !== undefined) {
        setCursor(moved);
      } else if (scrolled !== undefined) {
        scroll.scrollBy(scrolled);
      } else if (input === 's' || input === 'S') {
        save(input === 'S');
      } else if (!stash) {
        // Every other key acts on the selected stash.
      } else if (input === 'a') {
        run(() => repository.applyStash(stash), `Applied ${stash.ref}`);
      } else if (input === 'p') {
        run(() => repository.popStash(stash), `Popped ${stash.ref}`);
      } else if (input === 'd') {
        ask({
          kind: 'confirm',
          question: `Drop ${stash.ref} (${stash.message})? Its changes will be lost.`,
          onConfirm: () => {
            run(() => repository.dropStash(stash), `Dropped ${stash.ref}`);
          },
        });
      }
    },
    { isActive },
  );

  return (
    <Box width={width} height={height}>
      <Pane
        title={`Stashes (${list.length})`}
        width={columns.left}
        height={height}
        isFocused={isActive}
      >
        {stashes.error ? (
          <Text color="red">{stashes.error}</Text>
        ) : (
          <SelectList
            items={list}
            selected={selected}
            height={listHeight}
            showCursor={isActive}
            getKey={(item) => item.oid}
            renderItem={(item) => <StashLabel stash={item} />}
            emptyText={stashes.value ? 'No stashes' : 'Loading…'}
          />
        )}
      </Pane>
      <Pane
        title={stash ? `Changes · ${stash.ref}` : 'Changes'}
        width={columns.right}
        height={height}
      >
        {diff.error ? (
          <Text color="red">{diff.error}</Text>
        ) : (
          <DiffView
            text={diff.value ?? ''}
            width={columns.right - 4}
            offset={scroll.offset}
            height={listHeight}
          />
        )}
      </Pane>
    </Box>
  );
}

function StashLabel({ stash }: { stash: Stash }) {
  const details = [stash.branch, formatAge(stash.createdAt)].filter(Boolean);

  return (
    <>
      {stash.message}
      <Text dimColor>{` · ${details.join(', ')}`}</Text>
    </>
  );
}
