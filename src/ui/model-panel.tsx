import { commitRequest } from '../commit-request.js';
import {
  newThread,
  readThreads,
  saveThreads,
  type Thread,
} from '../threads.js';
import type { CommitPlans, Plan } from '../git/commit-plan.js';
import { CommitReview } from './commit-review.js';
import { Box, Text, useInput } from 'ink';
import { useEffect, useMemo, useRef, useState } from 'react';
import wrap from 'wrap-ansi';
import type { StagedSnapshot, StagingOperations } from '../git/staging.js';
import type { ViewProps } from './view.js';
import { errorMessage } from '../error-message.js';
import { cleanOutput, listModels, runModel, type Provider } from '../models.js';
import type { ModelUsage } from '../model-usage.js';
import { moveSelection, scrollAmount } from './navigation.js';
import { Pane, PANE_CHROME_ROWS } from './pane.js';
import { PromptLine } from './prompt.js';
import { scrollWindow } from './scroll-window.js';
import { useScroll } from './use-scroll.js';
import { Working } from './working.js';

import {
  contextLimit,
  modelPrompt,
  type ModelContext,
} from '../model-prompt.js';

function modelLabel(provider: Provider, id = ''): string {
  if (!id) {
    return (
      provider.name +
      (provider.needsModel || provider.modelFlag
        ? ' · choose version'
        : ' · version unknown')
    );
  }
  // Format pinned Claude IDs for display only. Keep the exact ID for the CLI.
  const pinned = /^claude-(sonnet|opus|haiku|fable)-(\d+)(?:-(\d+))?$/i.exec(
    id,
  );
  if (provider.name === 'Claude' && pinned) {
    const [, family = '', major, minor] = pinned;
    const name = family.charAt(0).toUpperCase() + family.slice(1);
    return 'Claude ' + name + ' ' + [major, minor].filter(Boolean).join('.');
  }
  return provider.name + ' · ' + id;
}

function displayConversation(history: string): string {
  return history
    .replace(/^Question: /gm, '\nYou:\n')
    .replace(/^Answer: /gm, '\nAssistant:\n')
    .trimStart();
}

export function ModelPanel({
  context,
  initialQuestion,
  workspace,
  threadsPath,
  run,
  reviewPlan,
  commitPlan,
  getStagedSnapshot,
  commit,
  choices,
  preference,
  remember,
  updateUsage,
  refreshUsage,
  width,
  height,
  close,
}: {
  context: ModelContext;
  initialQuestion?: string;
  workspace: string;
  threadsPath?: string;
  run: ViewProps['run'];
  reviewPlan: CommitPlans['reviewPlan'];
  commitPlan: CommitPlans['commitPlan'];
  getStagedSnapshot: StagingOperations['getStagedSnapshot'];
  commit: (message: string, snapshot: StagedSnapshot) => Promise<void>;
  choices: Provider[];
  preference: { name: string; models: Map<string, string> };
  remember: (name: string, model: string) => void;
  updateUsage: (usage: ModelUsage) => void;
  refreshUsage: () => void;
  width: number;
  height: number;
  close: () => void;
}) {
  const [index, setIndex] = useState(() =>
    Math.max(
      0,
      choices.findIndex((item) => item.name === preference.name),
    ),
  );
  const provider = choices[index]!;
  const model =
    preference.models.get(provider.name) ?? provider.configuredModel ?? '';
  const [plan, setPlan] = useState<Plan>();
  const [committing, setCommitting] = useState(false);
  const [draft, setDraft] = useState('');
  const ephemeral = useRef(Boolean(initialQuestion));
  const initialSubmitted = useRef(false);
  const [switching, setSwitching] = useState(false);
  const [picking, setPicking] = useState(false);
  function choose(value: string) {
    remember(provider.name, value);
    setSwitching(false);
    setPicking(false);
    setEditing('question');
  }
  const [editing, setEditing] = useState<'question' | 'model' | undefined>(
    () =>
      (Boolean(initialQuestion) || provider.name === preference.name) &&
      (model || !(provider.modelFlag || provider.needsModel))
        ? 'question'
        : undefined,
  );
  const [question, setQuestion] = useState('');
  const [answer, setAnswer] = useState('');
  const [activity, setActivity] = useState('');
  const [displayHistory, setDisplayHistory] = useState('');
  const [failure, setFailure] = useState('');
  const [busy, setBusy] = useState(false);
  const request = useRef<AbortController | null>(null);
  const pending = useRef<string[]>([]);
  const [queue, setQueue] = useState<string[]>([]);
  const running = useRef(false);
  const resumeTimer = useRef<ReturnType<typeof setTimeout>>(undefined);
  function updateQueue(values: string[]) {
    pending.current = values;
    setQueue(values);
  }
  const [storage] = useState(() => {
    try {
      return { threads: readThreads(threadsPath), error: '' };
    } catch (error) {
      return { threads: [] as Thread[], error: errorMessage(error) };
    }
  });
  const [threads, setThreads] = useState(storage.threads);
  const [active, setActive] = useState(() => newThread());
  const [threadPicker, setThreadPicker] = useState(false);
  const [queuePicker, setQueuePicker] = useState(false);
  const [queueIndex, setQueueIndex] = useState(0);
  const [threadIndex, setThreadIndex] = useState(0);
  const [openedThread, setOpenedThread] = useState(0);
  const [startAtEnd, setStartAtEnd] = useState(false);
  const history = useRef('');
  const activeRef = useRef(active);
  const threadsRef = useRef(threads);
  function updateThread(text: string, title?: string) {
    history.current = text;
    const next = {
      ...activeRef.current,
      history: text,
      title: activeRef.current.history
        ? activeRef.current.title
        : title?.trim().replace(/\s+/g, ' ').slice(0, 80) ||
          activeRef.current.title,
    };
    activeRef.current = next;
    setActive(next);
    if (ephemeral.current) return;
    const updated = [
      next,
      ...threadsRef.current.filter((item) => item.id !== next.id),
    ];
    threadsRef.current = updated;
    setThreads(updated);
    if (threadsPath && !storage.error) {
      try {
        saveThreads(threadsPath, updated);
      } catch (error) {
        setFailure('Could not save threads: ' + errorMessage(error));
      }
    } else if (storage.error)
      setFailure('Could not load threads: ' + storage.error);
  }
  function openThread(thread: Thread) {
    ephemeral.current = false;
    setOpenedThread((value) => value + 1);
    setStartAtEnd(true);
    activeRef.current = thread;
    setActive(thread);
    history.current = thread.history;
    setQuestion('');
    setDisplayHistory(thread.history);
    setAnswer('');
    setFailure(storage.error ? 'Could not load threads: ' + storage.error : '');
    setDraft('');
    setThreadPicker(false);
    setEditing('question');
  }
  useEffect(
    () => () => {
      pending.current = [];
      clearTimeout(resumeTimer.current);
      request.current?.abort();
    },
    [],
  );
  const inputRows = Math.min(
    Math.max(1, Math.floor(height / 2) - PANE_CHROME_ROWS - 1),
    wrap(draft + ' ', Math.max(1, width - 4), {
      hard: true,
      wordWrap: true,
      trim: false,
    }).split('\n').length,
  );
  const inputHeight =
    editing === 'question' ? inputRows + PANE_CHROME_ROWS + 1 : 1;
  const bodyHeight = Math.max(
    1,
    height - PANE_CHROME_ROWS - inputHeight - Number(busy),
  );
  const content =
    (question || displayHistory) && !switching
      ? (displayHistory ? displayConversation(displayHistory) : '') +
        (question
          ? (displayHistory ? '\n\n' : '') +
            'You:\n' +
            question +
            '\n\nAssistant:\n' +
            answer
          : '') +
        (failure ? '\n' + failure : '')
      : (editing === 'question'
          ? ''
          : choices
              .map(
                (item, i) =>
                  (index === i ? '❯ ' : '  ') +
                  modelLabel(
                    item,
                    preference.models.get(item.name) ?? item.configuredModel,
                  ),
              )
              .join('\n') + '\n\n') +
        'Workspace: ' +
        workspace +
        '\n\nContext: ' +
        context.title +
        '\n' +
        (context.patch.length > contextLimit
          ? 'Only the first 64,000 characters of the patch will be sent.'
          : context.patch
            ? 'The selected patch will be sent with your question.'
            : 'No patch selected.');
  const lines = useMemo(
    () =>
      wrap(cleanOutput(content), Math.max(1, width - 4), {
        hard: true,
        trim: false,
      }).split('\n'),
    [content, width],
  );
  const scroll = useScroll(
    switching ? 'picker' : question + ':' + openedThread,
    lines.length,
    bodyHeight,
    startAtEnd
      ? lines.length
      : displayHistory
        ? wrap(
            cleanOutput(displayConversation(displayHistory)),
            Math.max(1, width - 4),
            {
              hard: true,
              trim: false,
            },
          ).split('\n').length + 1
        : 0,
  );
  function submit(value: string, interrupt = false) {
    if (running.current) {
      updateQueue(
        interrupt ? [value, ...pending.current] : [...pending.current, value],
      );
      if (interrupt) request.current?.abort();
      return;
    }
    running.current = true;
    setStartAtEnd(false);
    setBusy(true);
    async function execute() {
      let next: string | undefined = value;
      try {
        while (next !== undefined) {
          const current: string = next;
          const controller = new AbortController();
          request.current = controller;
          setDisplayHistory(history.current);
          setQuestion(current);
          setFailure('');
          setAnswer('');
          setActivity('');
          const input = modelPrompt(
            context,
            history.current.slice(-32000),
            current,
          );
          let reply = '';
          let recorded = false;
          try {
            const finalMessage = await runModel(
              provider,
              model,
              input,
              AbortSignal.any([controller.signal, AbortSignal.timeout(180000)]),
              (text) => {
                if (!controller.signal.aborted) {
                  reply = text;
                  setAnswer(text);
                }
              },
              workspace,
              updateUsage,
              (text) => {
                if (!controller.signal.aborted) setActivity(text);
              },
            );
            if (!controller.signal.aborted) {
              updateThread(
                history.current +
                  '\nQuestion: ' +
                  current +
                  '\nAnswer: ' +
                  reply,
                current,
              );
              recorded = true;
              const action = commitRequest(finalMessage);
              if (action?.groups) {
                const review = await reviewPlan(action.groups);
                if (!controller.signal.aborted) {
                  setPlan(review);
                  break;
                }
              } else if (action) {
                const snapshot = await getStagedSnapshot(action.paths);
                if (!controller.signal.aborted) {
                  await commit(action.message, snapshot);
                  setAnswer('Committed: ' + action.message);
                }
              }
            }
          } catch (error) {
            if (!controller.signal.aborted) {
              setFailure(cleanOutput(errorMessage(error)));
              if (!pending.current.length) break;
            }
          } finally {
            if (!recorded) {
              updateThread(
                history.current +
                  '\nQuestion: ' +
                  current +
                  '\nAnswer: ' +
                  reply +
                  (controller.signal.aborted
                    ? '\n[Interrupted]'
                    : '\n[Failed]'),
                current,
              );
            }
            if (provider.name === 'Codex') refreshUsage();
          }
          next = pending.current[0];
          if (next !== undefined) updateQueue(pending.current.slice(1));
        }
      } finally {
        request.current = null;
        running.current = false;
        setBusy(false);
      }
    }
    run(execute);
  }
  const submitRef = useRef(submit);
  useEffect(() => {
    submitRef.current = submit;
  });
  useEffect(() => {
    if (
      initialQuestion &&
      editing === 'question' &&
      !initialSubmitted.current
    ) {
      initialSubmitted.current = true;
      submitRef.current(initialQuestion);
    }
  }, [initialQuestion, editing]);

  function resumeQueue() {
    resumeTimer.current = setTimeout(() => {
      const next = pending.current[0];
      if (next !== undefined && !running.current) {
        updateQueue(pending.current.slice(1));
        submit(next);
      }
    }, 0);
  }
  useInput(
    (input, key) => {
      if (key.ctrl && input === 'o' && queue.length) {
        setQueueIndex(0);
        setQueuePicker(true);
        return;
      }
      if (key.ctrl && input === 't' && !busy && !queue.length) {
        setThreadIndex(0);
        setThreadPicker(true);
        return;
      }
      if (editing === 'question') {
        // Leave printable keys and multiline cursor movement to the prompt.
        const amount = scrollAmount('', key, bodyHeight);
        if (amount !== undefined) scroll.scrollBy(amount);
        else if (!draft && key.downArrow) scroll.scrollBy(1);
        else if (!draft && key.upArrow) scroll.scrollBy(-1);
        return;
      }
      if (key.escape || input === 'q') {
        close();
        return;
      }
      if ((question || displayHistory) && !switching) {
        const amount = scrollAmount(input, key, bodyHeight);
        if (amount !== undefined) scroll.scrollBy(amount);
        else if (key.downArrow || input === 'j') scroll.scrollBy(1);
        else if (key.upArrow || input === 'k') scroll.scrollBy(-1);
        else if (input === 'G') scroll.scrollBy(lines.length);
        else if (input === 'g') scroll.scrollBy(-lines.length);
        return;
      }
      const next = moveSelection(input, key, index, choices.length);
      if (next !== undefined && next !== index) {
        setIndex(next);
      } else if (input === 'm' && (provider.modelFlag || provider.needsModel))
        setPicking(true);
      else if (key.return) {
        if ((provider.needsModel || provider.modelFlag) && !model)
          setPicking(true);
        else choose(model);
      }
    },
    {
      isActive:
        !threadPicker &&
        !queuePicker &&
        !plan &&
        !committing &&
        !picking &&
        (!editing || editing === 'question'),
    },
  );
  if (queuePicker)
    return (
      <QueuePicker
        queue={queue}
        index={queueIndex}
        select={setQueueIndex}
        width={width}
        height={height}
        remove={(index) =>
          updateQueue(pending.current.filter((_, i) => i !== index))
        }
        close={() => setQueuePicker(false)}
      />
    );
  if (threadPicker)
    return (
      <ThreadPicker
        threads={threads}
        index={threadIndex}
        select={setThreadIndex}
        width={width}
        height={height}
        open={openThread}
        cancel={() => setThreadPicker(false)}
      />
    );
  if (plan)
    return (
      <CommitReview
        plan={plan}
        width={width}
        height={height}
        cancel={() => {
          setPlan(undefined);
          setAnswer('Commit plan cancelled.');
          resumeQueue();
        }}
        approve={(approved) => {
          run(async () => {
            setPlan(undefined);
            setEditing(undefined);
            setCommitting(true);
            let completed = 0;
            const summary = () =>
              completed + ' of ' + approved.groups.length + ' commits created';
            setAnswer(summary());
            try {
              await commitPlan(approved, (count) => {
                completed = count;
                setAnswer(summary());
              });
            } catch (error) {
              setFailure('Stopped. ' + cleanOutput(errorMessage(error)));
            } finally {
              updateThread(history.current + '\n' + summary());
              setCommitting(false);
              setEditing('question');
              resumeQueue();
            }
          });
        }}
      />
    );
  if (picking)
    return (
      <VersionPicker
        provider={provider}
        model={model}
        width={width}
        height={height}
        choose={choose}
        close={close}
        custom={() => {
          setPicking(false);
          setEditing('model');
        }}
      />
    );
  const label = modelLabel(provider, model);
  return (
    <Box flexDirection="column" width={width} height={height}>
      <Pane
        title={
          (question || displayHistory) && !switching
            ? label
            : 'Ask a model · ' + label
        }
        width={width}
        height={height - inputHeight}
        isFocused
      >
        {lines
          .slice(scroll.offset, scroll.offset + bodyHeight)
          .map((line, i) => (
            <Text
              key={i}
              wrap="truncate-end"
              bold={line === 'You:' || line === 'Assistant:'}
              color={
                line === 'You:'
                  ? 'cyan'
                  : line === 'Assistant:'
                    ? 'green'
                    : undefined
              }
            >
              {line || ' '}
            </Text>
          ))}
        {busy && (
          <Working
            label={
              activity ||
              (/\S[^\n]*\n/.test(answer)
                ? 'Working...'
                : 'Waiting for model...')
            }
          />
        )}
      </Pane>
      {editing === 'question' ? (
        <Pane
          title={'Ask ' + label + ':'}
          width={width}
          height={inputHeight}
          isFocused
        >
          <PromptLine
            key={editing}
            onClose={() => setEditing(undefined)}
            multiline={{
              width: width - 4,
              rows: inputRows,
              onChange: setDraft,
            }}
            prompt={{
              kind: 'text',
              label: 'Ask ' + label,
              initialValue: draft,
              onTab: (value) => {
                if (busy || queue.length) return;
                setDraft(value);
                setSwitching(true);
                setEditing(undefined);
              },
              onCancel: close,
              keepOpen: true,
              onInterrupt: (value) => submit(value, true),
              onSubmit: (value) => submit(value),
            }}
          />
          <Text dimColor wrap="truncate-end">
            {(question || displayHistory) && 'pgup/pgdn scroll · '}
            {queue.length > 0 && `queued (${queue.length}) · ctrl+o view · `}
            {!busy && !queue.length && 'ctrl+t threads · '}
            enter send/queue · ctrl+enter interrupt · alt+enter newline · esc
            cancel
          </Text>
        </Pane>
      ) : editing === 'model' ? (
        <PromptLine
          key={editing}
          onClose={() => setEditing(undefined)}
          prompt={{
            kind: 'text',
            label: 'Model',
            initialValue: model,

            onCancel: close,
            onSubmit: choose,
          }}
        />
      ) : (
        <Text wrap="truncate-end">
          {(question || displayHistory) && !switching
            ? committing
              ? 'Committing…'
              : 'esc/q cancel'
            : '↑/↓ CLI · enter ask' +
              (provider.modelFlag || provider.needsModel
                ? ' · m version'
                : '') +
              ' · esc/q close'}
        </Text>
      )}
    </Box>
  );
}

function VersionPicker({
  provider,
  model,
  width,
  height,
  choose,
  close,
  custom,
}: {
  provider: Provider;
  model: string;
  width: number;
  height: number;
  choose: (id: string) => void;
  close: () => void;
  custom: () => void;
}) {
  const [versions, setVersions] = useState<string[]>();
  const [cursor, setSelected] = useState<string | null>();
  useEffect(() => {
    const controller = new AbortController();
    void listModels(provider, controller.signal).then(setVersions, () =>
      setVersions([]),
    );
    return () => controller.abort();
  }, [provider]);
  const options = [
    ...new Set([
      ...(provider.configuredModel ? [provider.configuredModel] : []),
      ...(model ? [model] : []),
      ...(versions ?? []),
      null,
    ]),
  ];
  const selected = cursor === undefined ? model || options[0] || null : cursor;
  const index = options.indexOf(selected);
  const { start, end } = scrollWindow(
    options.length,
    index,
    Math.max(1, height - PANE_CHROME_ROWS - 1),
  );
  useInput((input, key) => {
    const next = moveSelection(input, key, index, options.length);
    if (key.escape || input === 'q') close();
    else if (next !== undefined) setSelected(options[next] ?? null);
    else if (input === 'm' || (key.return && selected === null)) custom();
    else if (key.return && selected !== null) choose(selected);
  });
  return (
    <Box flexDirection="column" width={width} height={height}>
      <Pane
        title={
          modelLabel(provider, model) +
          ' · Model version' +
          (versions === undefined ? ' · loading…' : '')
        }
        width={width}
        height={height - 1}
        isFocused
      >
        {options.slice(start, end).map((id) => (
          <Text
            key={id === null ? 'custom' : 'id:' + id}
            wrap="truncate-end"
            inverse={id === selected}
          >
            {id === selected ? '❯ ' : '  '}
            {id === null ? 'Enter model ID…' : modelLabel(provider, id)}
          </Text>
        ))}
      </Pane>
      <Text wrap="truncate-end">
        ↑/↓ version · enter select · m custom · esc/q close
      </Text>
    </Box>
  );
}

function QueuePicker({
  queue,
  index,
  select,
  width,
  height,
  remove,
  close,
}: {
  queue: string[];
  index: number;
  select: (index: number) => void;
  width: number;
  height: number;
  remove: (index: number) => void;
  close: () => void;
}) {
  const selected = Math.min(index, Math.max(0, queue.length - 1));
  const { start, end } = scrollWindow(
    queue.length,
    selected,
    Math.max(1, height - PANE_CHROME_ROWS - 1),
  );
  useInput((input, key) => {
    if (key.escape || input === 'q') close();
    else if (input === 'd' && queue.length) remove(selected);
    else {
      const next = moveSelection(input, key, selected, queue.length);
      if (next !== undefined) select(next);
    }
  });
  return (
    <Box flexDirection="column" width={width} height={height}>
      <Pane
        title="Queued follow-ups"
        width={width}
        height={height - 1}
        isFocused
      >
        {queue.length === 0 && <Text dimColor>No queued follow-ups.</Text>}
        {queue.slice(start, end).map((message, i) => (
          <Text
            key={start + i}
            inverse={start + i === selected}
            wrap="truncate-end"
          >
            {start + i === selected ? '❯ ' : '  '}
            {message.replace(/\s+/g, ' ')}
          </Text>
        ))}
      </Pane>
      <Text wrap="truncate-end">↑/↓ select · d remove · esc close</Text>
    </Box>
  );
}

function ThreadPicker({
  threads,
  index,
  select,
  width,
  height,
  open,
  cancel,
}: {
  threads: Thread[];
  index: number;
  select: (index: number) => void;
  width: number;
  height: number;
  open: (thread: Thread) => void;
  cancel: () => void;
}) {
  const options = [null, ...threads];
  const { start, end } = scrollWindow(
    options.length,
    index,
    Math.max(1, height - PANE_CHROME_ROWS - 1),
  );
  useInput((input, key) => {
    const next = moveSelection(input, key, index, options.length);
    if (key.escape || input === 'q') cancel();
    else if (next !== undefined) select(next);
    else if (key.return) open(options[index] ?? newThread());
  });
  return (
    <Box flexDirection="column" width={width} height={height}>
      <Pane
        title="Conversation threads"
        width={width}
        height={height - 1}
        isFocused
      >
        {options.slice(start, end).map((thread, i) => (
          <Text
            key={thread?.id ?? 'new'}
            inverse={start + i === index}
            wrap="truncate-end"
          >
            {start + i === index ? '❯ ' : '  '}
            {thread?.title ?? 'New thread'}
          </Text>
        ))}
      </Pane>
      <Text wrap="truncate-end">↑/↓ select · enter open · esc cancel</Text>
    </Box>
  );
}
