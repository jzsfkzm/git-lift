import type { Branch, Distance } from '../git/branches.js';

/**
 * The branch that the others are measured against: the default branch of
 * the remote, which is where finished work ends up, as it is on the remote.
 * Without a remote, `main` or `master`.
 */
export function baseBranchOf(branches: readonly Branch[]): Branch | undefined {
  return (
    branches.find(
      (branch) => branch.remoteDefault && branch.name.startsWith('origin/'),
    ) ??
    branches.find((branch) => branch.remoteDefault) ??
    branches.find(
      (branch) => branch.kind === 'local' && branch.name === 'main',
    ) ??
    branches.find(
      (branch) => branch.kind === 'local' && branch.name === 'master',
    )
  );
}

/** A distance for a list: `↑5 ↓3`, `↑5`, or `=` for a branch that is level. */
export function formatDistance({ ahead, behind }: Distance): string {
  const marks = [
    ...(ahead > 0 ? [`↑${ahead}`] : []),
    ...(behind > 0 ? [`↓${behind}`] : []),
  ];
  return marks.length > 0 ? marks.join(' ') : '=';
}

/** A distance in words: `5 ahead of main`, `3 behind main`, `5 ahead, 3 behind main`. */
export function describeDistance(
  { ahead, behind }: Distance,
  base: string,
): string {
  if (ahead === 0 && behind === 0) {
    return `level with ${base}`;
  }

  if (behind === 0) {
    return `${ahead} ahead of ${base}`;
  }

  return ahead === 0
    ? `${behind} behind ${base}`
    : `${ahead} ahead, ${behind} behind ${base}`;
}
