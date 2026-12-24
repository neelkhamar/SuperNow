// @vitest-environment happy-dom
import { act } from 'react';
import type { Root } from 'react-dom/client';
import { createRoot } from 'react-dom/client';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { NO_INSTANCE_TAB } from '@/core/messaging';
import type { CodeResults } from '@/core/servicenow/code-search';
import { CodeSearch, marked } from '@/features/code-search/CodeSearch';
import { HOST, IDS, ORIGIN } from '../mock/instance';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const RESULTS: CodeResults = {
  source: 'api',
  more: false,
  skipped: [],
  hits: [
    {
      table: 'sys_script_include',
      tableLabel: 'Script Include',
      sysId: IDS.scriptInclude,
      name: 'MockUtils',
      fields: [{ field: 'script', label: 'Script', lines: [{ line: 4, text: 'var gr = new GlideRecord(table);' }] }],
    },
    {
      table: 'sys_ui_action',
      tableLabel: 'UI Action',
      sysId: IDS.incident,
      name: '<b>Close</b>',
      fields: [
        { field: 'script', label: 'Script', lines: [{ line: 1, text: 'glide()' }] },
        { field: 'condition', label: 'Condition', lines: [{ line: 2, text: 'x' }] },
      ],
    },
  ],
};

let root: Root | null = null;
afterEach(() => {
  act(() => root?.unmount());
  root = null;
  document.body.replaceChildren();
});

async function render(
  options: { tabId?: number | null; url?: string; search?: (tabId: number, term: string) => Promise<CodeResults> } = {},
) {
  const { tabId = 7, url = `${ORIGIN}/home.do` } = options;
  const search = vi.fn(options.search ?? (() => Promise.resolve(RESULTS)));
  const readTab = vi.fn(() => Promise.resolve(url ? { url } : null));
  const place = document.createElement('div');
  document.body.append(place);
  root = createRoot(place);
  const settle = () => act(() => new Promise((resolve) => setTimeout(resolve, 0)));
  act(() => root?.render(<CodeSearch tabId={tabId} readTab={readTab} search={search} />));
  await settle();
  const box = () => place.querySelector<HTMLInputElement>('[aria-label="Search code"]');
  const enter = async (term: string) => {
    const input = box();
    if (!input) throw new Error('No search box');
    act(() => {
      Reflect.set(Object.getPrototypeOf(input) as object, 'value', term, input);
      input.dispatchEvent(new Event('input', { bubbles: true }));
    });
    act(() => input.form?.requestSubmit());
    await settle();
  };
  const status = () => [...place.querySelectorAll('[role="status"] p')].map((item) => item.textContent);
  return { place, search, readTab, box, enter, status, settle };
}

describe('the code search page', () => {
  it('names the instance of the tab that opened it, and puts the cursor in the box', async () => {
    const page = await render();
    expect(page.readTab).toHaveBeenCalledWith(7);
    expect(page.place.textContent).toContain(`Searches the scripts of ${HOST}.`);
    expect(document.activeElement).toBe(page.box());
    expect(page.place.querySelectorAll('button')).toHaveLength(0);
  });

  it('says what to do when it has no instance tab, or the tab is not an instance', async () => {
    for (const options of [{ tabId: null }, { url: 'https://example.com/' }, { url: '' }]) {
      const page = await render(options);
      expect(page.box()).toBeNull();
      expect(page.place.textContent).toContain('Open a ServiceNow page, then type "code search" in the palette there.');
      act(() => root?.unmount());
      root = null;
    }
  });

  it('searches on Enter, and shows each record with a link and its lines, the term marked', async () => {
    const page = await render();
    await page.enter('  glide ');
    expect(page.search).toHaveBeenCalledExactlyOnceWith(7, 'glide');
    expect(page.status()).toEqual(['2 records match "glide".', "Found with ServiceNow's code search."]);
    const links = [...page.place.querySelectorAll<HTMLAnchorElement>('.hits a')];
    expect(links.map((link) => [link.textContent, link.getAttribute('href'), link.target, link.rel])).toEqual([
      ['MockUtils', `https://${HOST}/sys_script_include.do?sys_id=${IDS.scriptInclude}`, '_blank', 'noopener noreferrer'],
      ['<b>Close</b>', `https://${HOST}/sys_ui_action.do?sys_id=${IDS.incident}`, '_blank', 'noopener noreferrer'],
    ]);
    expect(page.place.querySelector('.hits b')).toBeNull();
    expect([...page.place.querySelectorAll('.kind')].map((item) => item.textContent)).toEqual(['Script Include', 'UI Action']);
    expect([...page.place.querySelectorAll('.lines li')].map((item) => item.textContent)).toEqual([
      '4var gr = new GlideRecord(table);',
      '1glide()',
      '2x',
    ]);
    expect([...page.place.querySelectorAll('mark')].map((item) => item.textContent)).toEqual(['Glide', 'glide']);
    // A field's name is shown only when a record matched in more than one.
    expect([...page.place.querySelectorAll('.field')].map((item) => item.textContent)).toEqual(['Script', 'Condition']);
  });

  it('does not search an empty box', async () => {
    const page = await render();
    await page.enter('   ');
    expect(page.search).not.toHaveBeenCalled();
    expect(page.status()).toEqual([]);
  });

  it('says what the fallback searched, what it could not read, and when it kept only some', async () => {
    const page = await render({
      search: () => Promise.resolve({ source: 'tables', more: true, skipped: ['Client Script', 'UI Action'], hits: [] }),
    });
    await page.enter('gs.info');
    expect(page.status()).toEqual([
      'No records match "gs.info".',
      "ServiceNow's code search cannot be used here, so SuperNow searched the script field of Script Includes, Business Rules, Client Scripts, UI Actions and Fix Scripts.",
      'These could not be read: Client Script and UI Action.',
      'Only the first 50 records of each kind are shown.',
    ]);
    expect(page.place.querySelectorAll('.hits li')).toHaveLength(0);
  });

  it('says one record in the singular', async () => {
    const page = await render({ search: () => Promise.resolve({ ...RESULTS, hits: RESULTS.hits.slice(0, 1) }) });
    await page.enter('gr');
    expect(page.status()[0]).toBe('1 record matches "gr".');
  });

  it('shows that it is searching, then the reason a search failed', async () => {
    let fail: (error: Error) => void = () => undefined;
    const page = await render({ search: () => new Promise((_resolve, reject) => (fail = reject)) });
    await page.enter('gs');
    expect(page.status()).toEqual(['Searching for "gs"…']);
    act(() => fail(new Error('Your ServiceNow session has expired. Log in and try again.')));
    await page.settle();
    expect(page.status()).toEqual(['Could not search. Your ServiceNow session has expired. Log in and try again.']);
    expect(page.place.querySelector('[role="status"]')?.className).toContain('error');
  });

  it('says to open code search again when its tab was closed or left the instance', async () => {
    const page = await render({ search: () => Promise.reject(new Error(NO_INSTANCE_TAB)) });
    await page.enter('gs');
    expect(page.status()).toEqual([
      'Could not search. The ServiceNow tab this page was opened from was closed or left the instance. Open code search again from the palette there.',
    ]);
  });

  it('shows only the latest search when an earlier one answers late', async () => {
    const answers: Array<(results: CodeResults) => void> = [];
    const page = await render({ search: () => new Promise((resolve) => answers.push(resolve)) });
    await page.enter('first');
    await page.enter('second');
    act(() => answers[1]?.({ ...RESULTS, hits: [] }));
    await page.settle();
    act(() => answers[0]?.(RESULTS));
    await page.settle();
    expect(page.status()[0]).toBe('No records match "second".');
    expect(page.place.querySelectorAll('.hits > li')).toHaveLength(0);
  });
});

describe('marked', () => {
  it('marks each place the term is found, without regard to case', () => {
    expect(renderToStaticMarkup(<code>{marked('Gr gr x GR', 'gr')}</code>)).toBe(
      '<code><mark>Gr</mark> <mark>gr</mark> x <mark>GR</mark></code>',
    );
    expect(renderToStaticMarkup(<code>{marked('<i>', 'z')}</code>)).toBe('<code>&lt;i&gt;</code>');
    expect(renderToStaticMarkup(<code>{marked('abc', '')}</code>)).toBe('<code>abc</code>');
  });
});
