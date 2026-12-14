import { Text } from 'ink';
import { formatAge } from './format-age.js';
import type { GraphRow } from './graph-collapse.js';

/** A branch or tag that points at a commit. */
export type RefLabel = {
  /** Name of the branch or tag, without what git adds around it. */
  name: string;
  kind: 'head' | 'local' | 'remote' | 'tag';
  /** Whether HEAD is here: on this branch, or detached on this commit. */
  current: boolean;
};

/**
 * Reads the refs git decorates a commit with: `HEAD -> main`, `origin/main`,
 * `tag: v1.0`, or a bare `HEAD` when it is detached. Git does not say which
 * names are remote branches, so those are passed in.
 *
 * The labels come in the order of `LABEL_ORDER`, the local branches first and
 * the remote ones after them, where git has its own. Within a kind it is
 * git's.
 */
export function parseRefs(
  refs: readonly string[],
  remoteBranches: ReadonlySet<string>,
): RefLabel[] {
  const labels: RefLabel[] = [];

  for (const ref of refs) {
    if (ref === 'HEAD') {
      labels.push({ name: 'HEAD', kind: 'head', current: true });
    } else if (ref.startsWith('HEAD -> ')) {
      labels.push({
        name: ref.slice('HEAD -> '.length),
        kind: 'local',
        current: true,
      });
    } else if (ref.startsWith('tag: ')) {
      labels.push({
        name: ref.slice('tag: '.length),
        kind: 'tag',
        current: false,
      });
    } else if (!ref.endsWith('/HEAD')) {
      // `origin/HEAD` only repeats the default branch of the remote.
      labels.push({
        name: ref,
        kind: remoteBranches.has(ref) ? 'remote' : 'local',
        current: false,
      });
    }
  }

  return labels.sort(
    (a, b) => LABEL_ORDER.indexOf(a.kind) - LABEL_ORDER.indexOf(b.kind),
  );
}

const LABEL_ORDER: readonly RefLabel['kind'][] = [
  'head',
  'local',
  'remote',
  'tag',
];

/** Git draws the graph in ASCII. These join up into lines. */
const GLYPHS: Record<string, string> = {
  '*': '●',
  '|': '│',
  '/': '╱',
  '\\': '╲',
  '-': '─',
  '.': '╮',
  // A run of commits that is left out: see `collapseGraph`.
  ':': '┆',
};

/** Each line of development keeps to a column, and each column to a color. */
const LANE_COLORS = ['cyan', 'magenta', 'yellow', 'blue', 'green', 'red'];

/** Same colors as `git log --decorate`. */
const REF_COLORS: Record<RefLabel['kind'], string> = {
  head: 'cyan',
  local: 'green',
  remote: 'red',
  tag: 'yellow',
};

function describeRef(label: RefLabel): string {
  if (label.kind === 'tag') {
    return `tag: ${label.name}`;
  }

  // The same mark as in the list of branches.
  return label.current && label.kind === 'local'
    ? `* ${label.name}`
    : label.name;
}

export type GraphLineProps = {
  row: GraphRow;
  /** Names of the remote branches, to tell them from local ones. */
  remoteBranches: ReadonlySet<string>;
  /** The branch to make stand out where it points. */
  highlighted?: { name: string; kind: 'local' | 'remote'; oid: string };
  selected?: boolean;
};

/**
 * One row of the graph of branches: the lines of development passing through
 * it and, if it has one, the commit with the branches and tags that point at
 * it.
 */
export function GraphLine({
  row,
  remoteBranches,
  highlighted,
  selected,
}: GraphLineProps) {
  const { graph, commit, collapsed } = row;
  const isHighlighted = commit !== undefined && commit.oid === highlighted?.oid;
  const labels = commit ? parseRefs(commit.refs, remoteBranches) : [];

  return (
    <Text wrap="truncate-end" bold={isHighlighted} inverse={selected}>
      {[...graph].map((character, column) =>
        character === ' ' ? (
          ' '
        ) : (
          <Text
            key={column}
            color={LANE_COLORS[Math.floor(column / 2) % LANE_COLORS.length]}
          >
            {GLYPHS[character] ?? character}
          </Text>
        ),
      )}
      {collapsed !== undefined && (
        <Text dimColor>{` ${collapsed} commits`}</Text>
      )}
      {commit && (
        <>
          {' '}
          <Text dimColor>{commit.hash}</Text>
          {labels.length > 0 && ' ('}
          {labels.map((label, index) => (
            <Text key={`${label.kind}:${label.name}`}>
              {index > 0 && ', '}
              <Text
                color={REF_COLORS[label.kind]}
                inverse={
                  isHighlighted &&
                  label.name === highlighted.name &&
                  label.kind === highlighted.kind
                }
              >
                {describeRef(label)}
              </Text>
            </Text>
          ))}
          {labels.length > 0 && ')'} {commit.subject}
          <Text dimColor>
            {` · ${commit.author}, ${formatAge(commit.committedAt)}`}
          </Text>
        </>
      )}
    </Text>
  );
}
