import { useEffect, useState } from 'react';
import type { SavedSettings } from '@/core/storage';
import { store } from '@/core/storage';

/**
 * Reads the saved settings now, and again whenever any tab changes them.
 * Returns a function that stops it.
 */
export function watchSettings(listener: (saved: SavedSettings) => void): () => void {
  let latest = 0;
  let live = true;
  const read = () => {
    latest += 1;
    const asked = latest;
    void store.getSettings().then((saved) => {
      // An older read that finishes late must not replace a newer one.
      if (live && asked === latest) listener(saved);
    });
  };
  read();
  const stop = store.onSettingsChange(read);
  return () => {
    live = false;
    stop();
  };
}

/** The saved settings, kept up to date. Null until the first read. */
export function useSavedSettings(): SavedSettings | null {
  const [saved, setSaved] = useState<SavedSettings | null>(null);
  useEffect(() => watchSettings(setSaved), []);
  return saved;
}
