import { useEffect, useState } from "react";

import { clinicNow, subscribeClinicClock } from "@/lib/clinic-time";

/**
 * The current clinic time (the session's demo clock when it has one, spec 12 0.1), re-read every
 * `intervalMs` (default 30 s) and whenever the clock is set, without any network request.
 */
export function useNow(intervalMs = 30_000): Date {
  const [now, setNow] = useState(() => clinicNow());
  useEffect(() => {
    const tick = () => setNow(clinicNow());
    tick();
    const timer = setInterval(tick, intervalMs);
    const unsubscribe = subscribeClinicClock(tick);
    return () => {
      clearInterval(timer);
      unsubscribe();
    };
  }, [intervalMs]);
  return now;
}
