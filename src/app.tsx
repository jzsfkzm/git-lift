import { useApp, useInput, useStdin } from 'ink';
import type { Repository } from './git/repository.js';
import { StatusView } from './ui/status-view.js';

export type AppProps = {
  repository: Repository;
};

export function App({ repository }: AppProps) {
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

  return <StatusView repository={repository} interactive={interactive} />;
}
