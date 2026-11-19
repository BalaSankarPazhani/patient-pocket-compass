import { useEffect, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { ChevronRight } from "lucide-react";

import { REVEAL_EVENT, sourceAnchor } from "@/components/patient-details/reveal";
import { SectionError } from "@/components/patient-details/section-state";
import { Skeleton } from "@/components/ui/skeleton";
import { clinicDate } from "@/lib/clinic-time";
import {
  agoText,
  formatFhirDate,
  groupLabs,
  type LabFlag,
  type LabRow,
  type LabValue,
} from "@/lib/clinical";
import { labsQuery } from "@/lib/patient-queries";
import { cn } from "@/lib/utils";

const FLAG_TEXT: Record<LabFlag, { mark: string; label: string }> = {
  H: { mark: "▲", label: "high" },
  L: { mark: "▼", label: "low" },
  A: { mark: "!", label: "abnormal" },
};

function Flag({ flag }: { flag: LabFlag | null }) {
  if (!flag) return null;
  return (
    <span className="ml-0.5">
      <span aria-hidden="true">{FLAG_TEXT[flag].mark}</span>
      <span className="sr-only"> ({FLAG_TEXT[flag].label})</span>
    </span>
  );
}

function Value({ v }: { v: LabValue }) {
  return (
    <span className={cn("whitespace-nowrap", v.flag && "font-medium text-primary")}>
      {v.text}
      {v.unit && <span className="ml-1 text-sm font-normal text-muted-foreground">{v.unit}</span>}
      <Flag flag={v.flag} />
    </span>
  );
}

const SPARK_W = 84;
const SPARK_H = 26;

/** A tiny trend line of the numeric values, oldest to newest; the newest point is marked. */
function Sparkline({ values }: { values: LabValue[] }) {
  const points = values
    .filter((v): v is LabValue & { value: number } => v.value !== null)
    .sort((a, b) => a.time - b.time);
  if (points.length < 2) return <span className="inline-block" style={{ width: SPARK_W }} />;
  const t0 = points[0]!.time;
  const t1 = points.at(-1)!.time;
  const lo = Math.min(...points.map((p) => p.value));
  const hi = Math.max(...points.map((p) => p.value));
  const x = (t: number) => 3 + ((t - t0) / (t1 - t0 || 1)) * (SPARK_W - 6);
  const y = (v: number) =>
    hi === lo ? SPARK_H / 2 : 3 + (1 - (v - lo) / (hi - lo)) * (SPARK_H - 6);
  const last = points.at(-1)!;
  return (
    <svg
      width={SPARK_W}
      height={SPARK_H}
      viewBox={`0 0 ${SPARK_W} ${SPARK_H}`}
      aria-hidden="true"
      className="shrink-0 overflow-visible"
    >
      <polyline
        points={points.map((p) => `${x(p.time).toFixed(1)},${y(p.value).toFixed(1)}`).join(" ")}
        fill="none"
        stroke="var(--chart-1)"
        strokeWidth="1.5"
        strokeLinejoin="round"
        strokeLinecap="round"
      />
      <circle cx={x(last.time)} cy={y(last.value)} r="2.5" fill="var(--chart-1)" />
    </svg>
  );
}

function LabRowItem({
  row,
  today,
  open,
  onToggle,
}: {
  row: LabRow;
  today: string;
  open: boolean;
  onToggle: () => void;
}) {
  const ago = agoText(row.latest.date, today);
  const panelId = `${sourceAnchor("lab", row.key)}-values`;
  return (
    <li
      id={sourceAnchor("lab", row.key)}
      className="scroll-mt-24 border-b border-border last:border-b-0"
    >
      <button
        type="button"
        onClick={onToggle}
        aria-expanded={open}
        aria-controls={panelId}
        className="grid min-h-12 w-full grid-cols-[1rem_minmax(0,1fr)_auto] items-center gap-x-3 gap-y-0.5 px-4 py-2.5 text-left hover:bg-muted/50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring sm:grid-cols-[1rem_minmax(0,1.3fr)_minmax(0,1fr)_auto_auto] sm:px-6"
      >
        <ChevronRight
          className={cn("h-4 w-4 text-muted-foreground transition-transform", open && "rotate-90")}
          aria-hidden="true"
        />
        <span className="truncate text-base font-medium text-foreground">{row.name}</span>
        <span className="text-right text-base sm:text-left">
          <Value v={row.latest} />
        </span>
        <span className="col-start-2 text-sm text-muted-foreground sm:col-start-auto sm:text-right">
          {formatFhirDate(row.latest.date)}
          {ago && <span className="block font-medium text-secondary-foreground">{ago}</span>}
        </span>
        <span className="col-start-3 row-start-2 justify-self-end sm:col-start-auto sm:row-start-auto">
          <Sparkline values={row.values} />
        </span>
      </button>
      {open && (
        <div id={panelId} className="px-4 pb-3 sm:px-6">
          <table className="w-full max-w-md text-base">
            <caption className="sr-only">All {row.name} results</caption>
            <thead>
              <tr className="text-left text-sm text-muted-foreground">
                <th className="py-1 pl-7 font-medium">Date</th>
                <th className="py-1 text-right font-medium">Result</th>
              </tr>
            </thead>
            <tbody>
              {row.values.map((v) => (
                <tr key={v.id} className="border-t border-border/60">
                  <td className="py-1.5 pl-7">{formatFhirDate(v.date)}</td>
                  <td className="py-1.5 text-right">
                    <Value v={v} />
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </li>
  );
}

/** Lab results, one row per test, the ones a GP looks at first on top. */
export function LabsPanel({ patientId, now }: { patientId: string; now: Date }) {
  const query = useQuery(labsQuery(patientId));
  const [open, setOpen] = useState<Set<string>>(() => new Set());
  const rows = query.data ? groupLabs(query.data) : null;
  const today = clinicDate(now);

  // A reminder's source link opens the row it points at.
  useEffect(() => {
    const onReveal = (e: Event) => {
      const anchor = (e as CustomEvent<string>).detail;
      const row = rows?.find((r) => sourceAnchor("lab", r.key) === anchor);
      if (row) setOpen((s) => new Set(s).add(row.key));
    };
    window.addEventListener(REVEAL_EVENT, onReveal);
    return () => window.removeEventListener(REVEAL_EVENT, onReveal);
  }, [rows]);

  const toggle = (key: string) =>
    setOpen((s) => {
      const next = new Set(s);
      if (!next.delete(key)) next.add(key);
      return next;
    });

  return (
    <section className="overflow-hidden rounded-xl border border-border bg-card shadow-card">
      <header className="flex items-baseline justify-between gap-3 border-b border-border px-4 py-4 sm:px-6">
        <h2 className="font-display text-xl text-foreground">Labs</h2>
        {rows && rows.length > 0 && (
          <span className="text-sm text-muted-foreground">
            {rows.length} test{rows.length === 1 ? "" : "s"}
          </span>
        )}
      </header>
      {query.error ? (
        <div className="p-6">
          <SectionError
            title="Couldn't load lab results"
            error={query.error}
            onRetry={() => void query.refetch()}
          />
        </div>
      ) : !rows ? (
        <div className="space-y-3 p-6">
          {Array.from({ length: 3 }).map((_, i) => (
            <Skeleton key={i} className="h-8 w-full" />
          ))}
        </div>
      ) : rows.length === 0 ? (
        <p className="px-6 py-10 text-center text-sm text-muted-foreground">
          No lab results on record.
        </p>
      ) : (
        <ul className="max-h-[32rem] overflow-auto">
          {rows.map((row) => (
            <LabRowItem
              key={row.key}
              row={row}
              today={today}
              open={open.has(row.key)}
              onToggle={() => toggle(row.key)}
            />
          ))}
        </ul>
      )}
    </section>
  );
}
