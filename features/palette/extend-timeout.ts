import type { Question } from '@/core/registry';
import type { SnClient } from '@/core/servicenow/client';
import { NoAccess, failureText } from '@/core/servicenow/errors';
import { ONE_DAY, minutesOf, readTimeoutProperty } from '@/core/servicenow/timeout';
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
}

/** "Extend instance timeout to 1 day" (PLAN.md section 6.6). The palette does not offer it on production. */
export async function extendTimeout({ client, instance, env, ask, toasts }: ExtendTimeoutDeps): Promise<void> {
  if (env === 'prod') {
    toasts.show({ kind: 'error', text: 'This instance is marked as production, so its timeout is not changed from here.' });
    return;
  }
  try {
    const property = await readTimeoutProperty(client);
    if (minutesOf(property?.value) === ONE_DAY) {
      toasts.show({ kind: 'info', text: 'The session timeout is already 1 day.', lifeMs: 5000 });
      return;
    }
    if (!(await ask(timeoutQuestion(instance, property, env)))) return;
    toasts.show({ kind: 'info', text: 'Extending the session timeout.' });
    const { previous } = await client.setSessionTimeout(ONE_DAY);
    const before = previous === null ? '' : ` It was ${previous} minutes.`;
    toasts.show({ kind: 'info', text: `Session timeout is now 1 day.${before}`, lifeMs: 7000 });
  } catch (error) {
    toasts.show({ kind: 'error', text: error instanceof NoAccess ? 'You need the admin role to change this.' : failureText(error) });
  }
}
