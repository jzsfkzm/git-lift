import { Text } from 'ink';
import { useEffect, useState } from 'react';

/** Mount while an operation is running; each operation gets a fresh timer. */
export function Working({ label = 'Working...' }: { label?: string }) {
  const [seconds, setSeconds] = useState(0);
  useEffect(() => {
    const started = Date.now();
    const timer = setInterval(() => {
      setSeconds(Math.floor((Date.now() - started) / 1000));
    }, 1000);
    return () => clearInterval(timer);
  }, []);

  return (
    <Text color="yellow" wrap="truncate-end">
      {label} {Math.floor(seconds / 60)}:{String(seconds % 60).padStart(2, '0')}
    </Text>
  );
}
