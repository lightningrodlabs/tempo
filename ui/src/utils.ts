import type { EntryHash } from '@holochain/client';

export const hashEqual = (a: EntryHash | undefined, b: EntryHash | undefined): boolean => {
  if (!a || !b) return !a && !b;
  if (a.length !== b.length) return false;
  for (let i = a.length - 1; i >= 0; i -= 1) {
    if (a[i] !== b[i]) return false;
  }
  return true;
};

export const isTauriContext = () =>
  (window as any).__TAURI_INTERNALS__ !== undefined;
