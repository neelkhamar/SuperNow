import type { PageText } from './client';

/** A record's XML page, at the two addresses to try in turn (PLAN.md section 14). */
export const xmlAddresses = (table: string, sysId: string) =>
  [
    { shape: '?XML&sys_id=', path: `/${table}.do?XML&sys_id=${sysId}` },
    { shape: '?sys_id=…&XML', path: `/${table}.do?sys_id=${sysId}&XML` },
  ] as const;

/** The page is the record as XML, not a login page or an empty answer. */
export const isRecordXml = (page: PageText, sysId: string): boolean =>
  (page.contentType.includes('xml') || page.text.trimStart().startsWith('<?xml')) && page.text.includes(sysId);
