const SYS_ID = /^[0-9a-f]{32}$/i;
const TABLE_NAME = /^[A-Za-z_][A-Za-z0-9_]*$/;

/** Returns the sys_id in lower case, or null when the text is not one. */
export function parseSysId(text: string): string | null {
  const trimmed = text.trim();
  return SYS_ID.test(trimmed) ? trimmed.toLowerCase() : null;
}

export function isTableName(name: string): boolean {
  return TABLE_NAME.test(name);
}

/** A random id that no record has. */
export function unusedSysId(): string {
  return crypto.randomUUID().replaceAll('-', '');
}
