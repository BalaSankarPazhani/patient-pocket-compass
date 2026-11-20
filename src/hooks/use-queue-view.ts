import { useCallback, useSyncExternalStore } from "react";

/**
 * The front desk's queue view: swimlanes (default) or the list (spec 07 A). Remembered per device
 * under `phoenix.queueView`; storage may be blocked, so the choice then lasts for this page load.
 */
export type QueueView = "lanes" | "list";

const KEY = "phoenix.queueView";
const DEFAULT_VIEW: QueueView = "lanes";
const listeners = new Set<() => void>();
let memoryView: QueueView | null = null;

function readView(): QueueView {
  try {
    const stored = window.localStorage.getItem(KEY);
    return stored === "list" || stored === "lanes" ? stored : DEFAULT_VIEW;
  } catch {
    return DEFAULT_VIEW;
  }
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function useQueueView(): [QueueView, (view: QueueView) => void] {
  const view = useSyncExternalStore(
    subscribe,
    () => memoryView ?? readView(),
    () => DEFAULT_VIEW,
  );
  const set = useCallback((next: QueueView) => {
    try {
      window.localStorage.setItem(KEY, next);
    } catch {
      // Not remembered; memoryView keeps it for this page load.
    }
    memoryView = next;
    for (const l of listeners) l();
  }, []);
  return [view, set];
}

/** True while `query` matches; false during SSR and the hydrating render. */
export function useMediaQuery(query: string): boolean {
  return useSyncExternalStore(
    (onChange) => {
      const mql = window.matchMedia(query);
      mql.addEventListener("change", onChange);
      return () => mql.removeEventListener("change", onChange);
    },
    () => window.matchMedia(query).matches,
    () => false,
  );
}
