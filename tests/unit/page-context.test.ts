// @vitest-environment happy-dom
// @vitest-environment-options {"settings": {"enableIframePageLoading": true}}
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { PageContext } from '@/features/palette/page-context';
import { filteredListPath, findMainFrame, readAddress, readPageContext, readQuery } from '@/features/palette/page-context';
import { IDS, ORIGIN } from '../mock/instance';

/** A window with this address and the test document, whose navigations are recorded. */
function fakeWindow(href: string) {
  const assign = vi.fn();
  const view = { document, location: { href, protocol: new URL(href).protocol, assign } } as unknown as Window;
  return { view, assign };
}

/** Puts a main frame showing this address in the page, or in a shadow root. */
function mainFrame(href: string, where: 'page' | 'open shadow' | 'closed shadow' | 'nested shadow' = 'page') {
  const frame = document.createElement('iframe');
  frame.id = 'gsft_main';
  const inner = fakeWindow(href);
  Object.defineProperty(frame, 'contentWindow', { value: inner.view });
  if (where === 'page') document.body.append(frame);
  else {
    const host = document.createElement('macroponent-shell');
    document.body.append(host);
    const shadow = host.attachShadow({ mode: where === 'closed shadow' ? 'closed' : 'open' });
    if (where === 'nested shadow') {
      const deeper = document.createElement('sn-canvas-main');
      shadow.append(deeper);
      deeper.attachShadow({ mode: 'open' }).append(frame);
    } else shadow.append(frame);
  }
  return { frame, assign: inner.assign };
}

const listOf = (context: PageContext) => (context.kind === 'list' ? { table: context.table, query: context.query } : context.kind);

afterEach(() => {
  document.body.replaceChildren();
});

describe('readAddress', () => {
  it.each([
    ['/incident_list.do?sysparm_query=active%3Dtrue', { kind: 'list', table: 'incident', query: 'active=true' }],
    ['/incident_list.do', { kind: 'list', table: 'incident', query: '' }],
    [`/incident.do?sys_id=${IDS.incident}`, { kind: 'form', table: 'incident', sysId: IDS.incident }],
    [`/incident.do?sys_id=${IDS.incident.toUpperCase()}`, { kind: 'form', table: 'incident', sysId: IDS.incident }],
    ['/incident.do?sys_id=-1', null],
    ['/incident.do', null],
    ['/sys.scripts.do', null],
    ['/now/nav/ui/home', null],
    ['/Bad-Table_list.do', null],
  ])('%s', (path, expected) => {
    expect(readAddress(new URL(path, ORIGIN))).toEqual(expected);
  });
});

describe('readPageContext', () => {
  it('reads a classic page and opens in the same page', () => {
    const { view, assign } = fakeWindow(`${ORIGIN}/incident_list.do?sysparm_query=active%3Dtrue`);
    const context = readPageContext(view);
    expect(listOf(context)).toEqual({ table: 'incident', query: 'active=true' });
    if (context.kind === 'list') context.open('/incident_list.do?sysparm_query=priority%3D1');
    expect(assign).toHaveBeenCalledExactlyOnceWith('/incident_list.do?sysparm_query=priority%3D1');
  });

  it.each(['page', 'open shadow', 'nested shadow'] as const)('reads the main frame in the %s, and opens in it', (where) => {
    const { view, assign: topAssign } = fakeWindow(`${ORIGIN}/now/nav/ui/home`);
    const { assign } = mainFrame(`${ORIGIN}/incident_list.do?sysparm_query=active%3Dtrue`, where);
    const context = readPageContext(view);
    expect(listOf(context)).toEqual({ table: 'incident', query: 'active=true' });
    if (context.kind === 'list') context.open('/incident_list.do');
    expect(assign).toHaveBeenCalledExactlyOnceWith('/incident_list.do');
    expect(topAssign).not.toHaveBeenCalled();
  });

  it('trusts the frame over an older page address', () => {
    const { view } = fakeWindow(`${ORIGIN}/nav_to.do?uri=${encodeURIComponent('/incident_list.do')}`);
    mainFrame(`${ORIGIN}/incident.do?sys_id=${IDS.incident}`);
    expect(readPageContext(view)).toMatchObject({ kind: 'form', table: 'incident', sysId: IDS.incident });
  });

  it('says nothing is there when the frame shows another page', () => {
    const { view } = fakeWindow(`${ORIGIN}/incident_list.do`);
    mainFrame(`${ORIGIN}/sys.scripts.do`);
    expect(readPageContext(view)).toEqual({ kind: 'other' });
  });

  it('falls back to the page address when the frame is empty, closed off or from another site', () => {
    const { view } = fakeWindow(`${ORIGIN}/incident_list.do`);
    mainFrame('about:blank');
    expect(listOf(readPageContext(view))).toEqual({ table: 'incident', query: '' });
    document.body.replaceChildren();
    mainFrame(`${ORIGIN}/problem_list.do`, 'closed shadow');
    expect(listOf(readPageContext(view))).toEqual({ table: 'incident', query: '' });
    document.body.replaceChildren();
    const frame = document.createElement('iframe');
    frame.name = 'gsft_main';
    Object.defineProperty(frame, 'contentWindow', {
      value: {
        get location() {
          throw new DOMException('Blocked a frame with origin', 'SecurityError');
        },
      },
    });
    document.body.append(frame);
    expect(listOf(readPageContext(view))).toEqual({ table: 'incident', query: '' });
  });

  it('reads the classic page inside the wrapper addresses, and keeps the wrapper', () => {
    const navTo = fakeWindow(`${ORIGIN}/nav_to.do?uri=${encodeURIComponent('/incident_list.do?sysparm_query=active=true')}`);
    const fromNavTo = readPageContext(navTo.view);
    expect(listOf(fromNavTo)).toEqual({ table: 'incident', query: 'active=true' });
    if (fromNavTo.kind === 'list') fromNavTo.open('/incident_list.do?sysparm_query=priority%3D1');
    expect(navTo.assign).toHaveBeenCalledExactlyOnceWith(
      `/nav_to.do?uri=${encodeURIComponent('/incident_list.do?sysparm_query=priority%3D1')}`,
    );

    const next = fakeWindow(
      `${ORIGIN}/now/nav/ui/classic/params/target/${encodeURIComponent('incident_list.do?sysparm_query=active=true')}`,
    );
    const fromNext = readPageContext(next.view);
    expect(listOf(fromNext)).toEqual({ table: 'incident', query: 'active=true' });
    if (fromNext.kind === 'list') fromNext.open('/incident_list.do?sysparm_query=priority%3D1');
    expect(next.assign).toHaveBeenCalledExactlyOnceWith(
      `/now/nav/ui/classic/params/target/${encodeURIComponent('incident_list.do?sysparm_query=priority%3D1')}`,
    );
  });

  it.each([
    `/nav_to.do`,
    `/nav_to.do?uri=${encodeURIComponent('/home.do')}`,
    `/now/nav/ui/classic/params/target/%E0%A4%A`,
    `/now/nav/ui/home`,
  ])('says nothing is there on %s', (path) => {
    expect(readPageContext(fakeWindow(`${ORIGIN}${path}`).view)).toEqual({ kind: 'other' });
  });
});

describe('findMainFrame', () => {
  it('finds the frame by id or name, and nothing in a page without one', () => {
    expect(findMainFrame(document)).toBeNull();
    const { frame } = mainFrame(`${ORIGIN}/incident_list.do`);
    expect(findMainFrame(document)).toBe(frame);
  });
});

describe('queries', () => {
  it.each([
    ['active=true^priority=1', 'active=true^priority=1'],
    ['  active=true  ', 'active=true'],
    ['', ''],
    [`${ORIGIN}/incident_list.do?sysparm_query=active%3Dtrue%5Epriority%3D1&sysparm_view=ess`, 'active=true^priority=1'],
    ['/incident_list.do?sysparm_view=ess&sysparm_query=state=2', 'state=2'],
    ['sysparm_query=state=2', 'state=2'],
    // An ordinary query that happens to name the field is left as it is.
    ['short_descriptionLIKEsysparm', 'short_descriptionLIKEsysparm'],
  ])('reads "%s" as "%s"', (text, query) => {
    expect(readQuery(text)).toBe(query);
  });

  it('builds the list address', () => {
    expect(filteredListPath('incident', 'active=true^ORpriority=1')).toBe('/incident_list.do?sysparm_query=active%3Dtrue%5EORpriority%3D1');
    expect(filteredListPath('incident', '')).toBe('/incident_list.do');
  });
});
