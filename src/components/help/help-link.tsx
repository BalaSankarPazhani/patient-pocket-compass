import { Link } from "@tanstack/react-router";

import { cn } from "@/lib/utils";

/**
 * The small "?" next to a page or panel title (spec 10a B4): opens /help at the task that
 * explains that screen. `topic` names it for screen readers and the tooltip.
 */
export const HELP_TITLE_ROW = "flex items-center gap-3";
export function HelpLink({
  anchor,
  topic,
  className,
  newTab = false,
}: {
  anchor: string;
  topic: string;
  className?: string;
  /** In a panel with unsaved typing: open the help beside it instead of leaving. */
  newTab?: boolean;
}) {
  return (
    <Link
      to="/help"
      hash={anchor}
      {...(newTab ? { target: "_blank", rel: "noopener" } : {})}
      aria-label={`Help: ${topic}${newTab ? " (opens in a new tab)" : ""}`}
      title={`Help: ${topic}`}
      className={cn(
        "inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-full border border-border bg-card font-sans text-base font-semibold text-muted-foreground hover:border-primary hover:text-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
        className,
      )}
    >
      ?
    </Link>
  );
}
