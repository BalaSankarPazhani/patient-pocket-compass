import { useId, useState, type ReactNode } from "react";
import { BarChart3, Table2 } from "lucide-react";

import { SectionError } from "@/components/patient-details/section-state";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { cn } from "@/lib/utils";

/**
 * One dashboard section: a heading, a takeaway written from the data, the chart or (for screen
 * readers and anyone who prefers numbers) the same data as a table, and what it is based on.
 * Loading, error and empty states belong to the section, so one failing search doesn't blank
 * the page.
 */
export function ChartCard({
  title,
  takeaway,
  basis,
  state,
  error,
  onRetry,
  empty = "Nothing recorded in this period.",
  chart,
  table,
  className,
  children,
}: {
  title: string;
  takeaway?: string | null | undefined;
  basis?: string | null | undefined;
  state: "loading" | "error" | "empty" | "ready";
  error?: Error | null | undefined;
  onRetry?: (() => void) | undefined;
  empty?: string | undefined;
  chart?: ReactNode;
  table?: ReactNode;
  className?: string | undefined;
  children?: ReactNode;
}) {
  const [asTable, setAsTable] = useState(false);
  const headingId = useId();
  return (
    <section
      aria-labelledby={headingId}
      className={cn(
        "flex min-w-0 flex-col rounded-xl border border-border bg-card p-5 shadow-card",
        className,
      )}
    >
      <header className="flex flex-wrap items-start justify-between gap-x-4 gap-y-2">
        <div className="min-w-0">
          <h2 id={headingId} className="font-display text-2xl text-foreground">
            {title}
          </h2>
          {state === "ready" && takeaway && (
            <p className="mt-1 text-base text-foreground">{takeaway}</p>
          )}
        </div>
        {state === "ready" && table && (
          <Button
            variant="outline"
            size="sm"
            className="h-10"
            aria-pressed={asTable}
            onClick={() => setAsTable((t) => !t)}
          >
            {asTable ? <BarChart3 /> : <Table2 />}
            {asTable ? "Show as chart" : "Show as table"}
          </Button>
        )}
      </header>
      <div className="mt-4 min-w-0 flex-1">
        {state === "loading" ? (
          <div aria-busy="true" className="space-y-3">
            <Skeleton className="h-48 w-full" />
            <Skeleton className="h-4 w-40" />
          </div>
        ) : state === "error" && error ? (
          <SectionError
            title={`Couldn't load ${title.toLowerCase()}`}
            error={error}
            onRetry={onRetry ?? (() => undefined)}
          />
        ) : state === "empty" ? (
          <p className="rounded-lg border border-dashed border-border py-10 text-center text-sm text-muted-foreground">
            {empty}
          </p>
        ) : asTable ? (
          <div className="max-h-96 overflow-auto rounded-lg border border-border">{table}</div>
        ) : (
          chart
        )}
        {state === "ready" && children}
      </div>
      {state === "ready" && basis && <p className="mt-3 text-sm text-muted-foreground">{basis}</p>}
    </section>
  );
}
