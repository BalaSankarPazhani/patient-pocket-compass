import { STAGE_LABELS, type Stage } from "@/lib/visits";
import { cn } from "@/lib/utils";

/** Distinct by lightness (and border style), not by hue alone. */
const STAGE_STYLES: Record<Stage, string> = {
  booked: "border-foreground/40 bg-transparent text-foreground",
  "front-desk": "border-accent bg-accent text-accent-foreground",
  ready: "border-signal bg-signal text-signal-foreground",
  "with-doctor": "border-primary bg-primary text-primary-foreground",
  // Dashed maroon outline: out of the room for a while, coming back (spec 06 E).
  "sent-out": "border-dashed border-primary bg-transparent text-primary",
  // Cream with a maroon outline: the doctor is done, the front desk has one more step.
  checkout: "border-primary bg-background text-primary",
  done: "border-[#cfe5cc] bg-[#dcefd9] text-[#1e4d2f]",
  "no-show": "border-dashed border-muted-foreground bg-transparent text-muted-foreground",
  cancelled:
    "border-dashed border-muted-foreground bg-transparent text-muted-foreground line-through",
};

/** `due`: a sent-out patient whose recall time has come shows "Recall now" (turmeric, bold). */
export function StageChip({
  stage,
  due = false,
  className,
}: {
  stage: Stage;
  due?: boolean;
  className?: string;
}) {
  const recall = stage === "sent-out" && due;
  return (
    <span
      className={cn(
        "inline-flex items-center whitespace-nowrap rounded-full border px-2.5 py-0.5 text-sm font-medium",
        recall ? "border-signal bg-signal font-bold text-signal-foreground" : STAGE_STYLES[stage],
        className,
      )}
    >
      {recall ? "Recall now" : STAGE_LABELS[stage]}
    </span>
  );
}
