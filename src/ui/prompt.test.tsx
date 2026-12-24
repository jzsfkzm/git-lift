import { afterEach, describe, expect, it, jest } from '@jest/globals';
import { cleanup } from 'ink-testing-library';
import { keys, renderUi } from '../test/render-ui.js';
import { waitFor } from '../test/wait-for.js';
import { PromptLine, type Prompt } from './prompt.js';

afterEach(cleanup);

describe('text prompt', () => {
  function open(options: Partial<Extract<Prompt, { kind: 'text' }>> = {}) {
    const onSubmit = jest.fn<(value: string) => void>();
    const onClose = jest.fn<() => void>();
    const ui = renderUi(
      <PromptLine
        prompt={{ kind: 'text', label: 'Name', onSubmit, ...options }}
        onClose={onClose}
      />,
    );
    return { ...ui, onSubmit, onClose };
  }

  it('shows the label, what was typed and how to answer', async () => {
    const { type, screen } = open();

    await type('hello');

    await waitFor(() => {
      expect(screen()).toBe('Name: hello  enter confirm · esc cancel');
    });
  });

  it('submits the trimmed text on enter, after closing', async () => {
    const { type, press, onSubmit, onClose } = open();

    await type('  my branch ');
    await press(keys.enter);

    expect(onSubmit).toHaveBeenCalledWith('my branch');
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(onClose.mock.invocationCallOrder[0]).toBeLessThan(
      onSubmit.mock.invocationCallOrder[0] ?? 0,
    );
  });

  it('does not submit an empty answer', async () => {
    const { type, press, onSubmit, onClose } = open();

    await type('   ');
    await press(keys.enter);

    expect(onSubmit).not.toHaveBeenCalled();
    expect(onClose).not.toHaveBeenCalled();
  });

  it('submits an empty answer when that is allowed', async () => {
    const { press, onSubmit } = open({ allowEmpty: true });

    await press(keys.enter);

    expect(onSubmit).toHaveBeenCalledWith('');
  });

  it('closes without submitting on escape', async () => {
    const { type, press, onSubmit, onClose } = open();

    await type('abc');
    await press(keys.escape);

    await waitFor(() => {
      expect(onClose).toHaveBeenCalledTimes(1);
    });
    expect(onSubmit).not.toHaveBeenCalled();
  });

  it('edits at the cursor', async () => {
    const { type, press, onSubmit } = open();

    await type('helo');
    await press(keys.left);
    await type('l');
    await press(keys.left, keys.left, keys.left, keys.backspace);
    await type('J');
    await press(keys.right, keys.right, keys.right, keys.right, keys.right);
    await type('!');
    await press(keys.enter);

    expect(onSubmit).toHaveBeenCalledWith('Jello!');
  });

  it('starts from the initial value, with the cursor at its end', async () => {
    const { type, press, onSubmit } = open({ initialValue: 'topic' });

    await type('-2');
    await press(keys.enter);

    expect(onSubmit).toHaveBeenCalledWith('topic-2');
  });

  it.each([
    ['modified arrows', '\u001b[1;3D', '\u001b[1;3C'],
    ['escape-prefixed arrows', '\u001b\u001b[D', '\u001b\u001b[C'],
    ['macOS word keys', '\u001bb', '\u001bf'],
  ])('moves by words with Option-Left/Right (%s)', async (_, left, right) => {
    const { type, press, onSubmit, onClose } = open({
      initialValue: 'first  café/topic',
    });

    await press(left);
    await type('new');
    await press(left, left);
    await type('X');
    await press(right, right);
    await type('Y');
    await press(keys.enter);

    expect(onSubmit).toHaveBeenCalledWith('first  Xcafé/newtopicY');
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('keeps word movement within the text, including empty input', async () => {
    const { type, press, onSubmit } = open();

    await press('\u001bb', '\u001bf');
    await type('one   ');
    await press('\u001bb', '\u001bb');
    await type('X');
    await press('\u001bf', '\u001bf', '\u001bf');
    await type('Y');
    await press(keys.enter);

    expect(onSubmit).toHaveBeenCalledWith('Xone   Y');
  });

  it('jumps to the ends and clears up to the cursor', async () => {
    const { type, press, onSubmit } = open({ initialValue: 'middle' });

    await press(keys.ctrlA);
    await type('<');
    await press(keys.ctrlE);
    await type('>');
    await press(keys.left, keys.ctrlU);
    await press(keys.enter);

    expect(onSubmit).toHaveBeenCalledWith('>');
  });

  it('deletes the previous word and trailing whitespace at the cursor', async () => {
    const { type, press, onSubmit } = open({
      initialValue: 'first café/topic   end',
    });

    await press(keys.left, keys.left, keys.left, '\u0017');
    await type('new ');
    await press(keys.enter);

    expect(onSubmit).toHaveBeenCalledWith('first new end');
  });

  it('handles Ctrl-W at the start and after whitespace alone', async () => {
    const { type, press, onSubmit } = open();

    await press('\u0017');
    await type('   ');
    await press('\u0017');
    await type('word');
    await press(keys.enter);

    expect(onSubmit).toHaveBeenCalledWith('word');
  });

  it('keeps pasted text on one line', async () => {
    const { press, onSubmit } = open();

    await press('\u001B[200~  first line\n  second line\u001B[201~');
    await press(keys.enter);

    await waitFor(() => {
      expect(onSubmit).toHaveBeenCalledWith('first line second line');
    });
  });

  it('submits at an enter that arrives together with the text before it', async () => {
    const { press, onSubmit } = open();

    await press('typed while busy\rand more');

    expect(onSubmit).toHaveBeenCalledTimes(1);
    expect(onSubmit).toHaveBeenCalledWith('typed while busy');
  });

  it('keeps up with keys that arrive faster than it renders', async () => {
    const { stdin, press, onSubmit } = open();

    for (const character of 'quick') {
      stdin.write(character);
    }
    await press(keys.enter);

    expect(onSubmit).toHaveBeenCalledWith('quick');
  });
});

describe('multiline prompt', () => {
  it('deletes a word across line breaks and reports the change', async () => {
    const onChange = jest.fn<(value: string) => void>();
    const ui = renderUi(
      <PromptLine
        prompt={{
          kind: 'text',
          label: 'Ask',
          onSubmit: () => undefined,
          initialValue: 'one\ntwo\n  ',
        }}
        onClose={() => undefined}
        multiline={{ width: 20, rows: 4, onChange }}
      />,
    );

    await ui.press('\u0017');
    expect(onChange).toHaveBeenLastCalledWith('one\n');
  });

  it('moves by words across line breaks', async () => {
    const onSubmit = jest.fn<(value: string) => void>();
    const ui = renderUi(
      <PromptLine
        prompt={{
          kind: 'text',
          label: 'Ask',
          onSubmit,
          initialValue: 'one\n  two',
        }}
        onClose={() => undefined}
        multiline={{ width: 20, rows: 4, onChange: () => undefined }}
      />,
    );

    await ui.press('\u001b[1;3D', '\u001b[1;3D');
    await ui.type('X');
    await ui.press('\u001b[1;3C', '\u001b[1;3C');
    await ui.type('Y');
    await ui.press(keys.enter);

    expect(onSubmit).toHaveBeenCalledWith('Xone\n  twoY');
  });

  it('preserves pasted paragraphs and inserts newlines without submitting', async () => {
    const onSubmit = jest.fn<(value: string) => void>();
    const ui = renderUi(
      <PromptLine
        prompt={{ kind: 'text', label: 'Ask', onSubmit }}
        onClose={() => undefined}
        multiline={{ width: 20, rows: 4, onChange: () => undefined }}
      />,
    );
    await ui.press('\u001b[200~  first line\r\nsecond line\u001b[201~');
    await ui.press('\u000a');
    await ui.type('third line');
    await waitFor(() =>
      expect(ui.screen()).toContain('first line\nsecond line\nthird line'),
    );
    expect(onSubmit).not.toHaveBeenCalled();
    await ui.press(keys.enter);
    expect(onSubmit).toHaveBeenCalledWith(
      '  first line\nsecond line\nthird line',
    );
  });

  it('keeps the cursor visible when a long draft wraps beyond the available rows', async () => {
    const onSubmit = jest.fn<(value: string) => void>();
    const ui = renderUi(
      <PromptLine
        prompt={{ kind: 'text', label: 'Ask', onSubmit }}
        onClose={() => undefined}
        multiline={{ width: 10, rows: 2, onChange: () => undefined }}
      />,
    );
    await ui.type('111111111122222222223333333333tail');
    await waitFor(() => expect(ui.screen()).toBe('3333333333\ntail '));
    await ui.press(keys.ctrlA);
    await waitFor(() => expect(ui.screen()).toBe('1111111111\n2222222222'));
    await ui.type('!');
    await ui.press(keys.enter);
    expect(onSubmit).toHaveBeenCalledWith(
      '!111111111122222222223333333333tail',
    );
  });

  it('wraps words and keeps the cursor visible while editing', async () => {
    const onSubmit = jest.fn<(value: string) => void>();
    const ui = renderUi(
      <PromptLine
        prompt={{ kind: 'text', label: 'Ask', onSubmit }}
        onClose={() => undefined}
        multiline={{ width: 10, rows: 2, onChange: () => undefined }}
      />,
    );
    await ui.type('hello world again');
    await waitFor(() => expect(ui.screen()).toContain('world\nagain'));
    await ui.press(keys.ctrlA);
    await waitFor(() => expect(ui.screen()).toContain('hello'));
    await ui.press(keys.enter);
    expect(onSubmit).toHaveBeenCalledWith('hello world again');
  });
});

describe('confirm prompt', () => {
  function open() {
    const onConfirm = jest.fn<() => void>();
    const onClose = jest.fn<() => void>();
    const ui = renderUi(
      <PromptLine
        prompt={{ kind: 'confirm', question: 'Delete it?', onConfirm }}
        onClose={onClose}
      />,
    );
    return { ...ui, onConfirm, onClose };
  }

  it('shows the question and the answers', () => {
    expect(open().screen()).toBe('Delete it? y yes · n no');
  });

  it.each(['y', 'Y'])('confirms on %s, after closing', async (answer) => {
    const { press, onConfirm, onClose } = open();

    await press(answer);

    expect(onConfirm).toHaveBeenCalledTimes(1);
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it.each(['n', 'N', keys.escape])('only closes on %j', async (answer) => {
    const { press, onConfirm, onClose } = open();

    await press(answer);

    await waitFor(() => {
      expect(onClose).toHaveBeenCalledTimes(1);
    });
    expect(onConfirm).not.toHaveBeenCalled();
  });

  it('waits for an answer it understands', async () => {
    const { press, onConfirm, onClose } = open();

    await press('x', keys.enter, keys.space);

    expect(onConfirm).not.toHaveBeenCalled();
    expect(onClose).not.toHaveBeenCalled();
  });
});
