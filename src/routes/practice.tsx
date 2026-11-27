import { useEffect, useMemo } from "react";
import { createFileRoute, Link, useNavigate } from "@tanstack/react-router";
import { Loader2 } from "lucide-react";

import { AppShell } from "@/components/app-shell";
import { HELP_TITLE_ROW, HelpLink } from "@/components/help/help-link";
import { ChartCard } from "@/components/practice/chart-card";
import {
  ArrivalHeatmap,
  ArrivalTable,
  DiagnosesChart,
  DiagnosesTable,
  FollowUpsChart,
  FollowUpsTable,
  OverdueList,
  VisitsPerDayChart,
  VisitsPerDayTable,
  WaitChart,
  WaitTable,
} from "@/components/practice/practice-charts";
import { MoneySection } from "@/components/practice/practice-money";
import { PracticeTiles } from "@/components/practice/practice-tiles";
import { Skeleton } from "@/components/ui/skeleton";
import { useNow } from "@/hooks/use-now";
import { useRole } from "@/hooks/use-role";
import { shortDay } from "@/lib/checkout";
import { addDays, clinicDate } from "@/lib/clinic-time";
import { usePracticeData } from "@/lib/practice-queries";
import {
  RANGES,
  busiestDayTakeaway,
  busiestHourTakeaway,
  diagnosisTakeaway,
  formatCount,
  openHoursFrom,
  waitTakeaway,
} from "@/lib/practice-stats";
import { useClinicName, useClinicProfile, useClinicSettings } from "@/lib/visit-queries";
import { cn } from "@/lib/utils";
import {
  practiceSearch,
  rangeKeyOf,
  rangeSearch,
  type PracticeSearch,
} from "@/lib/practice-search";

export const Route = createFileRoute("/practice")({
  // `range` is a number in the URL (?range=7): the router reads 7 as a number and writes a
  // number back as it is, so the address stays plain — a string "7" would be written as
  // ?range=%227%22 and every plain link answered with a redirect (spec 12 C-2).
  validateSearch: (search: Record<string, unknown>): PracticeSearch =>
    practiceSearch(search["range"]),
  head: () => ({
    meta: [
      { title: "Practice · Phoenix" },
      {
        name: "description",
        content: "How the practice is doing: visits, waits, diagnoses, follow-ups.",
      },
      { property: "og:title", content: "Practice · Phoenix" },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary_large_image" },
    ],
  }),
  component: PracticePage,
});

/**
 * The doctor's practice dashboard (spec 09). The front desk is sent to the queue, and nothing is
 * requested until the role is known (the desk never sends the doctor's searches).
 */
function PracticePage() {
  const role = useRole();
  const navigate = useNavigate();
  useEffect(() => {
    if (role === "front-desk") void navigate({ to: "/", replace: true });
  }, [role, navigate]);
  return (
    <AppShell title="Practice">
      <main className="mx-auto max-w-6xl px-4 py-8 sm:px-6 sm:py-10">
        {role === "doctor" ? (
          <Dashboard />
        ) : (
          <div aria-busy="true" className="space-y-4">
            <Skeleton className="h-12 w-56" />
            <Skeleton className="h-36 w-full" />
          </div>
        )}
      </main>
    </AppShell>
  );
}

function Dashboard() {
  const now = useNow();
  const today = clinicDate(now);
  const search = Route.useSearch();
  const rangeParam = rangeKeyOf(search.range);
  const navigate = useNavigate({ from: Route.fullPath });
  const { name } = useClinicName();
  const { hours } = useClinicProfile();
  const { settings, isPending: settingsPending } = useClinicSettings();
  const mode = settingsPending ? "off" : settings.paymentMode;
  const openHours = useMemo(() => openHoursFrom(hours), [hours]);
  const data = usePracticeData(rangeParam, today, mode, openHours);
  const { range, queries, summary, days, top, followUps, money, heat } = data;

  const last = addDays(range.current.end, -1);
  const prevLast = addDays(range.previous.end, -1);
  const visitCount = queries.visits.data?.length ?? 0;
  const basis = `Based on ${formatCount(visitCount)} visits.`;
  const stateOf = (q: { isPending: boolean; error: Error | null }, empty: boolean) =>
    q.error ? "error" : q.isPending ? "loading" : empty ? "empty" : "ready";
  const visitsState = stateOf(queries.visits, (days?.length ?? 0) === 0);

  return (
    <>
      <header className="flex flex-col gap-5 lg:flex-row lg:items-end lg:justify-between">
        <div>
          <div className={HELP_TITLE_ROW}>
            <h1 className="font-display text-4xl tracking-tight text-foreground sm:text-5xl">
              Practice
            </h1>
            <HelpLink anchor="practice" topic="the practice dashboard" />
          </div>
          <p className="mt-2 text-base text-muted-foreground">
            {name ? `${name} · ` : ""}
            {shortDay(range.current.start)} – {shortDay(last)}, compared with{" "}
            {shortDay(range.previous.start)} – {shortDay(prevLast)}. Clinic days only; today is on
            the queue.
          </p>
        </div>
        <div
          role="group"
          aria-label="Period"
          className="flex shrink-0 flex-wrap gap-1 self-start rounded-3xl border border-border bg-card p-1 lg:flex-nowrap lg:self-auto"
        >
          {RANGES.map((r) => (
            <button
              key={r.key}
              type="button"
              aria-pressed={rangeParam === r.key}
              onClick={() => void navigate({ search: rangeSearch(r.key), replace: true })}
              className={cn(
                "min-h-11 rounded-full px-4 text-base font-medium focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
                rangeParam === r.key
                  ? "bg-primary text-primary-foreground"
                  : "text-foreground hover:bg-muted",
              )}
            >
              {r.label}
            </button>
          ))}
        </div>
      </header>

      {queries.visits.isPending && (
        <p role="status" className="mt-4 flex items-center gap-2 text-base text-muted-foreground">
          <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
          Loading visits…{data.loaded > 0 ? ` ${formatCount(data.loaded)}` : ""}
        </p>
      )}

      <div className="mt-6">
        {queries.visits.error || queries.previousVisits.error || queries.seenBefore.error ? (
          <ChartCard
            title="Headline numbers"
            state="error"
            error={queries.visits.error ?? queries.previousVisits.error ?? queries.seenBefore.error}
            onRetry={() => {
              void queries.visits.refetch();
              void queries.previousVisits.refetch();
              void queries.seenBefore.refetch();
            }}
          />
        ) : (
          <PracticeTiles
            current={summary.current}
            previous={summary.previous}
            days={range.days}
            ready={data.tilesReady}
          />
        )}
      </div>

      <div className="mt-6 grid grid-cols-1 gap-6 xl:grid-cols-2">
        <ChartCard
          title="Visits per day"
          state={visitsState}
          error={queries.visits.error}
          onRetry={() => void queries.visits.refetch()}
          takeaway={days ? busiestDayTakeaway(days) : null}
          basis={basis}
          chart={days && <VisitsPerDayChart rows={days} newKnown={data.newKnown} />}
          table={days && <VisitsPerDayTable rows={days} newKnown={data.newKnown} />}
        />
        <ChartCard
          title="When the clinic is busiest"
          state={visitsState}
          error={queries.visits.error}
          onRetry={() => void queries.visits.refetch()}
          takeaway={heat ? busiestHourTakeaway(heat.cells) : null}
          basis={basis}
          chart={heat && <ArrivalHeatmap {...heat} />}
          table={heat && <ArrivalTable {...heat} />}
        />
        <ChartCard
          title="Waiting time"
          state={visitsState}
          error={queries.visits.error}
          onRetry={() => void queries.visits.refetch()}
          takeaway={days ? waitTakeaway(days) : null}
          basis={`From arrival to being called in. Based on ${formatCount(summary.current?.waitBase ?? visitCount)} visits.`}
          chart={days && <WaitChart rows={days} />}
          table={days && <WaitTable rows={days} />}
        />
        <ChartCard
          title="What you treated most"
          state={stateOf(queries.diagnoses, (top?.rows.length ?? 0) === 0)}
          error={queries.diagnoses.error}
          onRetry={() => void queries.diagnoses.refetch()}
          empty="No diagnoses recorded in this period."
          takeaway={top ? diagnosisTakeaway(top.rows, range.days) : null}
          basis={top ? `Top 10 of ${formatCount(top.total)} diagnoses made at visits.` : null}
          chart={top && <DiagnosesChart rows={top.rows} />}
          table={top && <DiagnosesTable rows={top.rows} days={range.days} />}
        />
        <ChartCard
          title="Follow-ups"
          className="xl:col-span-2"
          state={stateOf(
            queries.followUps,
            !followUps ||
              followUps.kept +
                followUps.missed +
                followUps.overdue +
                followUps.declined +
                followUps.due ===
                0,
          )}
          error={queries.followUps.error}
          onRetry={() => void queries.followUps.refetch()}
          empty="No follow-ups were due in this period."
          takeaway={
            followUps
              ? followUps.overdue
                ? `${followUps.overdue} follow-up${followUps.overdue === 1 ? " is" : "s are"} overdue and never booked — the desk can call them.`
                : "Every follow-up due in this period was booked."
              : null
          }
          basis={
            followUps
              ? `Follow-ups whose window ended in this period: ${formatCount(followUps.kept + followUps.missed + followUps.overdue + followUps.declined)}.`
              : null
          }
          chart={followUps && <FollowUpsChart summary={followUps} />}
          table={followUps && <FollowUpsTable summary={followUps} />}
        >
          {followUps && <OverdueList summary={followUps} />}
        </ChartCard>

        {!settingsPending && mode !== "off" && (
          <MoneySection
            money={money}
            state={stateOf(queries.invoices, (money?.paidVisits ?? 0) === 0)}
            error={queries.invoices.error}
            onRetry={() => void queries.invoices.refetch()}
          />
        )}
      </div>

      {!settingsPending && mode === "off" && (
        <footer className="mt-8 text-sm text-muted-foreground">
          Payment recording is off (
          <Link to="/settings" className="underline underline-offset-2">
            Settings
          </Link>
          ).
        </footer>
      )}
    </>
  );
}
