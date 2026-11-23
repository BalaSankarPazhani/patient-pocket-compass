import { useMemo, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { createFileRoute, useNavigate } from "@tanstack/react-router";
import { CalendarDays, ChevronLeft, ChevronRight, Loader2, Plus } from "lucide-react";

import { AppShell } from "@/components/app-shell";
import { HELP_TITLE_ROW, HelpLink } from "@/components/help/help-link";
import { SectionError } from "@/components/patient-details/section-state";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Skeleton } from "@/components/ui/skeleton";
import { BookAppointmentDialog } from "@/components/visits/book-appointment-dialog";
import { ClinicDayLine } from "@/components/visits/clinic-day-line";
import { FollowUpCalls } from "@/components/visits/follow-up-calls";
import { FollowUpsToBook } from "@/components/visits/follow-ups-to-book";
import { VisitList } from "@/components/visits/visit-list";
import { useNow } from "@/hooks/use-now";
import { useRole } from "@/hooks/use-role";
import { addDays, clinicDate } from "@/lib/clinic-time";
import { isValidIsoDate } from "@/lib/patient";
import { dayVisitsQuery, useVisitActions } from "@/lib/visit-queries";
import { sortByStart, toVisits } from "@/lib/visits";

export const Route = createFileRoute("/appointments")({
  validateSearch: (search: Record<string, unknown>): { date?: string | undefined } =>
    typeof search["date"] === "string" && isValidIsoDate(search["date"])
      ? { date: search["date"] }
      : {},
  head: () => ({
    meta: [
      { title: "Appointments · Phoenix" },
      { name: "description", content: "Book, check in and manage Swasthya Clinic appointments." },
      { property: "og:title", content: "Appointments · Phoenix" },
      {
        property: "og:description",
        content: "Book, check in and manage Swasthya Clinic appointments.",
      },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary_large_image" },
    ],
  }),
  component: AppointmentsPage,
});

function AppointmentsPage() {
  const now = useNow();
  const today = clinicDate(now);
  const { date = today } = Route.useSearch();
  const navigate = useNavigate({ from: Route.fullPath });
  const role = useRole();
  const [booking, setBooking] = useState(false);
  const queryClient = useQueryClient();
  const actions = useVisitActions();

  const query = useQuery(dayVisitsQuery(date, queryClient, date === today));
  const visits = useMemo(() => (query.data ? sortByStart(toVisits(query.data)) : []), [query.data]);

  const goTo = (next: string) =>
    void navigate({ search: next === today ? {} : { date: next }, replace: true });

  return (
    <AppShell title="Appointments">
      <main className="mx-auto max-w-6xl px-4 py-8 sm:px-6 sm:py-10">
        <header className="flex flex-col gap-6 sm:flex-row sm:items-end sm:justify-between">
          <div>
            <div className={HELP_TITLE_ROW}>
              <h1 className="font-display text-4xl tracking-tight text-foreground sm:text-5xl">
                Appointments
              </h1>
              <HelpLink anchor="follow-up-calls" topic="appointments and follow-up calls" />
            </div>
            <ClinicDayLine date={date} now={now} />
          </div>
          {role === "front-desk" && (
            <Button size="lg" className="h-12 px-5 text-base" onClick={() => setBooking(true)}>
              <Plus /> Book appointment
            </Button>
          )}
        </header>

        {role === "front-desk" && <FollowUpCalls now={now} />}
        {role === "doctor" && <FollowUpsToBook now={now} />}

        <section className="mt-8 overflow-hidden rounded-xl border border-border bg-card shadow-card">
          <div className="flex flex-wrap items-center gap-2 border-b border-border px-4 py-3 sm:px-6">
            <Button
              variant="outline"
              className="h-11 w-11 p-0"
              onClick={() => goTo(addDays(date, -1))}
              aria-label="Previous day"
            >
              <ChevronLeft />
            </Button>
            <div className="relative">
              <CalendarDays className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
              <Input
                type="date"
                value={date}
                onChange={(e) => e.target.value && goTo(e.target.value)}
                aria-label="Show appointments for date"
                className="h-11 w-48 pl-9 text-base"
              />
            </div>
            <Button
              variant="outline"
              className="h-11 w-11 p-0"
              onClick={() => goTo(addDays(date, 1))}
              aria-label="Next day"
            >
              <ChevronRight />
            </Button>
            {date !== today && (
              <Button variant="ghost" className="h-11" onClick={() => goTo(today)}>
                Today
              </Button>
            )}
            <span className="ml-auto flex items-center gap-2 text-sm text-muted-foreground">
              {query.isFetching && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
              {query.data ? `${visits.length} appointment${visits.length === 1 ? "" : "s"}` : null}
            </span>
          </div>

          {query.error && !query.data ? (
            <div className="p-6">
              <SectionError
                title="Couldn't load appointments"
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
              <CalendarDays className="mx-auto mb-3 h-8 w-8 text-muted-foreground" />
              <p className="font-display text-xl text-foreground">No appointments on this day</p>
              {role === "front-desk" && date >= today && (
                <Button className="mt-5 h-11 px-5 text-base" onClick={() => setBooking(true)}>
                  <Plus /> Book appointment
                </Button>
              )}
            </div>
          ) : (
            <VisitList
              visits={visits}
              variant="appointments"
              role={role}
              now={now}
              actions={actions}
            />
          )}
        </section>
      </main>

      <BookAppointmentDialog open={booking} onOpenChange={setBooking} date={date} />
    </AppShell>
  );
}
