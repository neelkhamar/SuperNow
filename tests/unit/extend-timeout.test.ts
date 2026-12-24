import { describe, expect, it, vi } from 'vitest';
import type { Question } from '@/core/registry';
import type { Env } from '@/core/settings';
import { extendTimeout } from '@/features/palette/extend-timeout';
import { CLEAR_CACHE, linkQuestion } from '@/features/palette/questions';
import { createToastStore } from '@/ui/toast-store';
import type { MockOptions } from '../mock/instance';
import { HOST, IDS } from '../mock/instance';
import { setup } from './helpers';

/** Runs the flow and answers the question, recording what the user saw. */
async function run(changes: Partial<MockOptions> = {}, answer = true, env: Env = 'dev') {
  const parts = setup(changes);
  const toasts = createToastStore();
  const shown: string[] = [];
  toasts.subscribe(() => shown.push(toasts.current()?.text ?? ''));
  const questions: Question[] = [];
  const opened: string[] = [];
  await extendTimeout({
    client: parts.client,
    instance: HOST,
    env,
    toasts,
    open: (path) => {
      opened.push(path);
      return Promise.resolve();
    },
    ask: (question) => {
      questions.push(question);
      return Promise.resolve(answer);
    },
  });
  const writes = parts.instance.log.filter((request) => request.method !== 'GET');
  return { parts, shown, questions, writes, opened, toasts, last: toasts.current() };
}

describe('Extend instance timeout to 1 day', () => {
  it('asks first, naming the instance and both values, then changes it and says what it was', async () => {
    const { questions, shown, writes, last, parts } = await run();
    expect(questions).toEqual([
      {
        title: 'Extend the session timeout to 1 day?',
        body: `Users will stay logged in for up to 24 hours without activity. This changes glide.ui.session_timeout from 30 to 1440 minutes for everyone on ${HOST}, and may be recorded in your current update set.`,
        yes: 'Yes, extend to 1 day',
      },
    ]);
    expect(shown).toEqual(['Extending the session timeout.', 'Session timeout is now 1 day. It was 30 minutes.']);
    expect(last).toMatchObject({ kind: 'info', lifeMs: 7000 });
    expect(writes).toHaveLength(1);
    expect(parts.instance.options.timeoutMinutes).toBe('1440');
  });

  it('stops when it is already 1 day, without asking', async () => {
    const { questions, shown, writes, last } = await run({ timeoutMinutes: '1440' });
    expect(questions).toEqual([]);
    expect(shown).toEqual(['The session timeout is already 1 day.']);
    expect(last).toMatchObject({ kind: 'info', lifeMs: 5000 });
    expect(writes).toEqual([]);
  });

  it('changes nothing when the answer is no', async () => {
    const { shown, writes, parts } = await run({}, false);
    expect(shown).toEqual([]);
    expect(writes).toEqual([]);
    expect(parts.instance.options.timeoutMinutes).toBe('30');
  });

  it('adds a warning on an instance not marked as development or test', async () => {
    const { questions } = await run({}, false, 'unknown');
    expect(questions[0]?.body).toMatch(/update set\. This instance is not marked as development or test\.$/);
    for (const env of ['dev', 'test'] as const) expect((await run({}, false, env)).questions[0]?.body).not.toContain('not marked');
  });

  it('creates the property when it does not exist, and says so in the question', async () => {
    const { questions, shown } = await run({ timeoutMinutes: null });
    expect(questions[0]?.body).toContain(`This creates glide.ui.session_timeout with 1440 minutes for everyone on ${HOST}`);
    expect(shown.at(-1)).toBe('Session timeout is now 1 day.');
  });

  // Reported on a real instance: an admin was told they needed the admin role. The toast now gives ServiceNow's own reason.
  it.each<[string, Partial<MockOptions>, string]>([
    [
      'the instance refuses to read it',
      { forbidden: ['sys_properties'] },
      'The instance did not let SuperNow read glide.ui.session_timeout (HTTP 403: Operation Failed).',
    ],
    ['the instance does not keep it', { timeoutWrites: 'ignored' }, 'The instance did not keep the new value.'],
    ['the session has ended', { loggedIn: false }, 'Your ServiceNow session has expired. Log in and try again.'],
  ])('shows a red toast when %s', async (_, changes, text) => {
    const { last } = await run(changes);
    expect(last).toEqual({ kind: 'error', text });
  });

  it("gives ServiceNow's reason when the change is refused, and offers the property's own form", async () => {
    const { last, opened, toasts, parts } = await run({ timeoutWrites: 'forbidden' });
    expect(last).toMatchObject({
      kind: 'error',
      text: 'The instance refused the change (HTTP 403: Operation Failed). You can change glide.ui.session_timeout on its own form instead.',
      action: { label: 'Open the property' },
    });
    expect(parts.instance.options.timeoutMinutes).toBe('30');
    expect(opened).toEqual([]);
    last?.action?.run();
    expect(opened).toEqual([`/sys_properties.do?sys_id=${IDS.timeoutProperty}`]);
    expect(toasts.current()).toBeNull();
  });

  it('offers the property list, filtered to its name, when the property does not exist and cannot be created', async () => {
    const { last, opened } = await run({ timeoutMinutes: null, timeoutWrites: 'forbidden' });
    expect(last?.text).toMatch(/^The instance refused the change \(HTTP 403: Operation Failed\)\./);
    last?.action?.run();
    expect(opened).toEqual(['/sys_properties_list.do?sysparm_query=name%3Dglide.ui.session_timeout']);
  });

  it('does nothing on production, where the palette does not offer it', async () => {
    const { questions, writes, last } = await run({}, true, 'prod');
    expect(questions).toEqual([]);
    expect(writes).toEqual([]);
    expect(last?.kind).toBe('error');
  });
});

describe('other questions', () => {
  it('asks before clearing the cache, in the words of PLAN.md section 6.6', () => {
    expect(CLEAR_CACHE).toEqual({
      title: 'Clear the cache on this instance?',
      body: 'It can slow the instance for everyone for a few minutes.',
      yes: 'Yes, clear the cache',
    });
  });

  it('asks before a team link that has its own question', () => {
    expect(linkQuestion('Rebuild index', 'This runs for everyone.')).toEqual({
      title: 'Open Rebuild index?',
      body: 'This runs for everyone.',
      yes: 'Yes, open Rebuild index',
    });
  });
});

describe('toasts', () => {
  it('closes an info toast for a finished action after its life, and keeps others until replaced', () => {
    vi.useFakeTimers();
    try {
      const toasts = createToastStore();
      toasts.show({ kind: 'info', text: 'Working.' });
      vi.advanceTimersByTime(60_000);
      expect(toasts.current()?.text).toBe('Working.');
      toasts.show({ kind: 'info', text: 'Done.', lifeMs: 5000 });
      vi.advanceTimersByTime(4999);
      expect(toasts.current()?.text).toBe('Done.');
      vi.advanceTimersByTime(1);
      expect(toasts.current()).toBeNull();
      // An error closes after 7 seconds, unless it has a button to choose.
      toasts.show({ kind: 'error', text: 'Failed.' });
      vi.advanceTimersByTime(7000);
      expect(toasts.current()).toBeNull();
      toasts.show({ kind: 'error', text: 'Refused.', action: { label: 'Open', run: () => undefined } });
      vi.advanceTimersByTime(60_000);
      expect(toasts.current()?.text).toBe('Refused.');
    } finally {
      vi.useRealTimers();
    }
  });
});
