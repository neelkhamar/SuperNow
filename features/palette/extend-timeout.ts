import type { Question } from '@/core/registry';
import type { SnClient } from '@/core/servicenow/client';
import { NoAccess, RequestError, failureText, reasonText } from '@/core/servicenow/errors';
import { parseSysId } from '@/core/servicenow/sysid';
import type { TimeoutProperty } from '@/core/servicenow/timeout';
import { ONE_DAY, SESSION_TIMEOUT, minutesOf, readTimeoutProperty } from '@/core/servicenow/timeout';
import { equalsQuery, listPath, recordPath } from '@/core/servicenow/urls';
import type { Env } from '@/core/settings';
import type { ToastStore } from '@/ui/toast-store';
import { timeoutQuestion } from './questions';

export interface ExtendTimeoutDeps {
  client: SnClient;
  /** The instance's alias, or its host, as the question names it. */
  instance: string;
  env: Env;
  ask: (question: Question) => Promise<boolean>;
  toasts: ToastStore;
  /** Opens a page of the instance in a new tab. */
  open: (path: string) => Promise<void>;
}

/** The property's form, or the property list filtered to its name when it does not exist yet. */
export function propertyPath(property: TimeoutProperty | null): string {
  const id = parseSysId(property?.sysId ?? '');
  return id
    ? recordPath('sys_properties', id)
    : `${listPath('sys_properties')}?sysparm_query=${encodeURIComponent(equalsQuery('name', SESSION_TIMEOUT))}`;
}

/** "Extend instance timeout to 1 day" (PLAN.md section 6.6). The palette does not offer it on production. */
export async function extendTimeout({ client, instance, env, ask, toasts, open }: ExtendTimeoutDeps): Promise<void> {
  if (env === 'prod') {
    toasts.show({ kind: 'error', text: 'This instance is marked as production, so its timeout is not changed from here.' });
    return;
  }
  let property: TimeoutProperty | null;
  try {
    property = await readTimeoutProperty(client);
  } catch (error) {
    const text =
      error instanceof NoAccess ? `The instance did not let SuperNow read ${SESSION_TIMEOUT}${reasonText(error)}.` : failureText(error);
    toasts.show({ kind: 'error', text });
    return;
  }
  if (minutesOf(property?.value) === ONE_DAY) {
    toasts.show({ kind: 'info', text: 'The session timeout is already 1 day.', lifeMs: 5000 });
    return;
  }
  if (!(await ask(timeoutQuestion(instance, property, env)))) return;
  toasts.show({ kind: 'info', text: 'Extending the session timeout.' });
  try {
    const { previous } = await client.setSessionTimeout(ONE_DAY);
    const before = previous === null ? '' : ` It was ${previous} minutes.`;
    toasts.show({ kind: 'info', text: `Session timeout is now 1 day.${before}`, lifeMs: 7000 });
  } catch (error) {
    if (!(error instanceof NoAccess || error instanceof RequestError)) {
      toasts.show({ kind: 'error', text: failureText(error) });
      return;
    }
    // The REST API refused the change, so offer ServiceNow's own form for it (PLAN.md section 14).
    // The reason is ServiceNow's: SuperNow cannot tell which role or rule refused it.
    const path = propertyPath(property);
    toasts.show({
      kind: 'error',
      text: `The instance refused the change${reasonText(error)}. You can change ${SESSION_TIMEOUT} on its own form instead.`,
      action: {
        label: 'Open the property',
        run: () => {
          toasts.clear();
          void open(path);
        },
      },
    });
  }
}
