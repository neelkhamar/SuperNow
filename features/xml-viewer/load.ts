import type { CallOptions, SnClient } from '@/core/servicenow/client';
import { RecordNotFound, RequestError } from '@/core/servicenow/errors';
import { isRecordXml, xmlAddresses } from '@/core/servicenow/xml';
import { formatXml } from './format';

/** A record as the XML viewer shows it (PLAN.md section 8.3). */
export interface LoadedRecord {
  table: string;
  sysId: string;
  language: 'xml' | 'json';
  text: string;
  /** Where the text came from, shown under the title. */
  source: string;
}

/**
 * The record's XML page, at either address. When both are refused, the record
 * from the Table API as JSON, and the source says so.
 */
export async function loadRecord(client: SnClient, table: string, sysId: string, options: CallOptions = {}): Promise<LoadedRecord> {
  for (const { path } of xmlAddresses(table, sysId)) {
    try {
      const page = await client.getText(path, options);
      if (isRecordXml(page, sysId)) return { table, sysId, language: 'xml', text: formatXml(page.text), source: `From ${path}` };
    } catch (error) {
      // A refused address: try the next one. Anything else, such as a lost connection, ends here.
      if (!(error instanceof RequestError)) throw error;
    }
  }
  let json: unknown;
  try {
    json = await client.getJson(`/api/now/table/${table}/${sysId}?sysparm_exclude_reference_link=true`, options);
  } catch (error) {
    if (error instanceof RequestError && error.status === 404) throw new RecordNotFound();
    throw error;
  }
  const result = (json as { result?: unknown } | null)?.result;
  if (typeof result !== 'object' || result === null || Array.isArray(result)) throw new RecordNotFound();
  return {
    table,
    sysId,
    language: 'json',
    text: JSON.stringify(result, null, 2),
    source: 'The XML page was refused, so this is the record from the Table API, as JSON.',
  };
}

