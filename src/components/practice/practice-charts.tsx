import { Link } from "@tanstack/react-router";
import {
  Bar,
  BarChart,
  CartesianGrid,
  LabelList,
  Line,
  LineChart,
  ReferenceLine,
  XAxis,
  YAxis,
} from "recharts";

import {
  ChartContainer,
  ChartLegend,
  ChartLegendContent,
  ChartTooltip,
  ChartTooltipContent,
  type ChartConfig,
} from "@/components/ui/chart";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { shortDay } from "@/lib/checkout";
import {
  formatCount,
  hourLabel,
  type DayRow,
  type DiagnosisRow,
  type FollowUpSummary,
  type HeatCell,
} from "@/lib/practice-stats";

const WEEKDAY_SHORT = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];

/** An x-axis tick that marks the weekend days (Saturday here; Sunday is closed). */
function DayTick(props: { x?: number; y?: number; payload?: { value: string }; rows: DayRow[] }) {
  const row = props.rows.find((r) => r.label === props.payload?.value);
  return (
    <text
      x={props.x}
      y={(props.y ?? 0) + 12}
      textAnchor="middle"
      fontSize={11}
      fill={row?.weekend ? "var(--primary)" : "var(--muted-foreground)"}
      fontWeight={row?.weekend ? 600 : 400}
    >
      {props.payload?.value.split(" ").slice(1).join(" ")}
    </text>
  );
}

// ---------------------------------------------------------------------------------------------

const visitsConfig = {
  returning: { label: "Returning", color: "var(--chart-1)" },
  newVisits: { label: "New", color: "var(--chart-2)" },
  total: { label: "Visits", color: "var(--chart-1)" },
} satisfies ChartConfig;

/** Visits per clinic day, new and returning stacked (just the total until "new" is known). */
export function VisitsPerDayChart({ rows, newKnown }: { rows: DayRow[]; newKnown: boolean }) {
  return (
    <>
      <ChartContainer config={visitsConfig} className="aspect-auto h-64 w-full">
        <BarChart data={rows} margin={{ top: 8, right: 4, left: -16, bottom: 0 }}>
          <CartesianGrid vertical={false} strokeDasharray="3 3" />
          <XAxis
            dataKey="label"
            tickLine={false}
            axisLine={false}
            interval="preserveStartEnd"
            minTickGap={16}
            tick={(p: { x?: number; y?: number; payload?: { value: string } }) => (
              <DayTick {...p} rows={rows} />
            )}
          />
          <YAxis tickLine={false} axisLine={false} width={40} fontSize={11} allowDecimals={false} />
          <ChartTooltip content={<ChartTooltipContent />} />
          {/* Recharts reads its children directly: no fragments around the series. */}
          {newKnown
            ? [
                <Bar key="r" dataKey="returning" stackId="v" fill="var(--color-returning)" />,
                <Bar
                  key="n"
                  dataKey="newVisits"
                  stackId="v"
                  fill="var(--color-newVisits)"
                  radius={[3, 3, 0, 0]}
                />,
                <ChartLegend key="l" content={<ChartLegendContent />} />,
              ]
            : [<Bar key="t" dataKey="total" fill="var(--color-total)" radius={[3, 3, 0, 0]} />]}
        </BarChart>
      </ChartContainer>
      <p className="mt-1 text-xs text-muted-foreground">
        Saturdays in <span className="font-semibold text-primary">bold</span>; days the clinic was
        closed are left out.
      </p>
    </>
  );
}

export function VisitsPerDayTable({ rows, newKnown }: { rows: DayRow[]; newKnown: boolean }) {
  return (
    <Table>
      <TableHeader>
        <TableRow>
          <TableHead>Day</TableHead>
          <TableHead className="text-right">Visits</TableHead>
          {newKnown && <TableHead className="text-right">New</TableHead>}
          {newKnown && <TableHead className="text-right">Returning</TableHead>}
        </TableRow>
      </TableHeader>
      <TableBody>
        {rows.map((r) => (
          <TableRow key={r.date}>
            <TableCell>{r.label}</TableCell>
            <TableCell className="text-right">{r.total}</TableCell>
            {newKnown && <TableCell className="text-right">{r.newVisits}</TableCell>}
            {newKnown && <TableCell className="text-right">{r.returning}</TableCell>}
          </TableRow>
        ))}
      </TableBody>
    </Table>
  );
}

// ---------------------------------------------------------------------------------------------

/** Average arrivals per weekday × hour, open hours only, shaded by how busy. */
export function ArrivalHeatmap({
  weekdays,
  hours,
  cells,
}: {
  weekdays: number[];
  hours: number[];
  cells: HeatCell[];
}) {
  const max = Math.max(1, ...cells.map((c) => c.average));
  const cell = (wd: number, h: number) => cells.find((c) => c.weekday === wd && c.hour === h);
  return (
    <div className="overflow-x-auto">
      <div
        className="grid min-w-[18rem] gap-1"
        style={{ gridTemplateColumns: `3.25rem repeat(${hours.length}, minmax(1.6rem, 1fr))` }}
        aria-hidden="true"
      >
        <span />
        {hours.map((h) => (
          <span key={h} className="text-center text-[0.68rem] text-muted-foreground">
            {hourLabel(h).replace(" ", "")}
          </span>
        ))}
        {weekdays.map((wd) => (
          <div key={wd} className="contents">
            <span className="self-center text-sm text-muted-foreground">{WEEKDAY_SHORT[wd]}</span>
            {hours.map((h) => {
              const c = cell(wd, h);
              if (!c) return <span key={h} className="h-8 rounded-sm bg-muted/40" />;
              const t = c.average / max;
              return (
                <span
                  key={h}
                  title={`${WEEKDAY_SHORT[wd]} ${hourLabel(h)}: ${c.average.toFixed(1)} arrivals on average`}
                  className="flex h-8 items-center justify-center rounded-sm text-[0.7rem] font-medium"
                  style={{
                    background: `color-mix(in srgb, var(--primary) ${Math.round(8 + t * 82)}%, var(--card))`,
                    color: t > 0.5 ? "var(--primary-foreground)" : "var(--foreground)",
                  }}
                >
                  {Math.round(c.average)}
                </span>
              );
            })}
          </div>
        ))}
      </div>
      <p className="mt-2 text-xs text-muted-foreground">
        Average arrivals per clinic day in each hour; grey cells are closed hours.
      </p>
    </div>
  );
}

export function ArrivalTable({
  weekdays,
  hours,
  cells,
}: {
  weekdays: number[];
  hours: number[];
  cells: HeatCell[];
}) {
  return (
    <Table>
      <TableHeader>
        <TableRow>
          <TableHead>Day</TableHead>
          {hours.map((h) => (
            <TableHead key={h} className="text-right">
              {hourLabel(h)}
            </TableHead>
          ))}
        </TableRow>
      </TableHeader>
      <TableBody>
        {weekdays.map((wd) => (
          <TableRow key={wd}>
            <TableCell>{WEEKDAY_SHORT[wd]}</TableCell>
            {hours.map((h) => {
              const c = cells.find((x) => x.weekday === wd && x.hour === h);
              return (
                <TableCell key={h} className="text-right">
                  {c ? c.average.toFixed(1) : "closed"}
                </TableCell>
              );
            })}
          </TableRow>
        ))}
      </TableBody>
    </Table>
  );
}

// ---------------------------------------------------------------------------------------------

const waitConfig = {
  medianWait: { label: "Median wait", color: "var(--chart-1)" },
  p90Wait: { label: "9 in 10 seen within", color: "var(--chart-2)" },
} satisfies ChartConfig;

/** Daily median and 90th-percentile wait, with the 30-minute line. */
export function WaitChart({ rows }: { rows: DayRow[] }) {
  return (
    <ChartContainer config={waitConfig} className="aspect-auto h-64 w-full">
      <LineChart data={rows} margin={{ top: 8, right: 8, left: 0, bottom: 0 }}>
        <CartesianGrid vertical={false} strokeDasharray="3 3" />
        <XAxis
          dataKey="label"
          tickLine={false}
          axisLine={false}
          interval="preserveStartEnd"
          minTickGap={16}
          tick={(p: { x?: number; y?: number; payload?: { value: string } }) => (
            <DayTick {...p} rows={rows} />
          )}
        />
        <YAxis
          tickLine={false}
          axisLine={false}
          width={48}
          fontSize={11}
          unit=" min"
          domain={[0, (max: number) => Math.max(45, Math.ceil(max / 15) * 15)]}
        />
        <ReferenceLine
          y={30}
          stroke="var(--destructive)"
          strokeDasharray="4 4"
          label={{
            value: "30 min",
            position: "insideTopRight",
            fontSize: 11,
            fill: "var(--destructive)",
          }}
        />
        <ChartTooltip content={<ChartTooltipContent />} />
        <ChartLegend content={<ChartLegendContent />} />
        <Line dataKey="medianWait" stroke="var(--color-medianWait)" strokeWidth={2} dot={false} />
        <Line
          dataKey="p90Wait"
          stroke="var(--color-p90Wait)"
          strokeWidth={2}
          strokeDasharray="5 3"
          dot={false}
        />
      </LineChart>
    </ChartContainer>
  );
}

export function WaitTable({ rows }: { rows: DayRow[] }) {
  return (
    <Table>
      <TableHeader>
        <TableRow>
          <TableHead>Day</TableHead>
          <TableHead className="text-right">Median wait</TableHead>
          <TableHead className="text-right">9 in 10 seen within</TableHead>
        </TableRow>
      </TableHeader>
      <TableBody>
        {rows.map((r) => (
          <TableRow key={r.date}>
            <TableCell>{r.label}</TableCell>
            <TableCell className="text-right">{r.medianWait ?? "—"} min</TableCell>
            <TableCell className="text-right">{r.p90Wait ?? "—"} min</TableCell>
          </TableRow>
        ))}
      </TableBody>
    </Table>
  );
}

// ---------------------------------------------------------------------------------------------

const dxConfig = { count: { label: "Diagnoses", color: "var(--chart-1)" } } satisfies ChartConfig;

/** The top diagnoses as horizontal bars, with each one's change on the previous period. */
export function DiagnosesChart({ rows }: { rows: DiagnosisRow[] }) {
  const data = rows.map((r) => ({
    ...r,
    short: r.label.length > 26 ? `${r.label.slice(0, 25)}…` : r.label,
    end: `${r.count}${r.change.direction && r.change.direction !== "same" ? `  ${r.change.text}` : ""}`,
  }));
  return (
    <ChartContainer
      config={dxConfig}
      className="aspect-auto w-full"
      style={{ height: 36 * rows.length + 16 }}
    >
      <BarChart data={data} layout="vertical" margin={{ top: 0, right: 100, left: 0, bottom: 0 }}>
        <XAxis type="number" hide />
        <YAxis
          type="category"
          dataKey="short"
          tickLine={false}
          axisLine={false}
          width={150}
          fontSize={12}
        />
        <ChartTooltip content={<ChartTooltipContent hideIndicator />} />
        <Bar dataKey="count" fill="var(--color-count)" radius={[0, 3, 3, 0]} barSize={20}>
          <LabelList dataKey="end" position="right" fontSize={12} fill="var(--foreground)" />
        </Bar>
      </BarChart>
    </ChartContainer>
  );
}

export function DiagnosesTable({ rows, days }: { rows: DiagnosisRow[]; days: number }) {
  return (
    <Table>
      <TableHeader>
        <TableRow>
          <TableHead>Diagnosis</TableHead>
          <TableHead className="text-right">This period</TableHead>
          <TableHead className="text-right">Previous {days} days</TableHead>
          <TableHead className="text-right">Change</TableHead>
        </TableRow>
      </TableHeader>
      <TableBody>
        {rows.map((r) => (
          <TableRow key={r.key}>
            <TableCell>{r.label}</TableCell>
            <TableCell className="text-right">{r.count}</TableCell>
            <TableCell className="text-right">{r.previous}</TableCell>
            <TableCell className="text-right">{r.change.text}</TableCell>
          </TableRow>
        ))}
      </TableBody>
    </Table>
  );
}

// ---------------------------------------------------------------------------------------------

const followUpConfig = {
  kept: { label: "Kept", color: "var(--chart-4)" },
  missed: { label: "Missed", color: "var(--destructive)" },
  overdue: { label: "Overdue", color: "var(--signal)" },
  declined: { label: "Declined", color: "var(--chart-3)" },
} satisfies ChartConfig;

/**
 * Kept · missed · overdue · declined as one bar, still due beside it, and the overdue patients to
 * call.
 */
export function FollowUpsChart({ summary }: { summary: FollowUpSummary }) {
  const data = [
    {
      name: "Follow-ups",
      kept: summary.kept,
      missed: summary.missed,
      overdue: summary.overdue,
      declined: summary.declined,
    },
  ];
  return (
    <ChartContainer config={followUpConfig} className="aspect-auto h-24 w-full">
      <BarChart data={data} layout="vertical" margin={{ top: 0, right: 8, left: 0, bottom: 0 }}>
        <XAxis type="number" hide />
        <YAxis type="category" dataKey="name" hide />
        <ChartTooltip content={<ChartTooltipContent />} />
        <ChartLegend content={<ChartLegendContent />} />
        <Bar
          dataKey="kept"
          stackId="f"
          fill="var(--color-kept)"
          radius={[3, 0, 0, 3]}
          barSize={28}
        />
        <Bar dataKey="missed" stackId="f" fill="var(--color-missed)" barSize={28} />
        <Bar dataKey="overdue" stackId="f" fill="var(--color-overdue)" barSize={28} />
        <Bar
          dataKey="declined"
          stackId="f"
          fill="var(--color-declined)"
          radius={[0, 3, 3, 0]}
          barSize={28}
        />
      </BarChart>
    </ChartContainer>
  );
}

export function FollowUpsTable({ summary }: { summary: FollowUpSummary }) {
  return (
    <Table>
      <TableHeader>
        <TableRow>
          <TableHead>Follow-ups</TableHead>
          <TableHead className="text-right">Count</TableHead>
        </TableRow>
      </TableHeader>
      <TableBody>
        <TableRow>
          <TableCell>Kept</TableCell>
          <TableCell className="text-right">{summary.kept}</TableCell>
        </TableRow>
        <TableRow>
          <TableCell>Missed (booked, didn't come)</TableCell>
          <TableCell className="text-right">{summary.missed}</TableCell>
        </TableRow>
        <TableRow>
          <TableCell>Overdue (never booked)</TableCell>
          <TableCell className="text-right">{summary.overdue}</TableCell>
        </TableRow>
        <TableRow>
          <TableCell>Declined (told the desk no)</TableCell>
          <TableCell className="text-right">{summary.declined}</TableCell>
        </TableRow>
        <TableRow>
          <TableCell>Still due</TableCell>
          <TableCell className="text-right">{summary.due}</TableCell>
        </TableRow>
      </TableBody>
    </Table>
  );
}

/** The overdue follow-ups, each linking to the patient so the desk can call them. */
export function OverdueList({ summary }: { summary: FollowUpSummary }) {
  return (
    <div className="mt-4">
      <p className="text-sm text-muted-foreground">
        Still due: <span className="font-medium text-foreground">{formatCount(summary.due)}</span>{" "}
        (window not over yet).
      </p>
      {summary.overdueList.length > 0 && (
        <>
          <h3 className="mt-4 text-base font-medium text-foreground">
            Overdue — never booked ({summary.overdueList.length})
          </h3>
          <ul className="mt-2 max-h-72 divide-y divide-border overflow-auto rounded-lg border border-border">
            {summary.overdueList.map((r) => (
              <li key={r.id} className="flex flex-wrap items-baseline gap-x-3 px-3 py-2 text-sm">
                {r.patientId ? (
                  <Link
                    to="/patient/$id"
                    params={{ id: r.patientId }}
                    className="font-medium text-primary underline-offset-2 hover:underline"
                  >
                    {r.patientName}
                  </Link>
                ) : (
                  <span className="font-medium">{r.patientName}</span>
                )}
                <span className="text-muted-foreground">
                  {r.reason} · was due by {shortDay(r.due)}
                </span>
              </li>
            ))}
          </ul>
        </>
      )}
    </div>
  );
}
