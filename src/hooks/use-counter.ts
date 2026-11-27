import { useCallback, useEffect, useSyncExternalStore } from "react";

import {
  COUNTER_CHANNEL,
  COUNTER_PING_MS,
  isCounterMessage,
  type CounterClinic,
  type CounterMessage,
  type CounterPayload,
} from "@/lib/counter";

/**
 * The staff side of the counter screen (spec 07 B3). One BroadcastChannel per staff window; a
 * counter window answers "hello" with "here", announces itself on opening and says "bye" when
 * it closes. Without BroadcastChannel (very old browsers) nothing here runs: "Show to patient"
 * uses the overlay and the menu item is hidden. Data travels only through the channel (same
 * browser, same origin), never in URLs.
 */

const HEARTBEAT_MS = 5_000;
const listeners = new Set<() => void>();
let channel: BroadcastChannel | null = null;
let connected = false;
let heartbeat: ReturnType<typeof setInterval> | null = null;
let waiters: ((here: boolean) => void)[] = [];
let lastClinic: CounterClinic | null = null;

export const counterSupported = () => typeof BroadcastChannel !== "undefined";

function setConnected(next: boolean) {
  if (next === connected) return;
  connected = next;
  // A newly connected counter learns the clinic's name for its idle screen.
  if (next && lastClinic) post({ type: "clinic", clinic: lastClinic });
  for (const l of listeners) l();
}

function post(message: CounterMessage) {
  try {
    channel?.postMessage(message);
  } catch {
    // A closed channel: nothing to send to.
  }
}

function ensureChannel(): BroadcastChannel | null {
  if (!counterSupported()) return null;
  if (channel) return channel;
  channel = new BroadcastChannel(COUNTER_CHANNEL);
  channel.onmessage = (e: MessageEvent) => {
    if (!isCounterMessage(e.data)) return;
    if (e.data.type === "here") {
      const resolve = waiters;
      waiters = [];
      for (const w of resolve) w(true);
      setConnected(true);
    } else if (e.data.type === "bye") {
      setConnected(false);
    }
  };
  return channel;
}

/** Asks whether a counter window is open; true when one answers within 300 ms. */
export function pingCounter(): Promise<boolean> {
  if (!ensureChannel()) return Promise.resolve(false);
  return new Promise((resolve) => {
    let done = false;
    const finish = (here: boolean) => {
      if (done) return;
      done = true;
      resolve(here);
    };
    waiters.push(finish);
    post({ type: "hello" });
    setTimeout(() => {
      if (done) return;
      waiters = waiters.filter((w) => w !== finish);
      setConnected(false);
      finish(false);
    }, COUNTER_PING_MS);
  });
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  if (listeners.size === 1 && ensureChannel()) {
    void pingCounter();
    heartbeat = setInterval(() => void pingCounter(), HEARTBEAT_MS);
  }
  return () => {
    listeners.delete(listener);
    if (listeners.size === 0 && heartbeat) {
      clearInterval(heartbeat);
      heartbeat = null;
    }
  };
}

/** The clinic the counter's idle screen names; sent to a counter when it connects. */
export function setCounterClinic(clinic: CounterClinic) {
  const changed = JSON.stringify(clinic) !== JSON.stringify(lastClinic);
  lastClinic = clinic;
  if (changed && connected) post({ type: "clinic", clinic });
}

/** Sends a payload to the counter window (no-op without one). */
export function sendToCounter(payload: CounterPayload) {
  lastClinic = payload.clinic;
  if (ensureChannel()) post({ type: "show", payload });
}

export function clearCounter(clinic?: CounterClinic) {
  if (clinic) lastClinic = clinic;
  if (ensureChannel()) post(clinic ? { type: "clear", clinic } : { type: "clear" });
}

/** Opens (or focuses) the counter window; the desk drags it to the second monitor. */
export function openCounterWindow() {
  window.open("/counter", "phoenix-counter");
}

/**
 * Whether this device has seen the where-to-place-it notice (spec 10a, privacy): the counter
 * screen faces the patient at the desk, never a waiting room. Remembered per device under
 * `phoenix.counterNoticeSeen`; if storage is blocked, only for this page load.
 */
const NOTICE_KEY = "phoenix.counterNoticeSeen";
let noticeSeenThisLoad = false;

export function counterNoticeSeen(): boolean {
  if (noticeSeenThisLoad) return true;
  try {
    return window.localStorage.getItem(NOTICE_KEY) === "true";
  } catch {
    return false;
  }
}

export function acknowledgeCounterNotice() {
  noticeSeenThisLoad = true;
  try {
    window.localStorage.setItem(NOTICE_KEY, "true");
  } catch {
    // Not remembered; noticeSeenThisLoad keeps it for this page load.
  }
}

/** Whether a counter window is connected, re-checked every 5 s while anything is watching. */
export function useCounterConnected(): boolean {
  return useSyncExternalStore(
    subscribe,
    () => connected,
    () => false,
  );
}

/** True when BroadcastChannel exists; false during SSR and the hydrating render. */
export function useCounterSupported(): boolean {
  return useSyncExternalStore(
    () => () => {},
    counterSupported,
    // Every browser Phoenix supports has BroadcastChannel: the server's HTML shows the menu item,
    // so it doesn't appear after load (spec 12 B3).
    () => true,
  );
}

/**
 * Keeps the counter following `payload` live (debounced 300 ms) while a counter is connected and
 * `active`; clears it when following stops. Without a counter nothing is sent.
 */
export function useCounterFollow(payload: CounterPayload | null, active: boolean) {
  const isConnected = useCounterConnected();
  const json = payload ? JSON.stringify(payload) : null;
  useEffect(() => {
    if (!active || !isConnected || !json) return;
    const t = setTimeout(() => sendToCounter(JSON.parse(json) as CounterPayload), 300);
    return () => clearTimeout(t);
  }, [json, active, isConnected]);
  const clinicJson = payload ? JSON.stringify(payload.clinic) : null;
  useEffect(() => {
    if (!active || !isConnected || !clinicJson) return;
    return () => clearCounter(JSON.parse(clinicJson) as CounterClinic);
  }, [active, isConnected, clinicJson]);
}

/** Show to patient: to the counter when one answers, else the caller's overlay. */
export function useShowToPatient() {
  return useCallback(async (payload: CounterPayload): Promise<"counter" | "overlay"> => {
    if (await pingCounter()) {
      sendToCounter(payload);
      return "counter";
    }
    return "overlay";
  }, []);
}
