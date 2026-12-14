import path from 'node:path';
import { Box, Text, useApp, useInput, useStdin, useWindowSize } from 'ink';
import { Activity, useCallback, useState } from 'react';
import type { Repository } from './git/repository.js';
import type { BranchInfo } from './git/status.js';
import { PromptLine, type Prompt } from './ui/prompt.js';
import { useLoader } from './ui/use-loader.js';
import { useOperations, type Message } from './ui/use-operations.js';
import { useStaleBranches } from './ui/use-stale-branches.js';
import { VIEWS, type ViewId } from './ui/views.js';

/** Most lines of a message shown at once; the rest of it is cut. */
const MAX_MESSAGE_ROWS = 3;

export type AppProps = {
  repository: Repository;
  /** The view to open on. Defaults to the first one. */
  initialView?: ViewId;
};

/**
 * The frame around the views: tabs to switch between them, the state of the
 * repository, and the lines at the bottom for messages, prompts and keys.
 */
export function App({ repository, initialView }: AppProps) {
  const { exit } = useApp();
  // Without a TTY (piped input, CI) there are no key presses to listen for.
  const { isRawModeSupported: interactive } = useStdin();
  const { columns, rows } = useWindowSize();
  const [viewId, setViewId] = useState(initialView);
  const [visited, setVisited] = useState<ViewId[]>([initialView ?? 'branches']);
  const [prompt, setPrompt] = useState<Prompt>();
  const { revision, busy, message, run, reload, notify } = useOperations();

  const loadStatus = useCallback(() => repository.getStatus(), [repository]);
  const status = useLoader(loadStatus, revision);

  const [remoteRequest, setRemoteRequest] = useState(0);
  const staleBranches = useStaleBranches(repository, remoteRequest, notify);

  useInput(
    (input) => {
      const target = VIEWS.find((candidate) => candidate.key === input);

      if (target) {
        if (!visited.includes(target.id)) setVisited([...visited, target.id]);
        setViewId(target.id);
      } else if (input === 'r') {
        reload();
        // What the remotes have may have changed as well.
        setRemoteRequest((count) => count + 1);
      } else if (input === 'q') {
        exit();
      }
    },
    // While a prompt is open, every key is an answer to it.
    { isActive: interactive && !prompt },
  );

  const view = VIEWS.find((candidate) => candidate.id === viewId) ?? VIEWS[0];
  if (!view) {
    return null;
  }

  const shown: Message | undefined = status.error
    ? { kind: 'error', text: status.error }
    : message;
  const messageLines = shown ? linesOf(shown.text) : [];
  const messageRows = Math.max(1, messageLines.length);
  // Header above, message and key hints below.
  const viewHeight = Math.max(0, rows - 1 - messageRows - 1);

  return (
    <Box flexDirection="column" width={columns} height={rows}>
      <Box justifyContent="space-between">
        <Text>
          {VIEWS.map((candidate) => (
            <Text
              key={candidate.id}
              inverse={candidate.id === view.id}
              bold={candidate.id === view.id}
            >
              {` ${candidate.key} ${candidate.title} `}
            </Text>
          ))}
        </Text>
        <Text wrap="truncate-end">
          <Text bold>{path.basename(repository.root)}</Text>
          {status.value && (
            <>
              {' on '}
              <BranchLabel branch={status.value.branch} />
            </>
          )}{' '}
        </Text>
      </Box>

      {VIEWS.map(({ id, component: View }) => {
        const visible = id === view.id;
        // Keep the branch and staging cursors and scroll positions, but pause Git reads
        // and keyboard handling while another tab is open.
        if (!visible && (id === 'stashes' || !visited.includes(id)))
          return null;
        return (
          <Activity key={id} mode={visible ? 'visible' : 'hidden'}>
            <View
              repository={repository}
              status={status.value}
              isActive={visible && interactive && !prompt}
              revision={revision}
              staleBranches={staleBranches}
              width={columns}
              height={viewHeight}
              run={run}
              ask={setPrompt}
              notify={notify}
            />
          </Activity>
        );
      })}

      <Box flexDirection="column" height={messageRows} paddingX={1}>
        {prompt ? (
          <PromptLine
            prompt={prompt}
            onClose={() => {
              setPrompt(undefined);
            }}
          />
        ) : busy ? (
          <Text color="yellow">Working…</Text>
        ) : (
          messageLines.map((line, index) => (
            <Text
              key={index}
              color={shown?.kind === 'error' ? 'red' : 'green'}
              wrap="truncate-end"
            >
              {line}
            </Text>
          ))
        )}
      </Box>

      {interactive && (
        <Box paddingX={1}>
          <Box flexGrow={1} flexShrink={1}>
            <Text dimColor wrap="truncate-end">
              {view.hints}
            </Text>
          </Box>
          {/* The keys that work everywhere keep their place; a narrow
              terminal cuts the hints of the view instead. */}
          <Box flexShrink={0} marginLeft={1}>
            <Text dimColor>J/K scroll · r reload · q quit</Text>
          </Box>
        </Box>
      )}
    </Box>
  );
}

function BranchLabel({ branch }: { branch: BranchInfo }) {
  const name =
    branch.head ?? `detached HEAD at ${branch.oid?.slice(0, 7) ?? 'unknown'}`;

  return (
    <>
      <Text color="cyan">{name}</Text>
      {branch.oid === undefined && <Text dimColor> (no commits yet)</Text>}
      {branch.ahead > 0 && <Text color="green">{` ↑${branch.ahead}`}</Text>}
      {branch.behind > 0 && <Text color="red">{` ↓${branch.behind}`}</Text>}
    </>
  );
}

/** Git can say a lot when it fails. Keep the start, where the reason is. */
function linesOf(text: string): string[] {
  const lines = text
    .split('\n')
    .map((line) => line.replaceAll('\t', '  ').trimEnd())
    .filter(Boolean);

  return lines.length > MAX_MESSAGE_ROWS
    ? [
        ...lines.slice(0, MAX_MESSAGE_ROWS - 1),
        `${lines[MAX_MESSAGE_ROWS - 1]} …`,
      ]
    : lines;
}
