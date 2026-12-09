/**
 * Retries `assertion` until it stops throwing, for output that only settles
 * after pending promises and re-renders. Rethrows the last failure on timeout.
 */
export async function waitFor(
  assertion: () => void,
  timeoutMs = 2000,
): Promise<void> {
  const deadline = Date.now() + timeoutMs;

  for (;;) {
    try {
      assertion();
      return;
    } catch (error) {
      if (Date.now() >= deadline) {
        throw error;
      }
    }

    await new Promise((resolve) => setTimeout(resolve, 10));
  }
}
