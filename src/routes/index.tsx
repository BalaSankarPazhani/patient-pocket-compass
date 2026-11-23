import { useMemo, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Link, createFileRoute } from "@tanstack/react-router";
import { ChevronDown, DoorOpen, Loader2, Plus, Sun } from "lucide-react";

import { AppShell } from "@/components/app-shell";
import { HELP_TITLE_ROW, HelpLink } from "@/components/help/help-link";
import { SectionError } from "@/components/patient-details/section-state";
import { PatientAvatar } from "@/components/patients/patient-avatar";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { BookAppointmentDialog } from "@/components/visits/book-appointment-dialog";
import { ClinicDayLine } from "@/components/visits/clinic-day-line";
import { QueueLanes } from "@/components/visits/queue-lanes";
import { QueueTiles } from "@/components/visits/queue-tiles";
import { VisitList } from "@/components/visits/visit-list";
import { useNow } from "@/hooks/use-now";
import { useOpenVisit } from "@/hooks/use-open-visit";
import { useQueueView, type QueueView } from "@/hooks/use-queue-view";
import { useRole } from "@/hooks/use-role";
import { clinicDate, formatDuration } from "@/lib/clinic-time";
import { patientDisplayName, tokenWithInitials } from "@/lib/patient";
import { formatRupees } from "@/lib/checkout";
import {
  collectedTodayQuery,
  dayVisitsQuery,
  useClinicSettings,
  useVisitActions,
} from "@/lib/visit-queries";
import {
  nextToCall,
  queueStats,
  sortQueue,
  toVisits,
  waitingMinutes,
  type QueueStats,
} from "@/lib/visits";
import { cn } from "@/lib/utils";

export const Route = createFileRoute("/")({
  head: () => ({
    meta: [
      { title: "Queue · Phoenix" },
      {
        name: "description",
        content: "Today's patients at Swasthya Clinic, from arrival to done.",
      },
      { property: "og:title", content: "Queue · Phoenix" },
      {
        property: "og:description",
        content: "Today's patients at Swasthya Clinic, from arrival to done.",
      },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary_large_image" },
    ],
  }),
  component: QueuePage,
});

function QueuePage() {
  // Waiting minutes tick every 30 s on the client; data refetches every 15 s while visible.
  const now = useNow();
  const today = clinicDate(now);
  const role = useRole();
  const [booking, setBooking] = useState(false);
  const [showClosed, setShowClosed] = useState(false);
  const queryClient = useQueryClient();
  const actions = useVisitActions();
  const openVisit = useOpenVisit();
  const [view, setView] = useQueueView();
  // The doctor keeps the list; the front desk sees lanes unless they chose the list.
  const lanesView = role === "front-desk" && view === "lanes";

  const query = useQuery(dayVisitsQuery(today, queryClient, true));
  // "Collected today": only when the clinic records amounts, only for the front desk.
  const { settings } = useClinicSettings(role === "front-desk");
  const showCollected = role === "front-desk" && settings.paymentMode === "amounts";
  const collected = useQuery({ ...collectedTodayQuery(today), enabled: showCollected });
  const visits = useMemo(
    () => (query.data ? sortQueue(toVisits(query.data), now) : []),
    [query.data, now],
  );
  const stats = query.data ? queueStats(visits, now) : null;
  const next = role === "doctor" ? nextToCall(visits, now) : null;

  const open = visits.filter((v) => v.stage !== "no-show" && v.stage !== "cancelled");
  // Follow-ups the doctor asked for today that the desk hasn't booked yet.
  const followUpsToBook = visits.filter((v) => v.followUp?.status === "proposed").length;
  const closed = visits.filter((v) => v.stage === "no-show" || v.stage === "cancelled");
  const extras = (
    <>
      {role === "front-desk" && followUpsToBook > 0 && (
        <Link to="/appointments" className="underline-offset-4 hover:underline">
          Follow-ups to book: <span className="font-medium text-foreground">{followUpsToBook}</span>
        </Link>
      )}
      {showCollected && collected.data !== undefined && (
        <span>
          Collected today{" "}
          <span className="font-medium text-foreground">{formatRupees(collected.data)}</span>
        </span>
      )}
    </>
  );

  return (
    <AppShell title="Queue">
      <main
        className={cn(
          "mx-auto space-y-8 px-4 py-8 sm:px-6 sm:py-10",
          lanesView ? "max-w-screen-2xl" : "max-w-6xl",
        )}
      >
        <header className="flex flex-col gap-5 sm:flex-row sm:items-end sm:justify-between">
          <div>
            <div className={HELP_TITLE_ROW}>
              <h1 className="font-display text-4xl tracking-tight text-foreground sm:text-5xl">
                Queue
              </h1>
              <HelpLink
                anchor={role === "doctor" ? "your-queue" : "the-queue-as-lanes"}
                topic="the queue"
              />
            </div>
            <ClinicDayLine date={today} now={now} />
          </div>
          {role === "front-desk" && (
            <div className="flex flex-wrap items-center gap-3">
              <ViewToggle view={view} onChange={setView} />
              <Button size="lg" className="h-12 px-5 text-base" onClick={() => setBooking(true)}>
                <Plus /> Book appointment
              </Button>
            </div>
          )}
          {role === "doctor" && next && (
            <Button
              size="lg"
              className="h-auto min-h-14 gap-3 px-5 py-2 text-left text-base"
              disabled={actions.pendingIds.has(next.id)}
              onClick={() => {
                actions.run("call-in", next);
                openVisit(next);
              }}
            >
              <DoorOpen className="!size-6" />
              <span>
                <span className="block text-lg font-semibold leading-tight">Call next</span>
                <span className="block text-sm font-normal opacity-90">
                  {next.stage === "sent-out" ? "Recall · " : ""}Token{" "}
                  {tokenWithInitials(next.token, next.patient)} ·{" "}
                  {next.patient ? patientDisplayName(next.patient) : "patient"}
                  {(() => {
                    const w = waitingMinutes(next, now);
                    return w !== null ? ` · waited ${formatDuration(w)}` : "";
                  })()}
                </span>
              </span>
              <PatientAvatar patient={next.patient} className="ml-1 hidden sm:flex" />
            </Button>
          )}
        </header>

        {lanesView ? (
          <QueueSummary stats={stats} extra={extras} />
        ) : (
          <QueueTiles stats={stats} extra={extras} />
        )}

        <section className="overflow-hidden rounded-xl border border-border bg-card shadow-card">
          <div className="flex items-center justify-between gap-3 border-b border-border px-4 py-3 sm:px-6">
            <h2 className="font-display text-2xl text-foreground">Today's visits</h2>
            <span className="flex items-center gap-2 text-sm text-muted-foreground">
              {query.isFetching && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
              {query.data ? `${visits.length} visit${visits.length === 1 ? "" : "s"}` : null}
            </span>
          </div>

          {query.error && !query.data ? (
            <div className="p-6">
              <SectionError
                title="Couldn't load the queue"
                error={query.error}
                onRetry={() => void query.refetch()}
              />
            </div>
          ) : !query.data || !role ? (
            <div className="space-y-3 p-6" aria-busy="true">
              {Array.from({ length: 4 }).map((_, i) => (
                <Skeleton key={i} className="h-14 w-full" />
              ))}
            </div>
          ) : visits.length === 0 ? (
            <div className="px-6 py-16 text-center">
              <Sun className="mx-auto mb-3 h-9 w-9 text-signal" />
              <p className="font-display text-2xl text-foreground">No patients yet today</p>
              <p className="mt-1 text-base text-muted-foreground">
                {role === "front-desk"
                  ? "Book the first walk-in or appointment and it appears here."
                  : "Patients appear here as soon as the front desk checks them in."}
              </p>
              {role === "front-desk" && (
                <Button className="mt-5 h-11 px-5 text-base" onClick={() => setBooking(true)}>
                  <Plus /> Book appointment
                </Button>
              )}
            </div>
          ) : (
            <>
              {lanesView ? (
                <div className="p-2 sm:p-3">
                  <QueueLanes visits={open} role={role} now={now} actions={actions} />
                </div>
              ) : (
                <VisitList visits={open} variant="queue" role={role} now={now} actions={actions} />
              )}
              {closed.length > 0 && (
                <div className="border-t border-border">
                  <button
                    type="button"
                    aria-expanded={showClosed}
                    onClick={() => setShowClosed((s) => !s)}
                    className="flex min-h-12 w-full items-center gap-2 px-4 text-left text-base text-muted-foreground hover:bg-muted/60 sm:px-6"
                  >
                    <ChevronDown
                      className={`h-4 w-4 transition-transform ${showClosed ? "rotate-180" : ""}`}
                    />
                    No-show / cancelled ({closed.length})
                  </button>
                  {showClosed && (
                    <VisitList
                      visits={closed}
                      variant="queue"
                      role={role}
                      now={now}
                      actions={actions}
                      className="border-t border-border"
                    />
                  )}
                </div>
              )}
            </>
          )}
        </section>
      </main>

      <BookAppointmentDialog open={booking} onOpenChange={setBooking} date={today} />
    </AppShell>
  );
}

/** "Lanes · List" for the front desk (spec 07 A1), remembered per device. */
function ViewToggle({ view, onChange }: { view: QueueView; onChange: (v: QueueView) => void }) {
  return (
    <div role="group" aria-label="Queue view" className="inline-flex rounded-full bg-muted p-1">
      {(
        [
          ["lanes", "Lanes"],
          ["list", "List"],
        ] as const
      ).map(([value, label]) => (
        <button
          key={value}
          type="button"
          aria-pressed={view === value}
          onClick={() => onChange(value)}
          className={cn(
            "min-h-10 rounded-full px-4 text-base font-medium transition-colors",
            "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
            view === value
              ? "bg-card text-foreground shadow-card"
              : "text-muted-foreground hover:text-foreground",
          )}
        >
          {label}
        </button>
      ))}
    </div>
  );
}

/**
 * The lanes' one slim summary line (spec 07 A3): the tiles' numbers, now that the lane headers
 * carry the per-stage counts. The only live region: cards are not announced one by one.
 */
function QueueSummary({ stats, extra }: { stats: QueueStats | null; extra?: React.ReactNode }) {
  return (
    <p
      aria-live="polite"
      className="flex flex-wrap gap-x-6 gap-y-1 text-base text-muted-foreground"
    >
      <span>
        Total waiting <span className="font-medium text-foreground">{stats?.waiting ?? "—"}</span>
      </span>
      <span>
        Average wait{" "}
        <span className="font-medium text-foreground">
          {stats ? formatDuration(stats.averageWait) : "—"}
        </span>
      </span>
      {stats && stats.sentOut > 0 && (
        <span>
          <span className="font-medium text-foreground">{stats.sentOut}</span> sent out
        </span>
      )}
      {extra}
    </p>
  );
}
