import type { SnClient } from '@/core/servicenow/client';
import { RecordNotFound, failureText } from '@/core/servicenow/errors';
import type { SysIdSearch } from '@/core/servicenow/sysid-search';

export interface LoadedScript {
  table: string;
  name: string;
  script: string;
}

/** The record was found, but its table has no `script` field. */
export class NoScriptField extends Error {
  override name = 'NoScriptField';
  constructor(readonly table: string) {
    super(`The record was found in ${table}, but that table has no script field.`);
  }
}

export interface LoadDeps {
  client: SnClient;
  search: SysIdSearch;
}

/**
 * Finds the record of a sys_id in any table, then reads its `script` field
 * (PLAN.md section 8.7). A table without the field leaves it out of the answer.
 */
export async function loadScript(
  { client, search }: LoadDeps,
  sysId: string,
  signal: AbortSignal,
  onFullSearch?: () => void,
): Promise<LoadedScript> {
  const found = await search(sysId, { signal, onFullSearch });
  if (!found) throw new RecordNotFound();
  const row = await client.get(found.table, sysId, ['sys_id', 'name', 'script'], { signal });
  if (!row) throw new RecordNotFound();
  if (row.script === undefined) throw new NoScriptField(found.table);
  return { table: found.table, name: row.name || sysId, script: row.script };
}

/** Why a script could not be loaded, in words. */
export const loadFailureText = (error: unknown): string => (error instanceof NoScriptField ? error.message : failureText(error));
