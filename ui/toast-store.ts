export interface Toast {
  kind: 'info' | 'error';
  text: string;
  action?: { label: string; run: () => void };
  /** An info toast for a finished action closes after this long (PLAN.md section 6.7). */
  lifeMs?: number;
}

const ERROR_LIFE_MS = 7000;

export interface ToastStore {
  /** Shows one toast in place of the current one. An error closes itself after 7 seconds, an info toast after its lifeMs. */
  show: (toast: Toast) => void;
  clear: () => void;
  current: () => Toast | null;
  subscribe: (listener: () => void) => () => void;
}

export function createToastStore(): ToastStore {
  let toast: Toast | null = null;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const listeners = new Set<() => void>();

  const set = (next: Toast | null) => {
    clearTimeout(timer);
    toast = next;
    for (const listener of listeners) listener();
  };

  return {
    show(next) {
      set(next);
      const life = next.kind === 'error' ? ERROR_LIFE_MS : next.lifeMs;
      if (life !== undefined) timer = setTimeout(() => set(null), life);
    },
    clear: () => set(null),
    current: () => toast,
    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
  };
}
