import type { Question } from '@/core/registry';

export interface PaletteControl {
  toggle: () => void;
  open: () => void;
  close: () => void;
  isOpen: () => boolean;
  /**
   * Shows the question in the open palette. Resolves true only for an explicit
   * yes. A palette the user has closed in the meantime counts as a no.
   */
  ask: (question: Question) => Promise<boolean>;
  /** The question being asked, if any. */
  question: () => Question | null;
  /** Yes closes the palette. No goes back to what the palette showed before. */
  answer: (yes: boolean) => void;
  subscribe: (listener: () => void) => () => void;
}

/** Holds whether the palette is open, and its question, so code outside React can change them. */
export function createPaletteControl(): PaletteControl {
  let open = false;
  let pending: { question: Question; resolve: (yes: boolean) => void } | null = null;
  const listeners = new Set<() => void>();
  const notify = () => {
    for (const listener of listeners) listener();
  };
  const settle = (yes: boolean) => {
    const current = pending;
    pending = null;
    current?.resolve(yes);
  };
  const set = (next: boolean) => {
    if (!next) settle(false);
    if (open === next) return;
    open = next;
    notify();
  };

  return {
    toggle: () => set(!open),
    open: () => set(true),
    close: () => set(false),
    isOpen: () => open,
    ask(question) {
      if (!open) return Promise.resolve(false);
      settle(false);
      return new Promise<boolean>((resolve) => {
        pending = { question, resolve };
        notify();
      });
    },
    question: () => pending?.question ?? null,
    answer(yes) {
      settle(yes);
      if (yes) open = false;
      notify();
    },
    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
  };
}
