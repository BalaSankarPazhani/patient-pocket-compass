import { STAGE_LABELS, type Stage } from "@/lib/visits";
import { cn } from "@/lib/utils";

/** Distinct by lightness (and border style), not by hue alone. */
const STAGE_STYLES: Record<Stage, string> = {
  booked: "border-foreground/40 bg-transparent text-foreground",
  "front-desk": "border-accent bg-accent text-accent-foreground",
  ready: "border-signal bg-signal text-signal-foreground",
  "with-doctor": "border-primary bg-primary text-primary-foreground",
  // Cream with a maroon outline: the doctor is done, the front desk has one more step.
  checkout: "border-primary bg-background text-primary",
  done: "border-[#cfe5cc] bg-[#dcefd9] text-[#1e4d2f]",
  "no-show": "border-dashed border-muted-foreground bg-transparent text-muted-foreground",
  cancelled:
    "border-dashed border-muted-foreground bg-transparent text-muted-foreground line-through",
};

export function StageChip({ stage, className }: { stage: Stage; className?: string }) {
  return (
    <span
      className={cn(
        "inline-flex items-center whitespace-nowrap rounded-full border px-2.5 py-0.5 text-sm font-medium",
        STAGE_STYLES[stage],
        className,
      )}
    >
      {STAGE_LABELS[stage]}
    </span>
  );
}
