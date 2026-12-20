import { commitRequest } from '../commit-request.js';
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

export function ModelPanel({
  context,
  workspace,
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
  workspace: string;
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
      provider.name === preference.name &&
      (model || !(provider.modelFlag || provider.needsModel))
        ? 'question'
        : undefined,
  );
  const [question, setQuestion] = useState('');
  const [answer, setAnswer] = useState('');
  const [failure, setFailure] = useState('');
  const [busy, setBusy] = useState(false);
  const request = useRef<AbortController | null>(null);
  const history = useRef('');
  useEffect(() => () => request.current?.abort(), []);
  const inputRows = Math.min(
    Math.max(1, Math.floor(height / 2) - PANE_CHROME_ROWS - 1),
    wrap(draft + ' ', Math.max(1, width - 4), {
      hard: true,
      wordWrap: false,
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
    question && !switching
      ? 'You:\n' + question + '\n\n' + answer + (failure ? '\n' + failure : '')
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
    switching ? 'picker' : question,
    lines.length,
    bodyHeight,
  );
  function submit(value: string) {
    const controller = new AbortController();
    request.current = controller;
    setDraft('');
    setQuestion(value);
    setBusy(true);
    setFailure('');
    setAnswer('');
    const input = modelPrompt(context, history.current, value);
    let reply = '';
    async function execute() {
      try {
        await runModel(
          provider,
          model,
          input,
          AbortSignal.any([controller.signal, AbortSignal.timeout(180000)]),
          (text) => {
            reply = text;
            setAnswer(text);
          },
          workspace,
          updateUsage,
        );
        if (controller.signal.aborted) return;
        history.current = (
          history.current +
          '\nQuestion: ' +
          value +
          '\nAnswer: ' +
          reply
        ).slice(-32000);
        const action = commitRequest(reply);
        if (action?.groups) {
          const review = await reviewPlan(action.groups);
          if (!controller.signal.aborted) setPlan(review);
        } else if (action) {
          const snapshot = await getStagedSnapshot(action.paths);
          if (controller.signal.aborted) return;
          await commit(action.message, snapshot);
          setAnswer('Committed: ' + action.message);
        }
      } catch (error) {
        setFailure(cleanOutput(errorMessage(error)));
      } finally {
        if (provider.name === 'Codex') refreshUsage();
        setBusy(false);
        if (!controller.signal.aborted) setEditing('question');
      }
    }
    run(execute);
  }
  useInput(
    (input, key) => {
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
      if (question && !switching) {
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
        !plan &&
        !committing &&
        !picking &&
        (!editing || (editing === 'question' && !!question)),
    },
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
              history.current += '\n' + summary();
              setCommitting(false);
              setEditing('question');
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
        title={question && !switching ? label : 'Ask a model · ' + label}
        width={width}
        height={height - inputHeight}
        isFocused
      >
        {lines
          .slice(scroll.offset, scroll.offset + bodyHeight)
          .map((line, i) => (
            <Text key={i} wrap="truncate-end">
              {line || ' '}
            </Text>
          ))}
        {busy && (
          <Working
            label={
              /\S[^\n]*\n/.test(answer) ? 'Working...' : 'Waiting for model...'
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
                setDraft(value);
                setSwitching(true);
                setEditing(undefined);
              },
              onCancel: close,
              onSubmit: submit,
            }}
          />
          <Text dimColor wrap="truncate-end">
            {question && 'pgup/pgdn scroll · '}
            enter send · alt+enter / ctrl+j newline · tab model · esc cancel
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
          {question && !switching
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
