import {
  readPreference,
  savePreference,
  providers,
  type Provider,
} from './models.js';
import { errorMessage } from './error-message.js';
import type { ModelContext } from './model-prompt.js';
import { ModelPanel } from './ui/model-panel.js';
import { Working } from './ui/working.js';
import { Matrix } from './ui/matrix.js';
import type { ViewProps } from './ui/view.js';
import path from 'node:path';
import { Box, Text, useApp, useInput, useStdin, useWindowSize } from 'ink';
import { Activity, useCallback, useEffect, useRef, useState } from 'react';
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
  modelPreferences?: string;
};

/**
 * The frame around the views: tabs to switch between them, the state of the
 * repository, and the lines at the bottom for messages, prompts and keys.
 */
export function App({ repository, initialView, modelPreferences }: AppProps) {
  const { exit } = useApp();
  // Without a TTY (piped input, CI) there are no key presses to listen for.
  const { isRawModeSupported: interactive } = useStdin();
  const { columns, rows } = useWindowSize();
  const [viewId, setViewId] = useState(initialView);
  const [visited, setVisited] = useState<ViewId[]>([initialView ?? 'branches']);
  const [prompt, setPrompt] = useState<Prompt>();
  const [matrix, setMatrix] = useState(false);
  const { revision, busy, message, run, reload, notify } = useOperations();

  const [preference, setPreference] = useState(() =>
    readPreference(modelPreferences),
  );
  function remember(name: string, model: string) {
    const next = { name, models: new Map(preference.models).set(name, model) };
    setPreference(next);
    if (modelPreferences) {
      try {
        savePreference(modelPreferences, next);
      } catch (error) {
        notify({
          kind: 'error',
          text: 'Could not save model preference: ' + errorMessage(error),
        });
      }
    }
  }
  const [panel, setPanel] = useState<{
    context: ModelContext;
    choices: Provider[];
  }>();
  const askModel: ViewProps['askModel'] = (title, diff, selectedBranch) => {
    try {
      if (busy) throw new Error('Wait for the current operation to finish');
      if (diff.isLoading || status.isLoading)
        throw new Error('Wait for the diff to load');
      if (diff.error) throw new Error(diff.error);
      const choices = providers();
      if (!choices.length)
        throw new Error(
          'No model CLI found. Install Claude Code, Codex, Gemini, Ollama or llm, or set GIT_LIFT_MODEL.',
        );
      setPanel({
        context: {
          title,
          patch: diff.value ?? '',
          view: viewId ?? 'branches',
          checkout: status.value?.branch,
          selectedBranch,
        },
        choices,
      });
    } catch (error) {
      notify({ kind: 'error', text: errorMessage(error) });
    }
  };

  const loadStatus = useCallback(() => repository.getStatus(), [repository]);
  const status = useLoader(loadStatus, revision);

  const [remoteRequest, setRemoteRequest] = useState(0);
  const pushing = useRef<AbortController | null>(null);
  useEffect(() => () => pushing.current?.abort(), []);
  const push: ViewProps['push'] = (branch, target) => {
    run(
      async () => {
        const controller = new AbortController();
        pushing.current = controller;
        try {
          await repository.pushBranch(branch, target, controller.signal);
          setRemoteRequest((count) => count + 1);
        } finally {
          pushing.current = null;
        }
      },
      'Pushed ' +
        branch.name +
        ' to ' +
        target.remote +
        '/' +
        target.ref.slice('refs/heads/'.length),
    );
  };
  const staleBranches = useStaleBranches(repository, remoteRequest, notify);

  useInput(
    (input, key) => {
      if (matrix) {
        if (key.escape) setMatrix(false);
        return;
      }
      if (input === 'x') {
        setMatrix(true);
        return;
      }
      const target = VIEWS.find((candidate) => candidate.key === input);

      if (target) {
        if (!visited.includes(target.id)) setVisited([...visited, target.id]);
        setViewId(target.id);
      } else if (input === 'r') {
        reload();
        // What the remotes have may have changed as well.
        setRemoteRequest((count) => count + 1);
      } else if (input === 'q' || key.escape) {
        exit();
      }
    },
    // While a prompt is open, every key is an answer to it.
    { isActive: interactive && !prompt && !panel },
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

  const frame = (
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
              isActive={visible && interactive && !prompt && !panel && !matrix}
              revision={revision}
              staleBranches={staleBranches}
              width={columns}
              height={viewHeight}
              run={run}
              push={push}
              askModel={askModel}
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
        ) : busy && !panel ? (
          <Working />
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
            <Text dimColor>/ ask · J/K scroll · r reload · q quit</Text>
          </Box>
        </Box>
      )}
    </Box>
  );
  const insetX = Math.min(
    Math.floor(columns / 12),
    Math.max(0, Math.floor((columns - 42) / 2)),
  );
  const insetY = Math.min(
    Math.floor(rows / 10),
    Math.max(0, Math.floor((rows - 14) / 2)),
  );
  const dialogWidth = columns - 2 * insetX;
  const dialogHeight = rows - 2 * insetY;
  return (
    <Box width={columns} height={rows}>
      <Activity mode={matrix ? 'hidden' : 'visible'}>{frame}</Activity>
      {matrix && (
        <Matrix
          repository={repository}
          revision={revision}
          width={columns}
          height={rows}
        />
      )}
      {panel && (
        <Box
          position="absolute"
          left={insetX}
          top={insetY}
          width={dialogWidth}
          height={dialogHeight}
        >
          {/* Clear the underlying panes using the terminal's own background. */}
          <Box position="absolute" width={dialogWidth} height={dialogHeight}>
            <Text>
              {Array<string>(dialogHeight)
                .fill(' '.repeat(dialogWidth))
                .join('\n')}
            </Text>
          </Box>
          <ModelPanel
            {...panel}
            workspace={repository.root}
            run={run}
            getStagedSnapshot={repository.getStagedSnapshot}
            commit={(message, snapshot) => {
              setPanel(undefined);
              run(() => repository.commit(message, snapshot), 'Committed');
            }}
            preference={preference}
            remember={remember}
            width={dialogWidth}
            height={dialogHeight}
            close={() => setPanel(undefined)}
          />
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
