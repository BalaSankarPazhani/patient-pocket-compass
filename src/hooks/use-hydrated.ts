import { useSyncExternalStore } from "react";

const noSubscribe = () => () => {};

/**
 * False on the server and in the hydrating render, true after (and at once for anything mounted
 * later). Route components are lazy chunks: they hydrate after the root, by which time the root
 * may already have fetched the session. Anything that renders from client-only data must wait
 * for this, or the hydrating render differs from the server's HTML ("Hydration failed").
 */
export function useHydrated(): boolean {
  return useSyncExternalStore(
    noSubscribe,
    () => true,
    () => false,
  );
}
