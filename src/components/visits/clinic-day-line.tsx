import { useEffect, useState } from "react";

import { clinicDate, formatClinicDay, formatClinicTime } from "@/lib/clinic-time";

/**
 * The page's date with the real clinic time beside it, e.g. "Thursday, 19 November · 6:08 pm
 * IST" (Asia/Kolkata, whatever the viewer's time zone). The clock renders only after mount, so
 * server and client HTML match; until then the date shows alone. `now` comes from useNow's
 * 30-second tick. For a day other than today the clock is labelled as the current time.
 */
export function ClinicDayLine({ date, now }: { date: string; now: Date }) {
  const [mounted, setMounted] = useState(false);
  useEffect(() => setMounted(true), []);
  const isToday = date === clinicDate(now);

  return (
    <p className="mt-2 text-lg text-muted-foreground">
      {formatClinicDay(date)}
      {mounted && (
        <span>
          {" · "}
          {isToday ? "" : "now "}
          <time dateTime={now.toISOString()}>{formatClinicTime(now)} IST</time>
        </span>
      )}
    </p>
  );
}
