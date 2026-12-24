import type { OpenMode } from '@/core/messaging';
import { SessionExpired, isAbort } from '@/core/servicenow/errors';
import type { SysIdSearch } from '@/core/servicenow/sysid-search';
import type { ToastStore } from '@/ui/toast-store';

export interface OpenSysIdDeps {
  search: SysIdSearch;
  toasts: ToastStore;
  openTab: (path: string, mode: OpenMode) => Promise<unknown>;
}

/** Searches for a sys_id and opens the record, with the toasts of PLAN.md section 7.1. */
export function createOpenSysId({ search, toasts, openTab }: OpenSysIdDeps) {
  let running: AbortController | null = null;

  return async (sysId: string, mode: OpenMode): Promise<void> => {
    running?.abort();
    const current = new AbortController();
    running = current;
    const { signal } = current;
    const fail = (text: string) => {
      if (!signal.aborted) toasts.show({ kind: 'error', text });
    };

    toasts.show({ kind: 'info', text: 'Searching for the sys_id. Please wait for a few seconds.' });
    try {
      const record = await search(sysId, {
        signal,
        onFullSearch: () => {
          if (signal.aborted) return;
          toasts.show({
            kind: 'info',
            text: 'Still searching. Checking all other tables.',
            action: {
              label: 'Cancel search',
              run: () => {
                current.abort();
                toasts.clear();
              },
            },
          });
        },
      });
      if (signal.aborted) return;
      if (!record) return fail('No record found for this sys_id.');
      try {
        await openTab(record.path, mode);
      } catch {
        return fail('The record was found, but its tab could not be opened. Reload this page and try again.');
      }
      if (!signal.aborted) toasts.clear();
    } catch (error) {
      if (isAbort(error)) return;
      if (error instanceof SessionExpired) return fail('Your ServiceNow session has expired. Log in and try again.');
      fail('Could not reach the instance. Try again.');
    }
  };
}
