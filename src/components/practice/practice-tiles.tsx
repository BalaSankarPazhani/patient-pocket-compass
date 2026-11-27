import { Skeleton } from "@/components/ui/skeleton";
import { formatDuration } from "@/lib/clinic-time";
import {
  compare,
  formatCount,
  formatShare,
  type Change,
  type PeriodSummary,
} from "@/lib/practice-stats";
import type { TilesReady } from "@/lib/practice-queries";
import { cn } from "@/lib/utils";

interface Tile {
  key: string;
  ready: boolean;
  label: string;
  value: string;
  change: Change;
  basis: string;
}

/**
 * The six headline numbers, each with its change on the previous period and what it rests on.
 * Each appears as soon as its own data is in (spec 12 B2); until then, a placeholder its size.
 */
export function PracticeTiles({
  current,
  previous,
  days,
  ready,
}: {
  current: PeriodSummary;
  previous: PeriodSummary;
  days: number;
  ready: TilesReady;
}) {
  const visits = (n: number) => `based on ${formatCount(n)} visit${n === 1 ? "" : "s"}`;
  const tiles: Tile[] = [
    {
      key: "visits",
      ready: ready.visits,
      label: "Visits",
      value: formatCount(current.visits),
      change: compare(current.visits, previous.visits || null, "count", "higher"),
      basis: `${formatCount(previous.visits)} the ${days} days before`,
    },
    {
      key: "new",
      ready: ready.newPatients,
      label: "New patients",
      value: formatCount(current.newPatients),
      change: compare(
        current.newShare,
        previous.visits ? previous.newShare : null,
        "rate",
        "higher",
      ),
      basis: `${formatShare(current.newShare)} of visits · ${visits(current.visits)}`,
    },
    {
      key: "wait",
      ready: ready.visits,
      label: "Median wait",
      value: current.medianWait === null ? "—" : formatDuration(current.medianWait),
      change: compare(current.medianWait, previous.medianWait, "minutes", "lower"),
      basis: `arrived → called in · ${visits(current.waitBase)}`,
    },
    {
      key: "consult",
      ready: ready.visits,
      label: "Median consult",
      value: current.medianConsult === null ? "—" : formatDuration(current.medianConsult),
      change: compare(current.medianConsult, previous.medianConsult, "minutes", "neither"),
      basis: `with the doctor · ${visits(current.consultBase)}`,
    },
    {
      key: "no-show",
      ready: ready.noShows,
      label: "No-show rate",
      value: formatShare(current.noShowRate),
      change: compare(current.noShowRate, previous.noShowRate, "rate", "lower"),
      basis: `based on ${formatCount(current.noShowBase)} booked appointments`,
    },
    {
      key: "follow-ups",
      ready: ready.followUps,
      label: "Follow-ups kept",
      value: formatShare(current.followUpsKept),
      change: compare(current.followUpsKept, previous.followUpsKept, "rate", "higher"),
      basis: `based on ${formatCount(current.followUpBase)} follow-ups due`,
    },
  ];
  return (
    <dl className="grid grid-cols-2 gap-3 sm:gap-4 md:grid-cols-3 xl:grid-cols-6">
      {tiles.map((t) =>
        !t.ready ? (
          <Skeleton key={t.key} className="h-36 rounded-xl" aria-label={`${t.label}: loading`} />
        ) : (
          <div
            key={t.key}
            className="flex min-w-0 flex-col rounded-xl border border-border bg-card px-4 pb-4 pt-4 shadow-card sm:px-5"
          >
            <dt className="text-base font-medium text-muted-foreground">{t.label}</dt>
            <dd className="mt-1 font-display text-4xl leading-none text-foreground">{t.value}</dd>
            <dd
              className={cn(
                "mt-2 text-sm font-medium",
                t.change.better === true && "text-[#2f7d4f]",
                t.change.better === false && "text-destructive",
                t.change.better === null && "text-muted-foreground",
              )}
            >
              {t.change.text}
              {t.change.direction && t.change.direction !== "same" && (
                <span className="sr-only">
                  {" "}
                  {t.change.better === null
                    ? `(compared with the previous ${days} days)`
                    : `(${t.change.better ? "better" : "worse"} than the previous ${days} days)`}
                </span>
              )}
            </dd>
            <dd className="mt-auto pt-2 text-xs leading-snug text-muted-foreground">{t.basis}</dd>
          </div>
        ),
      )}
    </dl>
  );
}
