import { Bar, BarChart, CartesianGrid, XAxis, YAxis } from "recharts";

import { ChartCard } from "@/components/practice/chart-card";
import {
  ChartContainer,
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
import { shortDay, formatRupees } from "@/lib/checkout";
import { formatCount, formatShare, type MoneySummary } from "@/lib/practice-stats";

const collectedConfig = {
  collected: { label: "Collected (₹)", color: "var(--chart-4)" },
} satisfies ChartConfig;
const unpaidConfig = {
  unpaid: { label: "Not marked paid", color: "var(--signal)" },
} satisfies ChartConfig;

function Figure({ label, value, note }: { label: string; value: string; note?: string }) {
  return (
    <div className="min-w-0 rounded-lg border border-border bg-background/60 px-4 py-3">
      <dt className="text-sm text-muted-foreground">{label}</dt>
      <dd className="mt-0.5 font-display text-2xl leading-tight text-foreground">{value}</dd>
      {note && <dd className="text-xs text-muted-foreground">{note}</dd>}
    </div>
  );
}

/**
 * Money, exactly as far as the clinic records it (D-023): paid-flag shows only visits marked paid;
 * amounts shows collections. The page renders nothing of this when recording is off.
 */
export function MoneySection({
  money,
  state,
  error,
  onRetry,
}: {
  money: MoneySummary | null;
  state: "loading" | "error" | "empty" | "ready";
  error?: Error | null | undefined;
  onRetry?: (() => void) | undefined;
}) {
  const amounts = money?.mode === "amounts";
  const changed = money?.amountsFrom
    ? `Amounts recorded from ${shortDay(money.amountsFrom)}.`
    : null;
  const days = money?.days ?? [];
  return (
    <ChartCard
      title={amounts ? "Collections" : "Payments"}
      state={state}
      error={error}
      onRetry={onRetry}
      empty="No payments recorded in this period."
      className="xl:col-span-2"
      takeaway={
        money
          ? amounts
            ? `${formatRupees(money.total)} collected, ${formatRupees(Math.round(money.averagePerVisit ?? 0))} per visit on average.`
            : `${formatShare(money.paidShare)} of visits were marked paid.`
          : null
      }
      basis={changed ?? "Only what the clinic records at checkout (Settings → payments)."}
      chart={
        amounts ? (
          <ChartContainer config={collectedConfig} className="aspect-auto h-56 w-full">
            <BarChart data={days} margin={{ top: 8, right: 4, left: 4, bottom: 0 }}>
              <CartesianGrid vertical={false} strokeDasharray="3 3" />
              <XAxis
                dataKey="label"
                tickLine={false}
                axisLine={false}
                fontSize={11}
                minTickGap={16}
                tickFormatter={(v: string) => v.split(" ").slice(1).join(" ")}
              />
              <YAxis
                tickLine={false}
                axisLine={false}
                width={56}
                fontSize={11}
                tickFormatter={(v: number) => formatRupees(v)}
              />
              <ChartTooltip content={<ChartTooltipContent />} />
              <Bar dataKey="collected" fill="var(--color-collected)" radius={[3, 3, 0, 0]} />
            </BarChart>
          </ChartContainer>
        ) : (
          <ChartContainer config={unpaidConfig} className="aspect-auto h-56 w-full">
            <BarChart data={days} margin={{ top: 8, right: 4, left: -16, bottom: 0 }}>
              <CartesianGrid vertical={false} strokeDasharray="3 3" />
              <XAxis
                dataKey="label"
                tickLine={false}
                axisLine={false}
                fontSize={11}
                minTickGap={16}
                tickFormatter={(v: string) => v.split(" ").slice(1).join(" ")}
              />
              <YAxis
                tickLine={false}
                axisLine={false}
                width={40}
                fontSize={11}
                allowDecimals={false}
              />
              <ChartTooltip content={<ChartTooltipContent />} />
              <Bar dataKey="unpaid" fill="var(--color-unpaid)" radius={[3, 3, 0, 0]} />
            </BarChart>
          </ChartContainer>
        )
      }
      table={
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>Day</TableHead>
              {amounts ? (
                <TableHead className="text-right">Collected</TableHead>
              ) : (
                <>
                  <TableHead className="text-right">Marked paid</TableHead>
                  <TableHead className="text-right">Not marked paid</TableHead>
                </>
              )}
            </TableRow>
          </TableHeader>
          <TableBody>
            {days.map((d) => (
              <TableRow key={d.date}>
                <TableCell>{d.label}</TableCell>
                {amounts ? (
                  <TableCell className="text-right">{formatRupees(d.collected)}</TableCell>
                ) : (
                  <>
                    <TableCell className="text-right">{d.paid}</TableCell>
                    <TableCell className="text-right">{d.unpaid}</TableCell>
                  </>
                )}
              </TableRow>
            ))}
          </TableBody>
        </Table>
      }
    >
      {money && (
        <dl className="mt-4 grid grid-cols-2 gap-3 md:grid-cols-4">
          {amounts ? (
            <>
              <Figure label="Total" value={formatRupees(money.total)} />
              <Figure
                label="Average per visit"
                value={formatRupees(Math.round(money.averagePerVisit ?? 0))}
              />
              <Figure
                label="Cash · UPI"
                value={`${formatShare(money.total ? money.cash / money.total : null)} · ${formatShare(money.total ? money.upi / money.total : null)}`}
                note={`${formatRupees(money.cash)} · ${formatRupees(money.upi)}`}
              />
              <Figure label="Waived (₹0)" value={formatCount(money.waived)} note="visits" />
            </>
          ) : (
            <>
              <Figure label="Visits marked paid" value={formatCount(money.paidVisits)} />
              <Figure label="Share of visits" value={formatShare(money.paidShare)} />
            </>
          )}
        </dl>
      )}
    </ChartCard>
  );
}
