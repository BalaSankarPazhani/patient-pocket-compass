import { useId, useMemo } from "react";

import { Label } from "@/components/ui/label";
import { followUpSlots, shortDay, type FollowUpRequest } from "@/lib/checkout";
import { clinicDate, clinicInstant, formatClinicTime } from "@/lib/clinic-time";
import { useClinicProfile } from "@/lib/visit-queries";
import { cn } from "@/lib/utils";

export interface Slot {
  date: string;
  time: string;
}

/**
 * Picks a day inside the doctor's requested window and a time in the clinic's opening hours (the
 * same 15-minute slots as booking). Days already past, closed or with no slot left aren't offered;
 * a window of closed days only widens to the next open day, and a window wholly past (an overdue
 * follow-up) offers the next 14 open days from today.
 */
export function FollowUpSlotPicker({
  request,
  value,
  onChange,
  now,
}: {
  request: Pick<FollowUpRequest, "start" | "end">;
  value: Slot | null;
  onChange: (slot: Slot | null) => void;
  now: Date;
}) {
  const id = useId();
  const { hours } = useClinicProfile();
  const days = useMemo(() => followUpSlots(request, now, hours), [request, now, hours]);
  const day = days.find((d) => d.date === value?.date) ?? null;

  const overdue = request.end < clinicDate(now);

  if (days.length === 0) {
    return (
      <p className="text-base text-muted-foreground">
        {overdue
          ? "No open slots in the coming weeks. Check the clinic's opening hours in Settings."
          : "The requested days have passed. Book a regular appointment instead."}
      </p>
    );
  }

  return (
    <div className="space-y-3">
      {overdue && (
        <p className="text-sm text-muted-foreground">
          The requested days have passed. Choose one of the next {days.length} open days.
        </p>
      )}
      <div role="radiogroup" aria-label="Day" className="flex flex-wrap gap-2">
        {days.map((d) => (
          <button
            key={d.date}
            type="button"
            role="radio"
            aria-checked={value?.date === d.date}
            onClick={() =>
              onChange({
                date: d.date,
                time: value && d.times.includes(value.time) ? value.time : "",
              })
            }
            className={cn(
              "inline-flex min-h-11 items-center rounded-full border px-4 text-base",
              "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
              value?.date === d.date
                ? "border-primary bg-primary text-primary-foreground"
                : "border-border bg-card text-foreground hover:bg-muted",
            )}
          >
            {shortDay(d.date)}
          </button>
        ))}
      </div>
      {day && (
        <div className="space-y-1.5">
          <Label htmlFor={`${id}-time`} className="text-base">
            Time
          </Label>
          <select
            id={`${id}-time`}
            value={value?.time ?? ""}
            onChange={(e) => onChange({ date: day.date, time: e.target.value })}
            className="flex h-11 w-full max-w-xs rounded-md border border-input bg-card px-3 text-base focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          >
            <option value="">Choose a time</option>
            {day.times.map((t) => (
              <option key={t} value={t}>
                {formatClinicTime(new Date(clinicInstant(day.date, t)))}
              </option>
            ))}
          </select>
        </div>
      )}
    </div>
  );
}
