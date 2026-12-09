import { Box, Text, useApp, useInput, useStdin } from 'ink';

export function App() {
  const { exit } = useApp();
  // Without a TTY (piped input, CI) there are no key presses to listen for.
  const { isRawModeSupported: interactive } = useStdin();

  useInput(
    (input) => {
      if (input === 'q') {
        exit();
      }
    },
    { isActive: interactive },
  );

  return (
    <Box flexDirection="column">
      <Text bold>git-cli</Text>
      {interactive && <Text dimColor>q quit</Text>}
    </Box>
  );
}
