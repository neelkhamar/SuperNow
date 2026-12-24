import type { OpenMode } from '@/core/messaging';
import type { ActionContext, ActionHandlers, ActionId } from '@/core/registry';
import type { SnClient } from '@/core/servicenow/client';
import { failureText } from '@/core/servicenow/errors';
import type { MenuList } from '@/core/servicenow/menu';
import type { NumberedRecord } from '@/core/servicenow/records';
import { findByNumber, recordLink } from '@/core/servicenow/records';
import type { TableList } from '@/core/servicenow/tables';
import { PAGES, formBuilderPath, listPath, recordPath, tableConfigurationPath, tableDefinitionPath } from '@/core/servicenow/urls';
import type { Settings } from '@/core/settings';
import { envFor } from '@/core/settings';
import type { Toast, ToastStore } from '@/ui/toast-store';
import { extendTimeout } from './extend-timeout';
import type { PageContext } from './page-context';
import { filteredListPath, readQuery } from './page-context';
import { CLEAR_CACHE, linkQuestion } from './questions';

export interface ActionDeps {
  origin: string;
  client: SnClient;
  settings: () => Promise<Settings>;
  toasts: ToastStore;
  openTab: (path: string, mode: OpenMode) => Promise<unknown>;
  /** Searches for the sys_id and opens the record, with its own toasts (PLAN.md section 7). */
  openSysId: (sysId: string, mode: OpenMode) => Promise<void>;
  /**
   * Writes the link as rich and plain text. It gets the link as a promise, so
   * the write can start while the click still counts as the user's.
   */
  copy: (link: Promise<{ html: string; text: string }>) => Promise<void>;
  /** Downloads the table list and the menu again. */
  refreshLists: () => Promise<{ tables: TableList; menu: MenuList }>;
  /** What the page shows now (PLAN.md sections 8.3, 8.4). */
  page: () => PageContext;
  copyText: (text: string) => Promise<void>;
  /** Loads the record and shows it in the XML panel (PLAN.md section 8.3). */
  showXml: (table: string, sysId: string) => Promise<void>;
  /** Opens the code search page for this tab's instance (PLAN.md section 8.6). */
  openCodeSearch: () => Promise<unknown>;
}

const LOOKUP_TIMEOUT_MS = 20_000;
const NOT_A_LIST = 'This page no longer shows a list. Open the list, then try again.';
const NOT_A_RECORD = 'This page no longer shows a record. Open the record, then try again.';
const DONE_MS = 5000;

class NotFound extends Error {
  override name = 'NotFound';
}

const number = (count: number) => count.toLocaleString('en-US');

/** What every palette control does (PLAN.md section 2). */
export function createActions(deps: ActionDeps): ActionHandlers {
  const { toasts } = deps;
  const host = new URL(deps.origin).host;

  /** Shows a toast, and returns a function that removes it only if no other toast replaced it. */
  const show = (toast: Toast) => {
    toasts.show(toast);
    return () => {
      if (toasts.current() === toast) toasts.clear();
    };
  };

  async function go(path: string, context: ActionContext): Promise<void> {
    context.close();
    try {
      await deps.openTab(path, context.mode);
    } catch {
      toasts.show({ kind: 'error', text: 'The page could not be opened. Reload this page and try again.' });
    }
  }
  const page = (path: string) => (_input: string, context: ActionContext) => go(path, context);

  async function lookUp(recordNumber: string): Promise<NumberedRecord> {
    const { numberPrefixes } = await deps.settings();
    const record = await findByNumber(deps.client, recordNumber, numberPrefixes, { timeout: LOOKUP_TIMEOUT_MS });
    if (!record) throw new NotFound();
    return record;
  }
  const lookupFailure = (recordNumber: string, error: unknown) =>
    error instanceof NotFound ? `No record found for ${recordNumber}.` : failureText(error);

  const handlers: ActionHandlers = {
    'sysid.open'(sysId, context) {
      context.close();
      return deps.openSysId(sysId, context.mode);
    },

    async 'record.open'(recordNumber, context) {
      context.close();
      const done = show({ kind: 'info', text: `Looking up ${recordNumber}.` });
      try {
        const record = await lookUp(recordNumber);
        await deps.openTab(recordPath(record.table, record.sysId), context.mode);
        done();
      } catch (error) {
        toasts.show({ kind: 'error', text: lookupFailure(recordNumber, error) });
      }
    },

    async 'record.copyLink'(recordNumber, context) {
      context.close();
      show({ kind: 'info', text: `Copying the link to ${recordNumber}.` });
      const link = lookUp(recordNumber).then((record) => recordLink(deps.origin, record));
      const failed = link.then(
        () => null,
        (error: unknown) => error,
      );
      try {
        await deps.copy(link);
        toasts.show({ kind: 'info', text: `Link to ${recordNumber} copied.`, lifeMs: DONE_MS });
      } catch {
        const error = await failed;
        toasts.show({
          kind: 'error',
          text: error ? lookupFailure(recordNumber, error) : 'Could not copy. Click the page, then try again.',
        });
      }
    },

    'table.open': (table, context) => go(listPath(table), context),
    'table.definition': (table, context) => go(tableDefinitionPath(table), context),
    'table.formBuilder': (table, context) => go(formBuilderPath(table), context),
    'table.configuration': (table, context) => go(tableConfigurationPath(table), context),
    'page.open': (path, context) => go(path, context),

    'shortcut.scope'(input, context) {
      const colon = input.indexOf(':');
      context.scope(colon < 0 ? input : input.slice(0, colon), colon < 0 ? '' : input.slice(colon + 1));
    },
    'shortcut.record': (path, context) => go(path, context),

    'command.backgroundScripts': page(PAGES.backgroundScripts),
    'command.diffEditor': page(PAGES.diffEditor),
    'command.stats': page(PAGES.stats),
    'command.cancelTransactions': page(PAGES.cancelTransactions),

    async 'command.clearCache'(_input, context) {
      if (await context.ask(CLEAR_CACHE)) await go(PAGES.clearCache, context);
    },

    async 'command.extendTimeout'(_input, context) {
      let asked = false;
      const done = show({ kind: 'info', text: 'Reading glide.ui.session_timeout.' });
      const settings = await deps.settings();
      await extendTimeout({
        client: deps.client,
        instance: host,
        env: envFor(settings, host),
        toasts,
        open: async (path) => {
          try {
            await deps.openTab(path, 'new');
          } catch {
            toasts.show({ kind: 'error', text: 'The page could not be opened. Reload this page and try again.' });
          }
        },
        ask: (question) => {
          asked = true;
          done();
          return context.ask(question);
        },
      });
      // The answer closes the palette or goes back to it. Without a question, close it so the toast is seen.
      if (!asked) context.close();
    },

    async 'link.open'(label, context) {
      const link = (await deps.settings()).linkCommands.find((item) => item.label === label);
      if (!link) {
        context.close();
        toasts.show({ kind: 'error', text: `"${label}" is no longer in the settings.` });
        return;
      }
      if (link.confirm && !(await context.ask(linkQuestion(link.label, link.confirm)))) return;
      await go(link.path, context);
    },

    'list.filter'(_table, context) {
      const page = deps.page();
      if (page.kind !== 'list') {
        context.close();
        toasts.show({ kind: 'error', text: NOT_A_LIST });
        return;
      }
      context.filter(page.table, page.query);
    },

    'list.applyQuery'(text, context) {
      const page = deps.page();
      context.close();
      if (page.kind !== 'list') {
        toasts.show({ kind: 'error', text: NOT_A_LIST });
        return;
      }
      // In the frame that shows the list, so the page around it stays.
      page.open(filteredListPath(page.table, readQuery(text)));
    },

    async 'list.copyQuery'(query, context) {
      context.close();
      try {
        await deps.copyText(query);
        toasts.show({ kind: 'info', text: 'Query copied.', lifeMs: DONE_MS });
      } catch {
        toasts.show({ kind: 'error', text: 'Could not copy. Click the page, then try again.' });
      }
    },

    async 'command.codeSearch'(_input, context) {
      context.close();
      try {
        await deps.openCodeSearch();
      } catch {
        toasts.show({ kind: 'error', text: 'The code search page could not be opened. Reload this page and try again.' });
      }
    },

    async 'record.xml'(_sysId, context) {
      const page = deps.page();
      context.close();
      if (page.kind !== 'form') {
        toasts.show({ kind: 'error', text: NOT_A_RECORD });
        return;
      }
      const done = show({ kind: 'info', text: 'Loading the XML.' });
      try {
        await deps.showXml(page.table, page.sysId);
        done();
      } catch (error) {
        toasts.show({ kind: 'error', text: failureText(error) });
      }
    },

    async 'palette.refresh'() {
      show({ kind: 'info', text: 'Reloading the table and menu lists.' });
      try {
        const { tables, menu } = await deps.refreshLists();
        if (tables.source === 'bundled') {
          toasts.show({
            kind: 'error',
            text: `The table list could not be read, so the palette uses ${number(tables.tables.length)} common tables. ${failureText(tables.problem)}`,
          });
        } else if (menu.problem) {
          toasts.show({ kind: 'error', text: `The tables were reloaded, but the menu could not be read. ${failureText(menu.problem)}` });
        } else {
          toasts.show({
            kind: 'info',
            text: `Reloaded ${number(tables.tables.length)} tables and ${number(menu.pages.length)} menu pages.`,
            lifeMs: DONE_MS,
          });
        }
      } catch (error) {
        toasts.show({ kind: 'error', text: failureText(error) });
      }
    },
  };

  // Nothing fails silently: an unexpected error closes the palette and says so.
  const safe = {} as ActionHandlers;
  for (const id of Object.keys(handlers) as ActionId[]) {
    safe[id] = async (input, context) => {
      try {
        await handlers[id](input, context);
      } catch (error) {
        context.close();
        toasts.show({ kind: 'error', text: failureText(error) });
      }
    };
  }
  return safe;
}
