/** The parts of an XML text: CDATA, comments, declarations, tags (whose quoted values may hold ">"), and text. */
const PARTS = /<!\[CDATA\[[\s\S]*?\]\]>|<!--[\s\S]*?-->|<[?!][\s\S]*?>|<(?:[^>"']|"[^"]*"|'[^']*')*>|[^<]+/g;

const isText = (part: string | undefined): boolean => part !== undefined && (!part.startsWith('<') || part.startsWith('<![CDATA['));

/**
 * Puts each element on its own line, indented, when the page sends the XML on
 * one line. An element that holds only text stays on one line, and text and
 * CDATA are kept exactly. XML that already has line breaks is left as it is.
 */
export function formatXml(text: string): string {
  if (/>[ \t]*\r?\n/.test(text)) return text;
  const parts = text.match(PARTS) ?? [];
  const lines: string[] = [];
  let depth = 0;
  const add = (line: string) => lines.push('  '.repeat(Math.max(depth, 0)) + line);
  for (let index = 0; index < parts.length; index += 1) {
    const part = parts[index] ?? '';
    if (isText(part)) {
      if (part.trim()) add(part);
    } else if (part.startsWith('</')) {
      depth -= 1;
      add(part);
    } else if (part.startsWith('<?') || part.startsWith('<!') || part.endsWith('/>')) {
      add(part);
    } else {
      const inner = parts[index + 1];
      const after = parts[index + 2];
      if (inner !== undefined && isText(inner) && after?.startsWith('</')) {
        add(part + inner + after);
        index += 2;
      } else if (inner?.startsWith('</')) {
        add(part + inner);
        index += 1;
      } else {
        add(part);
        depth += 1;
      }
    }
  }
  return lines.join('\n');
}
