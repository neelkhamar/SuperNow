/** The user is logged out, or the session token is no longer accepted. */
export class SessionExpired extends Error {
  override name = 'SessionExpired';
  constructor() {
    super('The ServiceNow session has expired.');
  }
}

/** The record is not there, or the user's role cannot read it. */
export class RecordNotFound extends Error {
  override name = 'RecordNotFound';
  constructor() {
    super('The record was not found.');
  }
}

/** HTTP 403: the instance refused the request for this user. */
export class NoAccess extends Error {
  override name = 'NoAccess';
  constructor(
    /** ServiceNow's own words for why, when it gave any. Shown as text only (see reasonText). */
    readonly reason = '',
  ) {
    super('Your role cannot read this table.');
  }
}

/**
 * Why a request was refused, in ServiceNow's words with the HTTP status: " (HTTP 403: Operation
 * Failed: ...)". Shown in a toast to the person whose request it was, as text.
 */
export function reasonText(error: NoAccess | RequestError): string {
  const status = error instanceof NoAccess ? 403 : error.status;
  const reason = (error instanceof NoAccess ? error.reason : error.detail).replace(/\s+/g, ' ').trim();
  const shown = reason.length > 200 ? `${reason.slice(0, 200)}…` : reason;
  return shown ? ` (HTTP ${status}: ${shown})` : ` (HTTP ${status})`;
}

/** HTTP 429 or 5xx, after one retry. */
export class InstanceError extends Error {
  override name = 'InstanceError';
  constructor(readonly status: number) {
    super(`The instance returned an error (HTTP ${status}).`);
  }
}

/** Any other refused request, such as 400 for an unknown table or 404. */
export class RequestError extends Error {
  override name = 'RequestError';
  constructor(
    readonly status: number,
    /** ServiceNow's own message. Clean it before showing it (see cleanMessage). */
    readonly detail = '',
    /** The parsed answer, when it was JSON; the page's text, when text was asked for. */
    readonly body: unknown = undefined,
  ) {
    super(`The instance refused the request (HTTP ${status}).`);
  }
}

/** The request never got an answer. */
export class NetworkError extends Error {
  override name = 'NetworkError';
  constructor() {
    super('Could not reach the instance.');
  }
}

/** The request took longer than its time limit. */
export class TimeoutError extends Error {
  override name = 'TimeoutError';
  constructor() {
    super('The request took too long.');
  }
}

/**
 * The instance refused this table for this user: HTTP 403, or 400 or 404 as
 * for a table that does not exist. A lost connection or a server error is
 * not counted, as it says nothing about the table.
 */
export function refusesTable(error: unknown): boolean {
  return error instanceof NoAccess || (error instanceof RequestError && (error.status === 400 || error.status === 404));
}

/** A write was answered, but reading it back shows the old value. */
export class NotSaved extends Error {
  override name = 'NotSaved';
  constructor() {
    super('The instance did not keep the new value.');
  }
}

/** Not one table could be checked, so the search has no answer. */
export class SearchIncomplete extends Error {
  override name = 'SearchIncomplete';
  constructor() {
    super('No table could be checked.');
  }
}

/** Errors about one request. Logging out, losing the connection and cancelling end the whole search. */
export function isLocalFailure(error: unknown): error is Error {
  return error instanceof NoAccess || error instanceof RequestError || error instanceof InstanceError || error instanceof TimeoutError;
}

export function isAbort(error: unknown): boolean {
  return error instanceof DOMException && error.name === 'AbortError';
}

export function abortError(): DOMException {
  return new DOMException('Cancelled', 'AbortError');
}

/** The words for a red toast when a request failed. Callers word a 403 for their own case first. */
export function failureText(error: unknown): string {
  if (error instanceof SessionExpired) return 'Your ServiceNow session has expired. Log in and try again.';
  if (error instanceof NetworkError) return 'Could not reach the instance. Try again.';
  if (error instanceof TimeoutError) return 'The instance took too long to answer. Try again.';
  if (error instanceof NoAccess) return 'Your role cannot do this on this instance.';
  if (error instanceof RecordNotFound) return 'The record was not found, or your role cannot read it.';
  if (error instanceof InstanceError) return `The instance returned an error (HTTP ${error.status}). Try again in a moment.`;
  if (error instanceof RequestError) return `The instance refused the request (HTTP ${error.status}).`;
  if (error instanceof NotSaved) return 'The instance did not keep the new value.';
  return 'Something went wrong. Reload this page and try again.';
}
