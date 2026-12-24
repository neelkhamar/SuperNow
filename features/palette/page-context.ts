import { isTableName, parseSysId } from '@/core/servicenow/sysid';

/**
 * What the current page shows, for the page tools (PLAN.md sections 8.3, 8.4).
 * `open` loads another path where the page is: in the same frame, or through
 * the same wrapper address.
 */
export type PageContext =
  | { kind: 'form'; table: string; sysId: string; open: (path: string) => void }
  | { kind: 'list'; table: string; query: string; open: (path: string) => void }
  | { kind: 'other' };

type Shown = { kind: 'form'; table: string; sysId: string } | { kind: 'list'; table: string; query: string };

/** A classic form (`/{table}.do?sys_id=…`) or list (`/{table}_list.do`) address. */
export function readAddress(url: URL): Shown | null {
  const list = /^\/([\w]+)_list\.do$/.exec(url.pathname)?.[1];
  if (list && isTableName(list)) return { kind: 'list', table: list, query: url.searchParams.get('sysparm_query') ?? '' };
  const form = /^\/([\w]+)\.do$/.exec(url.pathname)?.[1];
  const sysId = parseSysId(url.searchParams.get('sys_id') ?? '');
  if (form && isTableName(form) && sysId) return { kind: 'form', table: form, sysId };
  return null;
}

/**
 * The classic UI's main frame: in the page, or inside the open shadow roots of
 * a Next Experience page. Not confirmed on a real instance (section 14).
 */
export function findMainFrame(root: Document | ShadowRoot): HTMLIFrameElement | null {
  const direct = root.querySelector<HTMLIFrameElement>('iframe#gsft_main, iframe[name="gsft_main"]');
  if (direct) return direct;
  for (const element of root.querySelectorAll('*')) {
    const found = element.shadowRoot ? findMainFrame(element.shadowRoot) : null;
    if (found) return found;
  }
  return null;
}

/** The frame's address, or null while it is empty, or when the browser keeps it from this script. */
function frameAddress(frame: HTMLIFrameElement): { url: URL; window: Window } | null {
  try {
    const view = frame.contentWindow;
    if (!view || view.location.protocol !== 'https:') return null;
    return { url: new URL(view.location.href), window: view };
  } catch {
    return null;
  }
}

/** The value, or null when working it out throws, as for a badly encoded address. */
function attempt<T>(work: () => T): T | null {
  try {
    return work();
  } catch {
    return null;
  }
}

const NEXT_EXPERIENCE = /^\/now\/nav\/ui\/classic\/params\/target\/(.+)$/;

/** Reads what the page shows now. Called each time it is needed, as the frame can change without the page. */
export function readPageContext(page: Window = window): PageContext {
  const frame = findMainFrame(page.document);
  const inFrame = frame && frameAddress(frame);
  if (inFrame) {
    // The frame shows what is really there, even when the page's own address is older.
    const shown = readAddress(inFrame.url);
    return shown ? { ...shown, open: (path) => inFrame.window.location.assign(path) } : { kind: 'other' };
  }

  const top = new URL(page.location.href);
  const direct = readAddress(top);
  if (direct) return { ...direct, open: (path) => page.location.assign(path) };

  // A wrapper address with the classic page inside: keep the wrapper.
  const wrapped = (inner: string | null, wrap: (path: string) => string): PageContext | null => {
    const shown = inner ? attempt(() => readAddress(new URL(inner, top.origin))) : null;
    return shown && { ...shown, open: (path) => page.location.assign(wrap(path)) };
  };
  if (top.pathname === '/nav_to.do') {
    const found = wrapped(top.searchParams.get('uri'), (path) => `/nav_to.do?uri=${encodeURIComponent(path)}`);
    if (found) return found;
  }
  const target = NEXT_EXPERIENCE.exec(top.pathname)?.[1];
  if (target) {
    const inner = attempt(() => `/${decodeURIComponent(target).replace(/^\//, '')}`);
    const found = wrapped(inner, (path) => `/now/nav/ui/classic/params/target/${encodeURIComponent(path.slice(1))}`);
    if (found) return found;
  }
  return { kind: 'other' };
}

/** The list address with this encoded query. */
export const filteredListPath = (table: string, query: string) =>
  `/${table}_list.do${query ? `?sysparm_query=${encodeURIComponent(query)}` : ''}`;

/**
 * The query in pasted text: an encoded query as it is, or the `sysparm_query`
 * of a pasted list address.
 */
export function readQuery(text: string): string {
  const trimmed = text.trim();
  if (!/(^|[?&])sysparm_query=/.test(trimmed)) return trimmed;
  const params = new URLSearchParams(trimmed.slice(trimmed.indexOf('?') + 1));
  return (params.get('sysparm_query') ?? '').trim();
}
