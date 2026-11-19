import { CartesianGrid, Line, LineChart, ReferenceArea, XAxis, YAxis } from "recharts";

import { ChartContainer, ChartLegend, ChartLegendContent, ChartTooltip, type ChartConfig } from "@/components/ui/chart";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { useNow } from "@/hooks/use-now";
import { clinicDate } from "@/lib/clinic-time";
import {
  VITAL_RANGES,
  axisTicks,
  formatFhirDate,
  formatFhirTime,
  formatUnit,
  vitalAxisDomain,
  vitalFlag,
  type RangeKey,
} from "@/lib/clinical";
import { cn } from "@/lib/utils";

export type VitalsView = "chart" | "table";

export interface VitalPoint {
  date: string;
  time: number;
  [series: string]: number | string | null;
}

export interface VitalSeriesDef {
  key: string;
  label: string;
  color: string;
  /** Which clinical range sets the axis, the shaded normal band and the flags. */
  rangeKey: RangeKey;
}

interface Props {
  title: string;
  loinc: string;
  unit: string;
  points: VitalPoint[];
  series: VitalSeriesDef[];
  view: VitalsView;
  /** A short note under the chart, e.g. which cut-offs the band uses. */
  note?: string;
}

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

function axisDate(time: number, spanMs: number): string {
  const d = new Date(time);
  const year = d.getFullYear();
  if (spanMs > 3 * 365 * 24 * 3600 * 1000) return String(year);
  return `${MONTHS[d.getMonth()]} ${String(year).slice(2)}`;
}

function formatValue(v: number | string | null | undefined): string {
  if (typeof v !== "number") return "—";
  return Number.isInteger(v) ? String(v) : String(Math.round(v * 100) / 100);
}

const FLAG_TEXT = { H: { arrow: "▲", label: "high" }, L: { arrow: "▼", label: "low" } } as const;

export function VitalCard({ title, loinc, unit, points, series, view, note }: Props) {
  const now = useNow();
  const shownUnit = formatUnit(unit);
  const latest = points.at(-1);
  const config: ChartConfig = Object.fromEntries(series.map((s) => [s.key, { label: s.label, color: s.color }]));
  const span = points.length > 1 ? points.at(-1)!.time - points[0]!.time : 0;
  const values = points.flatMap((p) =>
    series.map((s) => p[s.key]).filter((v): v is number => typeof v === "number"),
  );
  const latestFirst = latest?.[series[0]!.key];
  const domain = vitalAxisDomain(
    series.map((s) => s.rangeKey),
    values,
    unit,
    typeof latestFirst === "number" ? latestFirst : undefined,
  );
  // Bands only make sense on the fixed clinical axis, i.e. when the unit is the expected one.
  const bands =
    domain[0] === "auto"
      ? []
      : series.flatMap((s) => {
          const normal = VITAL_RANGES[s.rangeKey].normal;
          return normal ? [{ key: s.key, normal }] : [];
        });
  const latestToday = latest ? clinicDate(new Date(latest.time)) === clinicDate(now) : false;

  return (
    <article className="flex flex-col rounded-xl border border-border bg-card p-5 shadow-card">
      <header className="flex items-start justify-between gap-4">
        <div>
          <h3 className="font-display text-lg text-foreground">{title}</h3>
          <p className="font-mono text-[0.68rem] uppercase tracking-wider text-muted-foreground">LOINC {loinc}</p>
        </div>
        {latest && (
          <div className="text-right">
            <p className="whitespace-nowrap font-display text-2xl leading-tight text-foreground">
              {series.map((s, i) => {
                const value = latest[s.key];
                const flag = vitalFlag(s.rangeKey, typeof value === "number" ? value : null, unit);
                return (
                  <span key={s.key}>
                    {i > 0 && " / "}
                    <span className={cn(flag && "text-primary")}>
                      {formatValue(value)}
                      {flag && (
                        <span className="ml-0.5 text-base">
                          <span aria-hidden="true">{FLAG_TEXT[flag].arrow}</span>
                          <span className="sr-only"> ({FLAG_TEXT[flag].label})</span>
                        </span>
                      )}
                    </span>
                  </span>
                );
              })}
              <span className="ml-1 text-sm text-muted-foreground">{shownUnit}</span>
            </p>
            <p className="text-sm text-muted-foreground">
              Latest ·{" "}
              {latestToday ? (
                <span className="font-medium text-foreground">Today</span>
              ) : (
                formatFhirDate(latest.date)
              )}
            </p>
          </div>
        )}
      </header>

      {points.length === 0 ? (
        <div className="mt-4 flex flex-1 items-center justify-center rounded-lg border border-dashed border-border py-12 text-sm text-muted-foreground">
          No readings recorded
        </div>
      ) : view === "chart" ? (
        <ChartContainer config={config} className="mt-4 aspect-auto h-56 w-full">
          <LineChart data={points} margin={{ top: 8, right: 12, left: -8, bottom: 0 }}>
            <CartesianGrid vertical={false} strokeDasharray="3 3" />
            <XAxis
              dataKey="time"
              type="number"
              scale="time"
              domain={["dataMin", "dataMax"]}
              tickFormatter={(t: number) => axisDate(t, span)}
              tickLine={false}
              axisLine={false}
              minTickGap={24}
              fontSize={11}
            />
            <YAxis
              tickLine={false}
              axisLine={false}
              width={44}
              fontSize={11}
              domain={domain}
              {...(domain[0] === "auto"
                ? {}
                : { ticks: axisTicks(domain[0], domain[1] as number) })}
              tickFormatter={(v: number) => formatValue(v)}
            />
            {bands.map((b) => (
              <ReferenceArea
                key={`band-${b.key}`}
                y1={b.normal[0]}
                y2={b.normal[1]}
                fill="var(--secondary)"
                fillOpacity={0.55}
                stroke="none"
                ifOverflow="hidden"
              />
            ))}
            <ChartTooltip
              content={({ active, payload }) => {
                const point = payload?.[0]?.payload as VitalPoint | undefined;
                if (!active || !point) return null;
                return (
                  <div className="rounded-lg border border-border bg-popover px-3 py-2 text-sm shadow-md">
                    <p className="font-medium text-foreground">
                      {formatFhirDate(point.date)}
                      <span className="ml-1.5 text-muted-foreground">
                        {formatFhirTime(point.date)}
                      </span>
                    </p>
                    {series.map((s) => (
                      <p key={s.key} className="mt-1 flex items-center gap-2 text-muted-foreground">
                        <span className="h-2 w-2 rounded-full" style={{ background: s.color }} />
                        {series.length > 1 && <span>{s.label}</span>}
                        <span className="ml-auto text-foreground">
                          {formatValue(point[s.key])} {shownUnit}
                        </span>
                      </p>
                    ))}
                  </div>
                );
              }}
            />
            {series.length > 1 && <ChartLegend content={<ChartLegendContent />} />}
            {series.map((s) => (
              <Line
                key={s.key}
                dataKey={s.key}
                type="linear"
                stroke={`var(--color-${s.key})`}
                strokeWidth={2}
                dot={{ r: 3, fill: `var(--color-${s.key})` }}
                activeDot={{ r: 5 }}
                connectNulls
                isAnimationActive={false}
              />
            ))}
          </LineChart>
        </ChartContainer>
      ) : (
        <div className="mt-4 max-h-56 overflow-auto rounded-lg border border-border">
          <Table className="text-base">
            <TableHeader className="sticky top-0 bg-muted">
              <TableRow className="hover:bg-transparent">
                <TableHead>Date</TableHead>
                {series.map((s) => (
                  <TableHead key={s.key} className="text-right">
                    {series.length > 1 ? s.label : "Value"}
                  </TableHead>
                ))}
              </TableRow>
            </TableHeader>
            <TableBody>
              {[...points].reverse().map((p, i) => (
                <TableRow key={`${p.time}-${i}`}>
                  <TableCell>
                    {formatFhirDate(p.date)}
                    <span className="ml-2 text-sm text-muted-foreground">
                      {formatFhirTime(p.date)}
                    </span>
                  </TableCell>
                  {series.map((s) => (
                    <TableCell key={s.key} className="text-right">
                      {formatValue(p[s.key])}{" "}
                      <span className="text-sm text-muted-foreground">{shownUnit}</span>
                    </TableCell>
                  ))}
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </div>
      )}
      {note && points.length > 0 && <p className="mt-2 text-sm text-muted-foreground">{note}</p>}
    </article>
  );
}
