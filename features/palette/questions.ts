import type { Question } from '@/core/registry';
import type { TimeoutProperty } from '@/core/servicenow/timeout';
import { ONE_DAY, SESSION_TIMEOUT } from '@/core/servicenow/timeout';
import type { Env } from '@/core/settings';

/** PLAN.md section 6.6. */
export const CLEAR_CACHE: Question = {
  title: 'Clear the cache on this instance?',
  body: 'It can slow the instance for everyone for a few minutes.',
  yes: 'Yes, clear the cache',
};

/** Names the instance, the old and new values, who it affects, and the update set (PLAN.md section 6.6). */
export function timeoutQuestion(instance: string, property: TimeoutProperty | null, env: Env): Question {
  const change = property
    ? `This changes ${SESSION_TIMEOUT} from ${property.value || 'an empty value'} to ${ONE_DAY} minutes`
    : `This creates ${SESSION_TIMEOUT} with ${ONE_DAY} minutes`;
  return {
    title: 'Extend the session timeout to 1 day?',
    body: [
      'Users will stay logged in for up to 24 hours without activity.',
      `${change} for everyone on ${instance}, and may be recorded in your current update set.`,
      ...(env === 'unknown' ? ['This instance is not marked as development or test.'] : []),
    ].join(' '),
    yes: 'Yes, extend to 1 day',
  };
}

/** A team link command that asks first, with the text from the settings file. */
export function linkQuestion(label: string, confirm: string): Question {
  return { title: `Open ${label}?`, body: confirm, yes: `Yes, open ${label}` };
}
