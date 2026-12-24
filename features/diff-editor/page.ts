/** Hides the page under the diff editor, but not SuperNow's own palette (PLAN.md section 8.7). */
export const HIDE_PAGE = 'body > :not(supernow-diff, supernow-palette) { display: none !important; }';

/** Editors that other extensions draw: Monaco, CodeMirror 5 and 6, and Ace. */
const EDITORS = '.monaco-editor, .cm-editor, .CodeMirror, .ace_editor';

/** An editor already in the page, or in an open shadow root at its top level. */
export function findOtherEditor(page: Document): Element | null {
  const direct = page.querySelector(EDITORS);
  if (direct) return direct;
  for (const element of page.querySelectorAll('body > *')) {
    if (element.localName === 'supernow-palette') continue;
    const inside = element.shadowRoot?.querySelector(EDITORS);
    if (inside) return inside;
  }
  return null;
}

/** Resolves once the page has loaded and other extensions' scripts have had their turn. */
export function settled(page: Window = window): Promise<void> {
  return new Promise((resolve) => {
    const after = () => page.setTimeout(resolve, 0);
    if (page.document.readyState === 'complete') after();
    else page.addEventListener('load', after, { once: true });
  });
}
