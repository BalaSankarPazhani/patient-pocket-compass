import { useEffect, useRef, useState } from "react";

import {
  createCounterScreen,
  idlePayload,
  type CounterClinic,
  type CounterPayload,
} from "@/lib/counter";

/**
 * Drives a PatientView from messages: shows each payload and returns to idle after 60 s or on
 * Clear. Used by the overlay and by the /counter window.
 */
export function useCounterScreen(initial: CounterPayload) {
  const [payload, setPayload] = useState<CounterPayload>(initial);
  const screen = useRef<ReturnType<typeof createCounterScreen> | null>(null);
  if (!screen.current) screen.current = createCounterScreen(setPayload, undefined, initial.clinic);
  useEffect(() => () => screen.current?.dispose(), []);
  return { payload, screen: screen.current };
}

export const emptyClinic: CounterClinic = { name: "", tagline: "", links: [] };
export const emptyIdle = idlePayload(emptyClinic);
