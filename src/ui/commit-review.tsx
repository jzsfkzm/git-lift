import { Box, Text, useInput } from 'ink';
import { useState } from 'react';
import wrap from 'wrap-ansi';
import type { Plan } from '../git/commit-plan.js';
import { cleanOutput } from '../models.js';
import { moveSelection, scrollAmount } from './navigation.js';
import { Pane, PANE_CHROME_ROWS } from './pane.js';
import { PromptLine } from './prompt.js';
import { scrollWindow } from './scroll-window.js';
import { useScroll } from './use-scroll.js';

export function CommitReview({
  plan,
  width,
  height,
  approve,
  cancel,
}: {
  plan: Plan;
  width: number;
  height: number;
  approve: (plan: Plan) => void;
  cancel: () => void;
}) {
  const [groups, setGroups] = useState(plan.groups);
  const [selected, select] = useState(0);
  const [editing, edit] = useState(false);
  const group = groups[selected]!;
  const listRows = Math.min(groups.length, Math.max(1, Math.floor(height / 3)));
  const { start, end } = scrollWindow(groups.length, selected, listRows);
  const rows = Math.max(1, height - PANE_CHROME_ROWS - listRows - 2);
  const detail = [
    group.message,
    ...group.changes.map(
      (c) =>
        JSON.stringify(c.path) +
        (c.staged
          ? ' (staged)'
          : c.ranges
            ? ' (selected lines)'
            : c.block
              ? ' (block ' + c.block + ')'
              : c.hunk
                ? ' (hunk ' + c.hunk + ')'
                : ' (whole file)'),
    ),
    '',
    ...group.changes.map((c) => c.patch),
  ].join('\n');
  const lines = wrap(cleanOutput(detail), Math.max(1, width - 4), {
    hard: true,
    trim: false,
  }).split('\n');
  const scroll = useScroll(
    String(selected) + '/' + groups.length,
    lines.length,
    rows,
  );
  useInput(
    (input, key) => {
      const next = moveSelection(input, key, selected, groups.length);
      const amount = scrollAmount(input, key, rows);
      if (next !== undefined) select(next);
      else if (amount !== undefined) scroll.scrollBy(amount);
      else if (key.escape || input === 'q') cancel();
      else if (input === 'e') edit(true);
      else if (input === 'x' && groups.length > 1) {
        setGroups(groups.filter((_, i) => i !== selected));
        select(Math.min(selected, groups.length - 2));
      } else if (input === 'm' && selected > 0) {
        const previous = groups[selected - 1]!;
        setGroups([
          ...groups.slice(0, selected - 1),
          { ...previous, changes: [...previous.changes, ...group.changes] },
          ...groups.slice(selected + 1),
        ]);
        select(selected - 1);
        edit(true);
      } else if (key.return) approve({ ...plan, groups });
    },
    { isActive: !editing },
  );
  return (
    <Box flexDirection="column" width={width} height={height}>
      <Pane
        title={'Review commits · ' + (plan.branch.head ?? 'detached HEAD')}
        width={width}
        height={height - 1}
        isFocused
      >
        {groups.slice(start, end).map((item, i) => (
          <Text key={i} inverse={start + i === selected} wrap="truncate-end">
            {start + i + 1}. {item.message}
          </Text>
        ))}
        <Text dimColor wrap="truncate-end">
          Commit {selected + 1}/{groups.length} · J/K scroll ·{' '}
          {scroll.offset + 1}/{lines.length}
        </Text>
        {lines.slice(scroll.offset, scroll.offset + rows).map((line, i) => (
          <Text key={i} wrap="truncate-end">
            {line || ' '}
          </Text>
        ))}
      </Pane>
      {editing ? (
        <PromptLine
          onClose={() => edit(false)}
          prompt={{
            kind: 'text',
            label: 'Message',
            initialValue: group.message,
            onSubmit: (message) =>
              setGroups(
                groups.map((item, i) =>
                  i === selected ? { ...item, message } : item,
                ),
              ),
          }}
        />
      ) : (
        <Text wrap="truncate-end">
          enter commit all · esc cancel · ↑/↓ select · e edit · m merge up · x
          exclude
        </Text>
      )}
    </Box>
  );
}
