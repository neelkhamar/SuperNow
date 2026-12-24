import { expect, it } from 'vitest';
import { MessageFailed, answerMessage, readAnswer } from '@/core/messaging';
import type { ActionHandlers, ShortcutHandlers } from '@/core/registry';

it('does not compile when an entry has no handler', () => {
  // `npm run typecheck` fails here if either line stops being a type error.
  // @ts-expect-error an action without a handler
  const commands: ActionHandlers = {};
  // @ts-expect-error a shortcut without a handler
  const shortcuts: ShortcutHandlers<unknown> = {};
  expect([commands, shortcuts]).toEqual([{}, {}]);
});

it('answers an unknown or malformed message with an error', async () => {
  const handlers = { 'palette.toggle': () => Promise.resolve(null) };
  for (const raw of [undefined, 'x', { type: 'nope' }, { type: 'tab.open', path: 1 }, { type: 'token.get' }]) {
    expect(await answerMessage(raw, handlers)).toEqual({ ok: false, error: 'Unknown message' });
  }
  expect(await answerMessage({ type: 'palette.toggle' }, handlers)).toEqual({ ok: true, data: null });
  await expect(readAnswer(Promise.resolve({ ok: false, error: 'x' }))).rejects.toBeInstanceOf(MessageFailed);
  await expect(readAnswer(Promise.resolve(undefined))).rejects.toBeInstanceOf(MessageFailed);
});
