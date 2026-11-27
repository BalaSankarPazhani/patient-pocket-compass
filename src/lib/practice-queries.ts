/**
 * The practice dashboard's queries (spec 09 B): a handful of slim searches against the
 * operational FHIR server, cached 5 minutes, never refetched on focus. Keys under ["practice"].
 * Shaping lives in practice-stats.ts.
 */
import { useMemo, useRef, useState } from "react";
import { queryOptions, useQuery } from "@tanstack/react-query";

import type { PaymentMode } from "./clinic-settings";
import {
  buildNoShowCountsBatch,
  buildPracticeDiagnosesUrl,
  buildPracticeFollowUpsUrl,
  buildPracticeInvoicesUrl,
  buildPracticeVisitsUrl,
  buildSeenBeforeUrl,
  postCountBatch,
  searchPages,
} from "./fhir-client";
import {
  arrivalHeatmap,
  classifyFollowUps,
  dailyRows,
  followUpSummary,
  markNew,
  moneySummary,
  periodInstants,
  practiceRange,
  summarise,
  toPracticeVisits,
  topDiagnoses,
  type NoShowCounts,
  type Period,
  type PracticeAppointment,
  type PracticeCondition,
  type PracticeEncounter,
  type PracticeInvoice,
  type RangeKey,
} from "./practice-stats";

const FIVE_MINUTES = 5 * 60_000;
const cached = { staleTime: FIVE_MINUTES, gcTime: 2 * FIVE_MINUTES, refetchOnWindowFocus: false };

export const practiceKey = ["practice"] as const;

/** A period's visits (Encounters by Appointment date). `onProgress` gets the running count. */
export function practiceVisitsQuery(period: Period, onProgress?: (loaded: number) => void) {
  const { start, end } = periodInstants(period);
  return queryOptions({
    queryKey: [...practiceKey, "visits", period.start, period.end],
    ...cached,
    queryFn: async () =>
      toPracticeVisits(
        (await searchPages<PracticeEncounter>(buildPracticeVisitsUrl(start, end), onProgress))
          .resources,
      ),
  });
}

/** Diagnoses of both periods in one search (previous period first day → current period end). */
export function practiceDiagnosesQuery(from: Period, to: Period) {
  const start = periodInstants(from).start;
  const end = periodInstants(to).end;
  return queryOptions({
    queryKey: [...practiceKey, "diagnoses", from.start, to.end],
    ...cached,
    queryFn: async () =>
      (await searchPages<PracticeCondition>(buildPracticeDiagnosesUrl(start, end))).resources,
  });
}

/** No-show counts for the current and previous periods: one batch of four counts. */
export function practiceNoShowsQuery(current: Period, previous: Period) {
  return queryOptions({
    queryKey: [...practiceKey, "no-shows", previous.start, current.end],
    ...cached,
    queryFn: async (): Promise<{ current: NoShowCounts; previous: NoShowCounts }> => {
      const [booked, noShows, prevBooked, prevNoShows] = await postCountBatch(
        buildNoShowCountsBatch([periodInstants(current), periodInstants(previous)]),
      );
      return {
        current: { booked: booked ?? 0, noShows: noShows ?? 0 },
        previous: { booked: prevBooked ?? 0, noShows: prevNoShows ?? 0 },
      };
    },
  });
}

/** Every follow-up the doctor asked for, any date. */
export const practiceFollowUpsQuery = queryOptions({
  queryKey: [...practiceKey, "follow-ups"],
  ...cached,
  queryFn: async () =>
    (await searchPages<PracticeAppointment>(buildPracticeFollowUpsUrl())).resources,
});

/** Ids of patients with an Appointment before `date`. */
export function seenBeforeQuery(date: string) {
  return queryOptions({
    queryKey: [...practiceKey, "seen-before", date],
    ...cached,
    queryFn: async () =>
      new Set(
        (
          await searchPages<{ resourceType?: string; id?: string }>(
            buildSeenBeforeUrl(periodInstants({ start: date, end: date }).start),
          )
        ).resources.flatMap((p) => (p.id ? [p.id] : [])),
      ),
  });
}

/** The period's payments, only as much as the clinic's setting records (never when off). */
export function practiceInvoicesQuery(period: Period, mode: Exclude<PaymentMode, "off">) {
  const { start, end } = periodInstants(period);
  return queryOptions({
    queryKey: [...practiceKey, "invoices", mode, period.start, period.end],
    ...cached,
    queryFn: async () =>
      (await searchPages<PracticeInvoice>(buildPracticeInvoicesUrl(start, end, mode === "amounts")))
        .resources,
  });
}

/** Which headline tiles have their data (the rest show a placeholder of the same size). */
export interface TilesReady {
  /** Visits, median wait, median consult. */
  visits: boolean;
  newPatients: boolean;
  noShows: boolean;
  followUps: boolean;
}

/**
 * Everything the dashboard shows for a range. Each section has its own query, so one failing
 * search doesn't blank the page; derived numbers appear as their inputs arrive.
 */
export function usePracticeData(
  rangeKey: RangeKey,
  today: string,
  mode: PaymentMode,
  openHours: (weekday: number) => number[],
) {
  const range = useMemo(() => practiceRange(rangeKey, today), [rangeKey, today]);
  const [loaded, setLoaded] = useState(0);
  const progress = useRef(setLoaded);
  progress.current = setLoaded;

  const visits = useQuery(practiceVisitsQuery(range.current, (n) => progress.current(n)));
  const previousVisits = useQuery(practiceVisitsQuery(range.previous));
  const seenBefore = useQuery(seenBeforeQuery(range.previous.start));
  const diagnoses = useQuery(practiceDiagnosesQuery(range.previous, range.current));
  const noShows = useQuery(practiceNoShowsQuery(range.current, range.previous));
  const followUps = useQuery(practiceFollowUpsQuery);
  const invoices = useQuery({
    ...practiceInvoicesQuery(range.current, mode === "off" ? "paid-flag" : mode),
    enabled: mode !== "off",
  });

  // New vs returning needs the visits, the previous period's and who came before both.
  const marked = useMemo(() => {
    if (!visits.data || !previousVisits.data || !seenBefore.data) return null;
    const all = markNew([...previousVisits.data, ...visits.data], seenBefore.data);
    const inCurrent = (d: string) => d >= range.current.start && d < range.current.end;
    return {
      current: all.filter((v) => inCurrent(v.date)),
      previous: all.filter((v) => !inCurrent(v.date)),
    };
  }, [visits.data, previousVisits.data, seenBefore.data, range]);

  // Charts that don't need "new" render from the current visits alone, as soon as they arrive.
  const currentPlain = useMemo(
    () => (visits.data ? visits.data.map((v) => ({ ...v, isNew: false })) : null),
    [visits.data],
  );
  const days = useMemo(
    () =>
      marked
        ? dailyRows(marked.current, range.current)
        : currentPlain
          ? dailyRows(currentPlain, range.current)
          : null,
    [marked, currentPlain, range],
  );

  const followUpRows = useMemo(
    () => (followUps.data ? classifyFollowUps(followUps.data, today) : null),
    [followUps.data, today],
  );
  const followUpNow = useMemo(
    () => (followUpRows ? followUpSummary(followUpRows, range.current) : null),
    [followUpRows, range],
  );
  const followUpBefore = useMemo(
    () => (followUpRows ? followUpSummary(followUpRows, range.previous) : null),
    [followUpRows, range],
  );

  // Each headline tile shows as soon as its own inputs are in (spec 12 B2): visits, waits and
  // consults need both periods' visits; "new" also who came before; no-shows and follow-ups
  // only their own searches.
  const previousPlain = useMemo(
    () => (previousVisits.data ? previousVisits.data.map((v) => ({ ...v, isNew: false })) : null),
    [previousVisits.data],
  );
  const summary = useMemo(
    () => ({
      current: summarise(
        marked?.current ?? currentPlain ?? [],
        noShows.data?.current ?? null,
        followUpNow,
      ),
      previous: summarise(
        marked?.previous ?? previousPlain ?? [],
        noShows.data?.previous ?? null,
        followUpBefore,
      ),
    }),
    [marked, currentPlain, previousPlain, noShows.data, followUpNow, followUpBefore],
  );
  const tilesReady: TilesReady = {
    visits: Boolean(currentPlain && previousPlain),
    newPatients: Boolean(marked),
    noShows: Boolean(noShows.data),
    followUps: Boolean(followUpRows),
  };

  const top = useMemo(
    () => (diagnoses.data ? topDiagnoses(diagnoses.data, range) : null),
    [diagnoses.data, range],
  );

  const heat = useMemo(
    () => (visits.data ? arrivalHeatmap(visits.data, range.current, openHours) : null),
    [visits.data, range, openHours],
  );

  const money = useMemo(
    () =>
      mode !== "off" && invoices.data && days
        ? moneySummary(invoices.data, days, range.current, mode)
        : null,
    [mode, invoices.data, days, range],
  );

  return {
    range,
    loaded,
    queries: { visits, previousVisits, seenBefore, diagnoses, noShows, followUps, invoices },
    days,
    newKnown: Boolean(marked),
    summary,
    tilesReady,
    heat,
    top,
    followUps: followUpNow,
    money,
  };
}
