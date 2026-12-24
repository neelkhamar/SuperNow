import type { SnClient } from './servicenow/client';
import { createSysIdSearch } from './servicenow/sysid-search';
import { createTableSource } from './servicenow/tables';
import { store } from './storage';

/** The table list and sys_id search of one instance, with what they learn kept per host (PLAN.md section 3). */
export function createInstanceSearch(host: string, client: SnClient) {
  const tables = createTableSource(client, {
    get: () => store.getTables(host),
    set: (list) => store.setTables(host, list),
  });
  const search = createSysIdSearch({
    client,
    tables,
    recentTables: () => store.getSysIdTables(host),
    rememberTable: (table) => store.addSysIdTable(host, table),
    loadMemory: () => store.getLookup(host),
    saveMemory: (memory) => store.setLookup(host, memory),
  });
  return { tables, search };
}
