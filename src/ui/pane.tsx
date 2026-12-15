import { Box, Text } from 'ink';
import type { ReactNode } from 'react';

/** Rows of a pane's height taken by its border and title. */
export const PANE_CHROME_ROWS = 2;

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
  const color = isFocused ? 'cyan' : 'gray';
  return (
    <Box flexDirection="column" width={width} height={height} overflow="hidden">
      <Box height={1} flexShrink={0}>
        <Text color={color}>╭─ </Text>
        <Box flexShrink={1} maxWidth={Math.max(1, width - 5)}>
          <Text bold color={isFocused ? 'cyan' : undefined} wrap="truncate-end">
            {title}
          </Text>
        </Box>
        <Text color={color}> </Text>
        <Box
          flexGrow={1}
          flexBasis={0}
          borderStyle="single"
          borderColor={color}
          borderLeft={false}
          borderRight={false}
          borderBottom={false}
        />
        <Text color={color}>╮</Text>
      </Box>
      <Box
        flexDirection="column"
        height={Math.max(0, height - 1)}
        borderStyle="round"
        borderTop={false}
        borderColor={color}
        paddingX={1}
        overflow="hidden"
      >
        {children}
      </Box>
    </Box>
  );
}
