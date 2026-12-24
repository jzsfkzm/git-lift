/** A header selects its entire hunk. Other targets are individual +/- rows. */
export type PatchTarget = { row: number; hunk: number };

const header = /^@@ -(\d+)(?:,(\d+))? \+(\d+)(?:,(\d+))? @@/;

export function patchTargets(text: string): PatchTarget[] {
  const targets: PatchTarget[] = [];
  let hunk = -1;
  for (const [row, line] of text.split('\n').entries()) {
    if (header.test(line)) hunk = row;
    if (hunk >= 0 && (row === hunk || /^[+-]/.test(line)))
      targets.push({ row, hunk });
  }
  return targets;
}

/**
 * Build a forward patch from the index to the requested result. For unstaging
 * the index is the + side. Keep skipped source lines as context and omit
 * skipped destination lines. Earlier hunks have no effect on the new offset.
 */
export function partialPatch(
  text: string,
  row: number | readonly number[],
  staged: boolean,
): string {
  const lines = text.split('\n');
  const rows = typeof row === 'number' ? [row] : row;
  const targets = patchTargets(text);
  const byRow = new Map(targets.map((item) => [item.row, item.hunk]));
  const selectedRows = new Set(rows);
  const target = targets.find((item) => item.row === rows[0]);
  if (
    !target ||
    (staged && typeof row !== 'number') ||
    rows.some((n) => byRow.get(n) !== target.hunk) ||
    text.includes('\uFFFD') ||
    lines.filter((line) => line.startsWith('diff --git ')).length !== 1
  )
    throw new Error('Select a change in a single UTF-8 text file');
  const { hunk } = target;
  const match = header.exec(lines[hunk]!)!;
  const metadata = lines.slice(
    0,
    lines.findIndex((line) => header.test(line)),
  );
  if (
    metadata.some((line) =>
      /^(rename |copy |old mode |new mode )| (120000|160000)$/.test(line),
    )
  )
    throw new Error('Use whole-file staging for this file type or rename');
  const source = metadata
    .find((line) => line.startsWith(staged ? '+++ ' : '--- '))
    ?.slice(4);
  const dest = metadata
    .find((line) => line.startsWith(staged ? '--- ' : '+++ '))
    ?.slice(4);
  if (!source || !dest) throw new Error('Unsupported patch format');
  const start = Number(match[staged ? 3 : 1]);
  const count = Number(match[staged ? 4 : 2] ?? 1);
  // Keep the no-newline marker attached to its line through filtering.
  const body: string[] = [];
  let removed = 0;
  let restored: string | undefined;
  let skip = 0;
  if (typeof row !== 'number') {
    const entries: { prefix: string; content: string; selected: boolean }[] =
      [];
    for (let i = hunk + 1; i < lines.length; i++) {
      const line = lines[i]!;
      if (!line || header.test(line)) break;
      const prefix = line[0]!;
      if (prefix !== ' ' && prefix !== '+' && prefix !== '-')
        throw new Error('Unsupported patch format');
      const selected = selectedRows.has(i);
      const content =
        line.slice(1) +
        (lines[i + 1]?.startsWith('\\') ? '\n' + lines[++i] : '');
      entries.push({ prefix, content, selected });
    }
    for (let i = 0; i < entries.length;) {
      const item = entries[i]!;
      if (item.prefix === ' ') {
        body.push(' ' + item.content);
        i++;
        continue;
      }
      const deletions: typeof entries = [];
      const additions: typeof entries = [];
      while (entries[i]?.prefix === '-') deletions.push(entries[i++]!);
      while (entries[i]?.prefix === '+') additions.push(entries[i++]!);
      for (let n = 0; n < Math.max(deletions.length, additions.length); n++) {
        const deletion = deletions[n];
        const addition = additions[n];
        if (deletion)
          body.push((deletion.selected ? '-' : ' ') + deletion.content);
        if (addition?.selected) body.push('+' + addition.content);
      }
    }
  } else {
    for (let i = hunk + 1; i < lines.length; i++) {
      const line = lines[i]!;
      if (!line || header.test(line)) break;
      const selected = selectedRows.has(hunk) || selectedRows.has(i);
      const prefix = line[0];
      if (prefix !== ' ' && prefix !== '+' && prefix !== '-')
        throw new Error('Unsupported patch format');
      const content =
        line.slice(1) +
        (lines[i + 1]?.startsWith('\\') ? '\n' + lines[++i] : '');
      if (restored && (prefix === ' ' || (prefix === '+' && skip-- === 0))) {
        body.push(restored);
        restored = undefined;
      }
      if (prefix === ' ') {
        body.push(' ' + content);
        removed = 0;
      } else if (prefix === (staged ? '+' : '-')) {
        body.push((selected ? '-' : ' ') + content);
      } else if (staged && !selectedRows.has(hunk)) {
        // Git groups removals before additions. Restore the nth removed line
        // after up to n-1 retained replacements in the same change block.
        if (selected) {
          restored = '+' + content;
          skip = removed;
        }
        removed++;
      } else if (selected) {
        body.push('+' + content);
      }
    }
    if (restored) body.push(restored);
  }
  const sourceCount = body.filter((line) => !line.startsWith('+')).length;
  const result = body.filter((line) => !line.startsWith('-'));
  const resultCount = result.length;
  if (sourceCount !== count) throw new Error('Incomplete patch');
  if (result.slice(0, -1).some((line) => line.includes('\n')))
    throw new Error('This line needs a final newline. Stage the hunk instead.');
  const create = source === '/dev/null';
  const remove = dest === '/dev/null' && resultCount === 0;
  const mode = metadata
    .find((line) => /^(new|deleted) file mode /.test(line))
    ?.split(' ')
    .at(-1);
  const resultStart = start + Number(count === 0) - Number(resultCount === 0);
  return [
    metadata[0],
    ...(create || remove
      ? [(create ? 'new' : 'deleted') + ' file mode ' + mode]
      : []),
    '--- ' + source,
    '+++ ' + (dest === '/dev/null' && !remove ? source : dest),
    `@@ -${start},${count} +${resultStart},${resultCount} @@`,
    ...body,
    '',
  ].join('\n');
}
