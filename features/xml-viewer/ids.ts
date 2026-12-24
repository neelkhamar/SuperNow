/** A 32-character id: letters and digits of hex, between word boundaries. */
export const ID_PATTERN = /\b[0-9a-fA-F]{32}\b/g;

/** The id in the line at this position, or null. `from` is where the line starts in the document. */
export function idAt(line: string, from: number, position: number): string | null {
  for (const match of line.matchAll(ID_PATTERN)) {
    const start = from + match.index;
    if (position >= start && position <= start + match[0].length) return match[0].toLowerCase();
  }
  return null;
}

const escapePattern = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, (character) => `\\${character}`);

/** Where the text is found, without regard to case, at most `limit` times. */
export function findAll(document: string, text: string, limit = 10_000): Array<{ from: number; to: number }> {
  const found: Array<{ from: number; to: number }> = [];
  if (!text) return found;
  // A pattern, not lower case: lower case can change the length of a few letters, and so the positions.
  for (const match of document.matchAll(new RegExp(escapePattern(text), 'giu'))) {
    if (found.length >= limit) break;
    found.push({ from: match.index, to: match.index + match[0].length });
  }
  return found;
}
