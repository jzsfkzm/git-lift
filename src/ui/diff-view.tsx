import { Text } from 'ink';
import { useMemo } from 'react';
import wrap from 'wrap-ansi';

export type DiffLineKind = 'header' | 'hunk' | 'added' | 'removed' | 'context';

/**
 * Tells what each line of a patch is. This needs the lines before it: inside
 * a hunk `--- x` is the removed line `-- x`, in a file header it names a file.
 */
export function classifyDiff(lines: readonly string[]): DiffLineKind[] {
  let inHunk = false;

  return lines.map((line) => {
    if (line.startsWith('@@')) {
      inHunk = true;
      return 'hunk';
    }

    if (inHunk) {
      switch (line[0]) {
        case '+':
          return 'added';
        case '-':
          return 'removed';
        case ' ':
        case '\\':
        case undefined:
          return 'context';
        default:
          // Anything else can only be the header of the next file.
          inHunk = false;
      }
    }

    return 'header';
  });
}

const COLORS: Record<DiffLineKind, { color?: string; bold?: boolean }> = {
  header: { bold: true },
  hunk: { color: 'cyan' },
  added: { color: 'green' },
  removed: { color: 'red' },
  context: {},
};

export type DiffViewProps = {
  /** The patch, as printed by git. */
  text: string;
  /** Index of the first line to show. */
  offset: number;
  /** Rows available. */
  height: number;
  selectedRow?: number;
  width: number;
};

/** Splits a patch into the lines `DiffView` shows. */
export function diffLines(text: string): string[] {
  const lines = text.split('\n');
  if (lines.at(-1) === '') {
    lines.pop();
  }

  return lines;
}

/** Wrap patch lines into terminal rows while retaining their original indices. */
export function diffRows(text: string, width: number) {
  const lines = diffLines(text);
  const kinds = classifyDiff(lines);
  return lines.flatMap((line, row) =>
    wrap(
      line.replaceAll('\t', '    ').replaceAll('\r', '') || ' ',
      Math.max(1, width),
      {
        hard: true,
        trim: false,
        wordWrap: true,
      },
    )
      .split('\n')
      .map((text) => ({
        text,
        row,
        kind: kinds[row] ?? 'context',
      })),
  );
}

/** Shows terminal rows of a patch from `offset` on, colored like git does. */
export function DiffView({
  text,
  offset,
  height,
  selectedRow,
  width,
}: DiffViewProps) {
  const rows = useMemo(() => diffRows(text, width), [text, width]);
  return rows.slice(offset, offset + height).map((line, index) => (
    <Text
      key={offset + index}
      inverse={line.row === selectedRow}
      wrap="truncate-end"
      {...COLORS[line.kind]}
    >
      {line.text || ' '}
    </Text>
  ));
}
