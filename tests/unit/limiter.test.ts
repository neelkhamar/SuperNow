import { expect, it } from 'vitest';
import { createLimiter } from '@/core/servicenow/limiter';

const pause = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

function tracked(limit: ReturnType<typeof createLimiter>) {
  const running: string[] = [];
  const started: string[] = [];
  const gates = new Map<string, () => void>();
  const run = (name: string, background = false) =>
    limit(
      () =>
        new Promise<void>((resolve) => {
          running.push(name);
          started.push(name);
          gates.set(name, () => {
            running.splice(running.indexOf(name), 1);
            resolve();
          });
        }),
      undefined,
      background,
    );
  const finish = async (name: string) => {
    gates.get(name)?.();
    await pause(0);
  };
  return { running, started, run, finish };
}

it('runs two at a time, in order', async () => {
  const { running, started, run, finish } = tracked(createLimiter(2));
  const all = ['a', 'b', 'c', 'd'].map((name) => run(name));
  await pause(0);
  expect(running).toEqual(['a', 'b']);
  await finish('a');
  expect(running).toEqual(['b', 'c']);
  for (const name of ['b', 'c', 'd']) await finish(name);
  await Promise.all(all);
  expect(started).toEqual(['a', 'b', 'c', 'd']);
});

it('starts background work only when nothing else runs or waits, and then a moment later', async () => {
  const { running, run, finish } = tracked(createLimiter(2));
  const all = [run('search 1'), run('list page 1', true), run('list page 2', true)];
  await pause(40);
  expect(running).toEqual(['search 1']);
  await finish('search 1');
  // A search that asks again at once keeps its place.
  all.push(run('search 2'));
  await pause(0);
  expect(running).toEqual(['search 2']);
  await finish('search 2');
  await pause(40);
  expect(running).toEqual(['list page 1', 'list page 2']);
  // While background work runs, a search waits only for the first free place.
  all.push(run('search 3'));
  await finish('list page 1');
  expect(running).toEqual(['list page 2', 'search 3']);
  for (const name of ['list page 2', 'search 3']) await finish(name);
  await Promise.all(all);
});

it('stops background work to make way for other work, then runs it again, and the caller gets its answer', async () => {
  const limit = createLimiter(2);
  const starts: string[] = [];
  const finish = new Map<string, () => void>();
  const task = (name: string) => (stop: AbortSignal) =>
    new Promise<string>((resolve, reject) => {
      starts.push(name);
      // As fetch does when its signal is aborted.
      stop.addEventListener('abort', () => reject(new DOMException('Stopped', 'AbortError')));
      finish.set(name, () => resolve(name));
    });
  const pages = [limit(task('page 1'), undefined, true), limit(task('page 2'), undefined, true)];
  await pause(40);
  expect(starts).toEqual(['page 1', 'page 2']);

  const search = limit(task('search'));
  await pause(0);
  // The last page to start made way, and the search did not wait.
  expect(starts).toEqual(['page 1', 'page 2', 'search']);
  finish.get('search')?.();
  expect(await search).toBe('search');
  await pause(40);
  expect(starts).toEqual(['page 1', 'page 2', 'search', 'page 2']);
  finish.get('page 1')?.();
  finish.get('page 2')?.();
  expect(await Promise.all(pages)).toEqual(['page 1', 'page 2']);
});

it('does not run background work again after its caller cancels it', async () => {
  const limit = createLimiter(1);
  const stop = new AbortController();
  let runs = 0;
  const page = limit(
    (signal) =>
      new Promise<void>((_, reject) => {
        runs += 1;
        signal.addEventListener('abort', () => reject(new DOMException('Stopped', 'AbortError')));
        stop.signal.addEventListener('abort', () => reject(new DOMException('Cancelled', 'AbortError')));
      }),
    stop.signal,
    true,
  );
  await pause(40);
  stop.abort();
  await expect(page).rejects.toMatchObject({ name: 'AbortError' });
  await pause(40);
  expect(runs).toBe(1);
});
