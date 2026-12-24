import { InstanceError, NetworkError, NoAccess, RequestError, SessionExpired, TimeoutError } from '@/core/servicenow/errors';

/** Removes ids, e-mail addresses and hostnames from an instance's message, and shortens it. */
export function cleanMessage(text: string): string {
  const cleaned = text
    .replace(/[^\s@"'<>]+@[^\s@"'<>]+/g, '[email]')
    .replace(/[\w.-]+\.service-now\.com/gi, '[host]')
    .replace(/[0-9a-f]{32,}/gi, '[id]')
    .replace(/\s+/g, ' ')
    .trim();
  return cleaned.length > 160 ? `${cleaned.slice(0, 160)}…` : cleaned;
}

/** Says in plain words why a check failed. */
export function explain(error: unknown): string {
  if (error instanceof SessionExpired)
    return 'You are logged out, or the instance refused the session token. Log in, reload the tab and run the check again.';
  if (error instanceof NoAccess) return 'Your role cannot read this (HTTP 403).';
  if (error instanceof InstanceError) return `The instance returned an error twice (HTTP ${error.status}).`;
  if (error instanceof NetworkError) return 'Could not reach the instance.';
  if (error instanceof TimeoutError) return 'The instance took too long to answer.';
  if (error instanceof RequestError) {
    const detail = cleanMessage(error.detail);
    return `The instance refused the request (HTTP ${error.status})${detail ? `: ${detail}` : '.'}`;
  }
  return 'The check itself failed. Reload the instance tab and try again.';
}

export const seconds = (ms: number) => `${(ms / 1000).toFixed(1)} s`;
export const count = (value: number) => value.toLocaleString('en-US');
