import { useCallback, useSyncExternalStore } from "react";

import type { TempUnit } from "@/lib/vitals-entry";

/**
 * The temperature unit this device types and reads in: °F (the default, common in Indian
 * clinics) or °C. Temperatures are always stored in °C. Remembered per device under
 * `phoenix.tempUnit`, the same way as the role.
 */
const KEY = "phoenix.tempUnit";
const DEFAULT_UNIT: TempUnit = "F";
const listeners = new Set<() => void>();
let memoryUnit: TempUnit | null = null;

function readUnit(): TempUnit {
  try {
    const stored = window.localStorage.getItem(KEY);
    return stored === "C" || stored === "F" ? stored : DEFAULT_UNIT;
  } catch {
    return DEFAULT_UNIT;
  }
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  const onStorage = (e: StorageEvent) => {
    if (e.key !== KEY) return;
    memoryUnit = null;
    listener();
  };
  window.addEventListener("storage", onStorage);
  return () => {
    listeners.delete(listener);
    window.removeEventListener("storage", onStorage);
  };
}

function setTempUnit(unit: TempUnit): void {
  try {
    window.localStorage.setItem(KEY, unit);
  } catch {
    // Storage blocked: the choice lasts for this page load only.
  }
  memoryUnit = unit;
  for (const l of listeners) l();
}

/** Server and hydrating renders use °F; the stored choice takes over after hydration. */
export function useTempUnit(): [TempUnit, (unit: TempUnit) => void] {
  const unit = useSyncExternalStore(
    subscribe,
    () => memoryUnit ?? readUnit(),
    () => DEFAULT_UNIT,
  );
  const set = useCallback((next: TempUnit) => setTempUnit(next), []);
  return [unit, set];
}
