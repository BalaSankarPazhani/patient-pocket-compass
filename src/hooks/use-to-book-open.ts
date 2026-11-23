import { useCallback, useSyncExternalStore } from "react";

/**
 * Whether the doctor's "To book" section on Appointments is open (spec 09c C). It starts
 * collapsed so the day's appointments come first; the choice is remembered per device under
 * `phoenix.toBookOpen`. Storage may be blocked, so the choice then lasts for this page load.
 */
const KEY = "phoenix.toBookOpen";
const listeners = new Set<() => void>();
let memoryOpen: boolean | null = null;

function readOpen(): boolean {
  try {
    return window.localStorage.getItem(KEY) === "true";
  } catch {
    return false;
  }
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function useToBookOpen(): [boolean, (open: boolean) => void] {
  const open = useSyncExternalStore(
    subscribe,
    () => memoryOpen ?? readOpen(),
    () => false,
  );
  const set = useCallback((next: boolean) => {
    try {
      window.localStorage.setItem(KEY, String(next));
    } catch {
      // Not remembered; memoryOpen keeps it for this page load.
    }
    memoryOpen = next;
    for (const l of listeners) l();
  }, []);
  return [open, set];
}
