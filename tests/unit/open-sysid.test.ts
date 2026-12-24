import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { InstanceError, NetworkError, SearchIncomplete, SessionExpired, abortError } from '@/core/servicenow/errors';
import type { SearchOptions, SysIdSearch } from '@/core/servicenow/sysid-search';
import { createOpenSysId } from '@/features/sysid/open-sysid';
import { createToastStore } from '@/ui/toast-store';
import { IDS } from '../mock/instance';

const record = { table: 'incident', path: `/incident.do?sys_id=${IDS.incident}` };

function setup(search: SysIdSearch, openTab = vi.fn(() => Promise.resolve())) {
  const toasts = createToastStore();
  return { toasts, openTab, open: createOpenSysId({ search, toasts, openTab }) };
}

/** A search that waits until it is told to finish, and that can be cancelled. */
function heldSearch() {
  const calls: Array<{ options: SearchOptions; finish: (value: typeof record | null) => void }> = [];
  const search: SysIdSearch = (_id, options) =>
    new Promise((resolve, reject) => {
      options.signal.addEventListener('abort', () => reject(abortError()));
      calls.push({ options, finish: resolve });
    });
  return { search, calls };
}

beforeEach(() => void vi.useFakeTimers());
afterEach(() => void vi.useRealTimers());

describe('opening a sys_id', () => {
  it('shows the first toast, then opens the record and removes the toast', async () => {
    const { search, calls } = heldSearch();
    const { toasts, open, openTab } = setup(search);
    const done = open(IDS.incident, 'new');
    expect(toasts.current()).toEqual({ kind: 'info', text: 'Searching for the sys_id. Please wait for a few seconds.' });
    calls[0]?.finish(record);
    await done;
    expect(openTab).toHaveBeenCalledExactlyOnceWith(record.path, 'new');
    expect(toasts.current()).toBeNull();
  });

  it.each([
    ['nothing is found', () => Promise.resolve(null), 'No record found for this sys_id.'],
    ['the session expired', () => Promise.reject(new SessionExpired()), 'Your ServiceNow session has expired. Log in and try again.'],
    ['the connection failed', () => Promise.reject(new NetworkError()), 'Could not reach the instance. Try again.'],
    ['the instance failed', () => Promise.reject(new InstanceError(500)), 'Could not reach the instance. Try again.'],
    ['no table answered', () => Promise.reject(new SearchIncomplete()), 'Could not reach the instance. Try again.'],
  ])('shows a red toast for 7 seconds when %s', async (_name, search, text) => {
    const { toasts, open, openTab } = setup(search);
    await open(IDS.missing, 'new');
    expect(toasts.current()).toEqual({ kind: 'error', text });
    expect(openTab).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(6999);
    expect(toasts.current()).not.toBeNull();
    await vi.advanceTimersByTimeAsync(1);
    expect(toasts.current()).toBeNull();
  });

  it('says so when the tab cannot be opened', async () => {
    const { toasts, open } = setup(
      () => Promise.resolve(record),
      vi.fn(() => Promise.reject(new Error('gone'))),
    );
    await open(IDS.incident, 'new');
    expect(toasts.current()).toMatchObject({ kind: 'error', text: expect.stringContaining('could not be opened') as string });
  });

  it('offers "Cancel search" in the full search, which stops it without another toast', async () => {
    const { search, calls } = heldSearch();
    const { toasts, open, openTab } = setup(search);
    const done = open(IDS.missing, 'new');
    calls[0]?.options.onFullSearch?.();
    expect(toasts.current()).toMatchObject({ text: 'Still searching. Checking all other tables.', action: { label: 'Cancel search' } });
    toasts.current()?.action?.run();
    await done;
    expect(calls[0]?.options.signal.aborted).toBe(true);
    expect(toasts.current()).toBeNull();
    expect(openTab).not.toHaveBeenCalled();
  });

  it('cancels the previous search when a new one starts', async () => {
    const { search, calls } = heldSearch();
    const { open, openTab } = setup(search);
    const first = open(IDS.missing, 'new');
    const second = open(IDS.incident, 'current');
    await first;
    calls[1]?.finish(record);
    await second;
    expect(openTab).toHaveBeenCalledExactlyOnceWith(record.path, 'current');
  });
});

it('a new toast replaces the old one and its timer', async () => {
  const toasts = createToastStore();
  toasts.show({ kind: 'error', text: 'old' });
  await vi.advanceTimersByTimeAsync(6000);
  toasts.show({ kind: 'info', text: 'new' });
  await vi.advanceTimersByTimeAsync(60_000);
  expect(toasts.current()).toEqual({ kind: 'info', text: 'new' });
});
