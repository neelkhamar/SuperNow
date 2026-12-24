import { abortError } from './errors';

/** `stop` is aborted when background work must make way. The task is then run again later. */
export type Task<T> = (stop: AbortSignal) => Promise<T>;
export type Limiter = <T>(task: Task<T>, signal?: AbortSignal, background?: boolean) => Promise<T>;

/** How long nothing else must be waiting before background work starts. */
const IDLE_MS = 20;

/**
 * Runs at most `max` tasks at a time. A cancelled task that is still waiting
 * never starts. Background work, such as downloading the table list, starts
 * only when no other task is running or waiting, and makes way when one comes:
 * it is stopped and run again later, so it never holds up a search.
 */
export function createLimiter(max: number): Limiter {
  let foreground = 0;
  let background = 0;
  const waiting: Array<() => void> = [];
  const later: Array<() => void> = [];
  const stoppable: AbortController[] = [];
  let timer: ReturnType<typeof setTimeout> | undefined;

  const startBackground = () => {
    while (later.length > 0 && foreground === 0 && waiting.length === 0 && background < max) later.shift()?.();
  };
  // A short pause lets a search that is between two requests claim the place first.
  const scheduleBackground = () => {
    clearTimeout(timer);
    if (later.length > 0) timer = setTimeout(startBackground, IDLE_MS);
  };

  const acquire = (isBackground: boolean, signal: AbortSignal | undefined, again: boolean) =>
    new Promise<void>((resolve, reject) => {
      if (signal?.aborted) return reject(abortError());
      const queue = isBackground ? later : waiting;
      const start = () => {
        signal?.removeEventListener('abort', onAbort);
        if (isBackground) background += 1;
        else foreground += 1;
        resolve();
      };
      const onAbort = () => {
        const index = queue.indexOf(start);
        if (index >= 0) queue.splice(index, 1);
        reject(abortError());
      };
      if (!isBackground && foreground + background < max && waiting.length === 0) return start();
      // Work that made way goes back to the front, so pages stay in order.
      if (again) queue.unshift(start);
      else queue.push(start);
      signal?.addEventListener('abort', onAbort, { once: true });
      if (isBackground) scheduleBackground();
      // Every place is taken, and one by background work: that one makes way.
      else stoppable.pop()?.abort();
    });

  const release = (isBackground: boolean) => {
    if (isBackground) background -= 1;
    else foreground -= 1;
    if (waiting.length > 0) waiting.shift()?.();
    else scheduleBackground();
  };

  return async (task, signal, isBackground = false) => {
    for (let again = false; ; again = true) {
      await acquire(isBackground, signal, again);
      const stop = new AbortController();
      if (isBackground) stoppable.push(stop);
      try {
        return await task(stop.signal);
      } catch (error) {
        if (stop.signal.aborted && !signal?.aborted) continue;
        throw error;
      } finally {
        const index = stoppable.indexOf(stop);
        if (index >= 0) stoppable.splice(index, 1);
        release(isBackground);
      }
    }
  };
}
