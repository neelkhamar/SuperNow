import type { CallOptions, SnClient } from './client';
import { equalsQuery } from './urls';

/** The inactivity limit for every logged-in user, in minutes (PLAN.md section 6.6). */
export const SESSION_TIMEOUT = 'glide.ui.session_timeout';
export const ONE_DAY = 1440;

export interface TimeoutProperty {
  sysId: string;
  value: string;
}

/** Reads the property, or returns null when it does not exist or the role cannot see it. */
export async function readTimeoutProperty(client: SnClient, options: CallOptions = {}): Promise<TimeoutProperty | null> {
  const [row] = await client.list('sys_properties', {
    ...options,
    query: equalsQuery('name', SESSION_TIMEOUT),
    fields: ['sys_id', 'value'],
    limit: 1,
  });
  return row ? { sysId: row.sys_id ?? '', value: (row.value ?? '').trim() } : null;
}

/** A whole number of minutes, or null for anything else. */
export function minutesOf(value: string | undefined): number | null {
  return value !== undefined && /^\d{1,7}$/.test(value.trim()) ? Number(value) : null;
}
