import { Text, useInput, usePaste } from 'ink';
import { useRef, useState } from 'react';
import wrap from 'wrap-ansi';

/** A question the app asks before it acts. */
export type Prompt =
  | {
      kind: 'text';
      label: string;
      /** Open a multiline editor in a dialog. */
      multiline?: boolean;
      initialValue?: string;
      onTab?: (value: string) => void;
      onInterrupt?: (value: string) => void;
      keepOpen?: boolean;
      onCancel?: () => void;
      /** Accept an empty answer. By default Enter on an empty line does nothing. */
      allowEmpty?: boolean;
      /** Single-line answers are trimmed. Multiline answers keep indentation. */
      onSubmit: (value: string) => void;
    }
  | {
      kind: 'confirm';
      question: string;
      confirmWithEscape?: boolean;
      confirmWithPushKey?: boolean;
      /** Called when the user answers yes. */
      onConfirm: () => void;
    };

export type PromptLineProps = {
  prompt: Prompt;
  /** Called when the prompt is answered or dismissed, before its callback. */
  onClose: () => void;
  multiline?: {
    width: number;
    rows: number;
    onChange: (value: string) => void;
  };
};

/** Renders a prompt and handles the keys that answer it. */
export function PromptLine({ prompt, onClose, multiline }: PromptLineProps) {
  return prompt.kind === 'text' ? (
    <TextPrompt prompt={prompt} onClose={onClose} multiline={multiline} />
  ) : (
    <ConfirmPrompt prompt={prompt} onClose={onClose} />
  );
}

type Editing = {
  value: string;
  /** Position of the cursor, as an index into `value`. */
  cursor: number;
};

function TextPrompt({
  prompt,
  onClose,
  multiline,
}: {
  prompt: Extract<Prompt, { kind: 'text' }>;
  onClose: () => void;
  multiline?: PromptLineProps['multiline'];
}) {
  const initialValue = prompt.initialValue ?? '';
  const [editing, setEditing] = useState<Editing>({
    value: initialValue,
    cursor: initialValue.length,
  });
  // Several keys can arrive before the next render (fast typing, a paste in
  // a terminal without bracketed paste), so edits build on this, not on
  // the state the last render saw.
  const latest = useRef(editing);

  const update = (next: Editing) => {
    latest.current = next;
    setEditing(next);
    multiline?.onChange(next.value);
  };

  const insert = (text: string) => {
    const { value, cursor } = latest.current;
    // Keep line breaks only in the chat composer; strip terminal controls.
    const clean = multiline
      ? text
          .replace(/\r\n?/g, '\n')
          .replace(/\p{Cc}/gu, (character) =>
            character === '\n' ? '\n' : character === '\t' ? '  ' : '',
          )
      : text.replace(/\s*[\r\n]+\s*/g, ' ').replace(/\p{Cc}/gu, '');
    update({
      value: value.slice(0, cursor) + clean + value.slice(cursor),
      cursor: cursor + clean.length,
    });
  };

  const submit = (interrupt = false) => {
    const answer = latest.current.value;
    if (answer.trim() || prompt.allowEmpty) {
      if (prompt.keepOpen) update({ value: '', cursor: 0 });
      else onClose();
      const value = multiline ? answer : answer.trim();
      if (interrupt && prompt.onInterrupt) prompt.onInterrupt(value);
      else prompt.onSubmit(value);
    }
  };

  useInput((input, key) => {
    const { value, cursor } = latest.current;

    if (key.escape) {
      (prompt.onCancel ?? onClose)();
    } else if (key.tab && prompt.onTab) {
      prompt.onTab(value);
    } else if (prompt.onInterrupt && key.return && (key.shift || key.ctrl)) {
      submit(true);
    } else if (
      multiline &&
      ((key.return && (key.meta || key.shift)) || (key.ctrl && input === 'j'))
    ) {
      insert('\n');
    } else if (key.return) {
      submit();
    } else if (key.meta && (key.leftArrow || input === 'b')) {
      const word = /[\p{L}\p{M}\p{N}_]+[^\p{L}\p{M}\p{N}_]*$/u.exec(
        value.slice(0, cursor),
      );
      update({ value, cursor: word?.index ?? 0 });
    } else if (key.meta && (key.rightArrow || input === 'f')) {
      const word = /^[^\p{L}\p{M}\p{N}_]*[\p{L}\p{M}\p{N}_]+/u.exec(
        value.slice(cursor),
      );
      update({ value, cursor: word ? cursor + word[0].length : value.length });
    } else if (key.leftArrow) {
      update({ value, cursor: Math.max(0, cursor - 1) });
    } else if (key.rightArrow) {
      update({ value, cursor: Math.min(value.length, cursor + 1) });
    } else if (multiline && (key.upArrow || key.downArrow)) {
      const start = value.lastIndexOf('\n', cursor - 1) + 1;
      const column = cursor - start;
      if (key.upArrow && start > 0) {
        const previous = value.lastIndexOf('\n', start - 2) + 1;
        update({ value, cursor: Math.min(previous + column, start - 1) });
      } else if (key.downArrow) {
        const end = value.indexOf('\n', cursor);
        if (end !== -1) {
          const next = value.indexOf('\n', end + 1);
          update({
            value,
            cursor: Math.min(
              end + 1 + column,
              next === -1 ? value.length : next,
            ),
          });
        }
      }
    } else if (key.home || (key.ctrl && input === 'a')) {
      update({ value, cursor: 0 });
    } else if (key.end || (key.ctrl && input === 'e')) {
      update({ value, cursor: value.length });
    } else if (key.ctrl && input === 'u') {
      update({ value: value.slice(cursor), cursor: 0 });
    } else if (key.ctrl && input === 'w') {
      const start = value.slice(0, cursor).search(/\S+\s*$/u);
      const from = start === -1 ? 0 : start;
      update({
        value: value.slice(0, from) + value.slice(cursor),
        cursor: from,
      });
    } else if (key.backspace || key.delete) {
      // Terminals disagree on which of the two the Backspace key sends.
      if (cursor > 0) {
        update({
          value: value.slice(0, cursor - 1) + value.slice(cursor),
          cursor: cursor - 1,
        });
      }
    } else if (input && !key.ctrl && !key.meta && !key.tab) {
      // Keys typed while the app was busy arrive together, as one string.
      // An Enter among them still ends the answer.
      if (multiline && input.includes('\n') && !input.includes('\r')) {
        insert(input);
        return;
      }
      const [text = '', ...rest] = input.split(/[\r\n]/);
      insert(text);
      if (rest.length > 0) {
        submit();
      }
    }
  });

  usePaste(insert);

  const { value, cursor } = editing;

  if (multiline) {
    const columns = Math.max(1, multiline.width);
    const before = value.slice(0, cursor);
    const caret = value[cursor] === '\n' ? ' ' : (value[cursor] ?? ' ');
    const display =
      before +
      '\u001b[7m' +
      caret +
      '\u001b[27m' +
      value.slice(cursor + (value[cursor] === '\n' ? 0 : 1));
    const lines = wrap(display, columns, {
      hard: true,
      wordWrap: true,
      trim: false,
    }).split('\n');
    const row = Math.max(
      0,
      lines.findIndex((line) => line.includes('\u001b[7m')),
    );
    const start = Math.max(0, row - multiline.rows + 1);
    return (
      <>
        {lines.slice(start, start + multiline.rows).map((line, index) => (
          <Text key={index} wrap="truncate-end">
            {line || ' '}
          </Text>
        ))}
      </>
    );
  }

  return (
    <Text wrap="truncate-start">
      <Text color="cyan">{prompt.label}: </Text>
      {value.slice(0, cursor)}
      <Text inverse>{value[cursor] ?? ' '}</Text>
      {value.slice(cursor + 1)}
      <Text dimColor>
        {prompt.onTab
          ? ' tab model · enter send · esc cancel'
          : ' enter confirm · esc cancel'}
      </Text>
    </Text>
  );
}

function ConfirmPrompt({
  prompt,
  onClose,
}: {
  prompt: Extract<Prompt, { kind: 'confirm' }>;
  onClose: () => void;
}) {
  useInput((input, key) => {
    if (prompt.confirmWithPushKey) {
      onClose();
      if (input === 'P' && !key.ctrl && !key.meta) prompt.onConfirm();
    } else if (prompt.confirmWithEscape) {
      onClose();
      if (key.escape) prompt.onConfirm();
    } else if (input === 'y' || input === 'Y') {
      onClose();
      prompt.onConfirm();
    } else if (input === 'n' || input === 'N' || key.escape) {
      onClose();
    }
  });

  return (
    <Text wrap="truncate-end">
      <Text color="yellow">{prompt.question}</Text>
      <Text dimColor>
        {prompt.confirmWithPushKey
          ? ' P push · any other key cancel'
          : prompt.confirmWithEscape
            ? ' esc quit · any other key cancel'
            : ' y yes · n no'}
      </Text>
    </Text>
  );
}
