import { Text, useInput, usePaste } from 'ink';
import { useRef, useState } from 'react';

/** A question the app asks before it acts. */
export type Prompt =
  | {
      kind: 'text';
      label: string;
      initialValue?: string;
      onTab?: (value: string) => void;
      onCancel?: () => void;
      /** Accept an empty answer. By default Enter on an empty line does nothing. */
      allowEmpty?: boolean;
      /** Called with the trimmed text when the user presses Enter. */
      onSubmit: (value: string) => void;
    }
  | {
      kind: 'confirm';
      question: string;
      /** Called when the user answers yes. */
      onConfirm: () => void;
    };

export type PromptLineProps = {
  prompt: Prompt;
  /** Called when the prompt is answered or dismissed, before its callback. */
  onClose: () => void;
};

/** Renders a prompt on one line and handles the keys that answer it. */
export function PromptLine({ prompt, onClose }: PromptLineProps) {
  return prompt.kind === 'text' ? (
    <TextPrompt prompt={prompt} onClose={onClose} />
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
}: {
  prompt: Extract<Prompt, { kind: 'text' }>;
  onClose: () => void;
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
  };

  const insert = (text: string) => {
    const { value, cursor } = latest.current;
    // Whatever is typed or pasted has to stay on one line.
    const clean = text.replace(/\s*[\r\n]+\s*/g, ' ').replace(/\p{Cc}/gu, '');
    update({
      value: value.slice(0, cursor) + clean + value.slice(cursor),
      cursor: cursor + clean.length,
    });
  };

  const submit = () => {
    const answer = latest.current.value.trim();
    if (answer || prompt.allowEmpty) {
      onClose();
      prompt.onSubmit(answer);
    }
  };

  useInput((input, key) => {
    const { value, cursor } = latest.current;

    if (key.escape) {
      (prompt.onCancel ?? onClose)();
    } else if (key.tab && prompt.onTab) {
      prompt.onTab(value);
    } else if (key.return) {
      submit();
    } else if (key.leftArrow) {
      update({ value, cursor: Math.max(0, cursor - 1) });
    } else if (key.rightArrow) {
      update({ value, cursor: Math.min(value.length, cursor + 1) });
    } else if (key.home || (key.ctrl && input === 'a')) {
      update({ value, cursor: 0 });
    } else if (key.end || (key.ctrl && input === 'e')) {
      update({ value, cursor: value.length });
    } else if (key.ctrl && input === 'u') {
      update({ value: value.slice(cursor), cursor: 0 });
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
      const [text = '', ...rest] = input.split(/[\r\n]/);
      insert(text);
      if (rest.length > 0) {
        submit();
      }
    }
  });

  usePaste(insert);

  const { value, cursor } = editing;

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
    if (input === 'y' || input === 'Y') {
      onClose();
      prompt.onConfirm();
    } else if (input === 'n' || input === 'N' || key.escape) {
      onClose();
    }
  });

  return (
    <Text wrap="truncate-end">
      <Text color="yellow">{prompt.question}</Text>
      <Text dimColor> y yes · n no</Text>
    </Text>
  );
}
