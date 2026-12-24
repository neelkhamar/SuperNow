/**
 * ServiceNow's script box on the background script page: a visible
 * `textarea[name=script]` (PLAN.md section 14). When it is hidden, another
 * editor already covers it, so SuperNow leaves the page alone.
 */
export function findScriptBox(root: Document = document): HTMLTextAreaElement | null {
  const box = root.querySelector<HTMLTextAreaElement>('textarea[name="script"]');
  return box && box.getClientRects().length > 0 ? box : null;
}

/** The text to start with: the draft kept in this browser, else what the box holds. */
export const startingText = (draft: string | null, boxText: string): string => (draft !== null && draft !== '' ? draft : boxText);
