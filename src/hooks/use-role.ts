import { useCallback, useSyncExternalStore } from "react";

/**
 * Who is using this device: the doctor or the front desk. A demo convenience, not
 * authentication. Stored per device under `phoenix.role`; every component reading it updates
 * together when it changes (and across tabs, via the storage event).
 */
export const ROLES = [
  { value: "doctor", label: "Dr. Anu Darshini" },
  { value: "front-desk", label: "Front desk" },
] as const;
export type Role = (typeof ROLES)[number]["value"];

const ROLE_KEY = "phoenix.role";
const DEFAULT_ROLE: Role = "doctor";
const listeners = new Set<() => void>();
// Keeps the choice for this page load even when storage is blocked.
let memoryRole: Role | null = null;

function isRole(value: unknown): value is Role {
  return ROLES.some((r) => r.value === value);
}

function readRole(): Role {
  try {
    const stored = window.localStorage.getItem(ROLE_KEY);
    return isRole(stored) ? stored : DEFAULT_ROLE;
  } catch {
    return DEFAULT_ROLE;
  }
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  const onStorage = (e: StorageEvent) => {
    if (e.key !== ROLE_KEY) return;
    memoryRole = null;
    listener();
  };
  window.addEventListener("storage", onStorage);
  return () => {
    listeners.delete(listener);
    window.removeEventListener("storage", onStorage);
  };
}

export function setRole(role: Role): void {
  try {
    window.localStorage.setItem(ROLE_KEY, role);
  } catch {
    // Storage blocked (private mode, quota): the choice just isn't remembered.
  }
  memoryRole = role;
  for (const l of listeners) l();
}

/**
 * The server and the hydrating render use the default role, so both renders match; the stored
 * choice takes over right after hydration.
 */
export function useRole(): [Role, (role: Role) => void] {
  const role = useSyncExternalStore(
    subscribe,
    () => memoryRole ?? readRole(),
    () => DEFAULT_ROLE,
  );
  const set = useCallback((next: Role) => setRole(next), []);
  return [role, set];
}
