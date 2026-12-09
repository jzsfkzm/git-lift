import { Box, Text } from 'ink';
import type { ReactNode } from 'react';

/** Rows of a pane's height taken by its border and title. */
export const PANE_CHROME_ROWS = 3;

export type PaneProps = {
  title: string;
  /** Outer size in terminal cells, border included. */
  width: number;
  height: number;
  /** Whether this is the pane that key presses act on. */
  isFocused?: boolean;
  children?: ReactNode;
};

/** A titled, bordered region of a view. Content that does not fit is cut. */
export function Pane({
  title,
  width,
  height,
  isFocused = false,
  children,
}: PaneProps) {
  return (
    <Box
      flexDirection="column"
      width={width}
      height={height}
      borderStyle="round"
      borderColor={isFocused ? 'cyan' : 'gray'}
      paddingX={1}
      overflow="hidden"
    >
      <Text bold color={isFocused ? 'cyan' : undefined} wrap="truncate-end">
        {title}
      </Text>
      {children}
    </Box>
  );
}
