import { afterEach, describe, expect, it } from '@jest/globals';
import { cleanup } from 'ink-testing-library';
import { Box } from 'ink';
import { renderUi } from '../test/render-ui.js';
import { classifyDiff, diffLines, diffRows, DiffView } from './diff-view.js';

afterEach(cleanup);

const PATCH = `diff --git a/a.txt b/a.txt
index 1111111..2222222 100644
--- a/a.txt
+++ b/a.txt
@@ -1,4 +1,4 @@
 context
-removed
+added
 \tindented
\\ No newline at end of file
`;

describe('diffLines', () => {
  it('drops the empty line after the last newline, and only that one', () => {
    expect(diffLines('a\n\nb\n')).toEqual(['a', '', 'b']);
    expect(diffLines('')).toEqual([]);
  });
});

describe('classifyDiff', () => {
  it('tells headers, hunks and changes apart', () => {
    expect(classifyDiff(diffLines(PATCH))).toEqual([
      'header',
      'header',
      'header',
      'header',
      'hunk',
      'context',
      'removed',
      'added',
      'context',
      'context',
    ]);
  });

  it('reads lines that look like file headers inside a hunk as changes', () => {
    const lines = [
      '--- a/x',
      '+++ b/x',
      '@@ -1 +1 @@',
      '--- a comment',
      '+++ b',
    ];

    expect(classifyDiff(lines)).toEqual([
      'header',
      'header',
      'hunk',
      'removed',
      'added',
    ]);
  });

  it('starts over at the next file', () => {
    const lines = [
      '@@ -1 +1 @@',
      '-a',
      'diff --git a/y b/y',
      '--- a/y',
      '@@',
      '+b',
    ];

    expect(classifyDiff(lines)).toEqual([
      'hunk',
      'removed',
      'header',
      'header',
      'hunk',
      'added',
    ]);
  });

  it('keeps an empty line inside a hunk as context', () => {
    expect(classifyDiff(['@@ -1,2 +1,2 @@', '', '+a'])).toEqual([
      'hunk',
      'context',
      'added',
    ]);
  });
});

describe('DiffView', () => {
  const view = (offset: number, height: number) =>
    renderUi(
      <Box flexDirection="column">
        <DiffView text={PATCH} offset={offset} height={height} width={80} />
      </Box>,
    );

  it('shows the lines that fit, from the offset on', () => {
    expect(view(4, 3).screen()).toBe('@@ -1,4 +1,4 @@\n context\n-removed');
  });

  it('shows what is left when the offset is near the end', () => {
    expect(view(7, 10).screen().split('\n')).toHaveLength(3);
  });

  it('expands tabs', () => {
    expect(view(8, 1).screen()).toBe('     indented');
  });
});

describe('diffRows', () => {
  it('wraps long lines without losing spaces and retains patch line numbers', () => {
    expect(diffRows('@@ hunk\n+abc  defgh\n-last\n', 5)).toEqual([
      { text: '@@ ', row: 0, kind: 'hunk' },
      { text: 'hunk', row: 0, kind: 'hunk' },
      { text: '+abc ', row: 1, kind: 'added' },
      { text: ' ', row: 1, kind: 'added' },
      { text: 'defgh', row: 1, kind: 'added' },
      { text: '-last', row: 2, kind: 'removed' },
    ]);
  });

  it('only splits words that are wider than the pane', () => {
    expect(
      diffRows('+one two three toolong', 7).map((row) => row.text),
    ).toEqual(['+one ', 'two ', 'three ', 'toolong']);
    expect(diffRows('+abcdefgh', 5).map((row) => row.text)).toEqual([
      '+abcd',
      'efgh',
    ]);
  });
});
