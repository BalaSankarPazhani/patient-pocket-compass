import { CartesianGrid, Line, LineChart, XAxis, YAxis } from "recharts";

import { ChartContainer, ChartLegend, ChartLegendContent, ChartTooltip, type ChartConfig } from "@/components/ui/chart";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { formatFhirDate, formatFhirTime, formatUnit } from "@/lib/clinical";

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
}

interface Props {
  title: string;
  loinc: string;
  unit: string;
  points: VitalPoint[];
  series: VitalSeriesDef[];
  view: VitalsView;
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

export function VitalCard({ title, loinc, unit, points, series, view }: Props) {
  const shownUnit = formatUnit(unit);
  const latest = points.at(-1);
  const config: ChartConfig = Object.fromEntries(series.map((s) => [s.key, { label: s.label, color: s.color }]));
  const span = points.length > 1 ? points.at(-1)!.time - points[0]!.time : 0;
  const latestText = latest
    ? series.map((s) => formatValue(latest[s.key])).join(" / ")
    : null;

  return (
    <article className="flex flex-col rounded-xl border border-border bg-card p-5 shadow-card">
      <header className="flex items-start justify-between gap-4">
        <div>
          <h3 className="font-display text-lg text-foreground">{title}</h3>
          <p className="font-mono text-[0.68rem] uppercase tracking-wider text-muted-foreground">LOINC {loinc}</p>
        </div>
        {latestText && latest && (
          <div className="text-right">
            <p className="font-mono text-xl font-medium text-foreground">
              {latestText}
              <span className="ml-1 text-sm text-muted-foreground">{shownUnit}</span>
            </p>
            <p className="text-sm text-muted-foreground">Latest · {formatFhirDate(latest.date)}</p>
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
              domain={["auto", "auto"]}
              tickFormatter={(v: number) => formatValue(v)}
            />
            <ChartTooltip
              content={({ active, payload }) => {
                const point = payload?.[0]?.payload as VitalPoint | undefined;
                if (!active || !point) return null;
                return (
                  <div className="rounded-lg border border-border bg-popover px-3 py-2 text-sm shadow-md">
                    <p className="font-medium text-foreground">
                      {formatFhirDate(point.date)}
                      <span className="ml-1.5 font-mono text-muted-foreground">{formatFhirTime(point.date)}</span>
                    </p>
                    {series.map((s) => (
                      <p key={s.key} className="mt-1 flex items-center gap-2 text-muted-foreground">
                        <span className="h-2 w-2 rounded-full" style={{ background: s.color }} />
                        {series.length > 1 && <span>{s.label}</span>}
                        <span className="ml-auto font-mono text-foreground">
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
                    <span className="ml-2 font-mono text-sm text-muted-foreground">
                      {formatFhirTime(p.date)}
                    </span>
                  </TableCell>
                  {series.map((s) => (
                    <TableCell key={s.key} className="text-right font-mono">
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
    </article>
  );
}
