import { formatDuration } from "@/lib/clinic-time";
import type { QueueStats } from "@/lib/visits";
import { cn } from "@/lib/utils";

type TileKey = "done" | "frontDesk" | "withDoctor" | "waiting";

const TILES: { key: TileKey; label: string; accent: string }[] = [
  { key: "done", label: "Done", accent: "bg-[#8fc48a]" },
  { key: "frontDesk", label: "Waiting for vitals", accent: "bg-accent" },
  { key: "withDoctor", label: "With doctor", accent: "bg-primary" },
  { key: "waiting", label: "Total waiting", accent: "bg-signal" },
];

/**
 * The four count tiles (2×2 on phones) and the quieter wait line beneath them. `extra` adds
 * quiet front-desk items to that line (follow-ups to book, collected today).
 */
export function QueueTiles({
  stats,
  extra,
}: {
  stats: QueueStats | null;
  extra?: React.ReactNode;
}) {
  return (
    <section aria-label="Today at a glance">
      <dl className="grid grid-cols-2 gap-3 sm:gap-4 lg:grid-cols-4">
        {TILES.map((t) => (
          <div
            key={t.key}
            className={cn(
              "relative overflow-hidden rounded-xl border border-border bg-card px-5 pb-4 pt-5 shadow-card",
              t.key === "waiting" && "border-signal/60 bg-[#fdf3dc]",
            )}
          >
            <span aria-hidden="true" className={cn("absolute inset-x-0 top-0 h-1.5", t.accent)} />
            <dt className="text-base font-medium text-muted-foreground">{t.label}</dt>
            <dd className="mt-1 font-display text-5xl leading-none text-foreground sm:text-6xl">
              {stats ? stats[t.key] : "–"}
            </dd>
            {t.key === "done" && stats && stats.checkout > 0 && (
              <dd className="mt-1.5 text-sm text-muted-foreground">{stats.checkout} at checkout</dd>
            )}
            {t.key === "waiting" && stats && stats.sentOut > 0 && (
              <dd className="mt-1.5 text-sm text-muted-foreground">{stats.sentOut} sent out</dd>
            )}
          </div>
        ))}
      </dl>
      <p className="mt-3 flex flex-wrap gap-x-6 gap-y-1 text-base text-muted-foreground">
        <span>
          Average wait{" "}
          <span className="font-medium text-foreground">
            {stats ? formatDuration(stats.averageWait) : "—"}
          </span>
        </span>
        <span>
          Longest current wait{" "}
          <span className="font-medium text-foreground">
            {stats ? formatDuration(stats.longestWait) : "—"}
          </span>
        </span>
        {extra}
      </p>
    </section>
  );
}
