/**
 * React Query options for one patient's details. The details page, the edit dialog and the
 * list's prefetch-on-hover all use these, so keys and fetchers can't drift apart.
 * Every key sits under ["patients", ...] so saving a patient invalidates all of them.
 */
import { queryOptions, type QueryClient } from "@tanstack/react-query";

import { VITALS_QUERY_CODES, type FhirObservation, type FhirResource } from "./clinical";
import {
  buildAllergiesUrl,
  buildConditionsUrl,
  buildLabsUrl,
  buildLatestObservationUrl,
  buildLastVisitsUrl,
  buildLatestPrescriptionUrl,
  buildMedicationsUrl,
  buildRecentEncountersUrl,
  buildSmokingStatusUrl,
  buildVisitNoteUrl,
  buildVitalsUrl,
  getPatient,
  getSharedRecords,
  getSharingStatus,
  searchAll,
  searchBundleResources,
  type PatientPage,
} from "./fhir-client";
import type { FhirPatient } from "./patient";
import { lastVisitDates } from "./patient-match";
import { latestPrescription } from "./slip";

export const patientDetailKey = (id: string) => ["patients", "detail", id] as const;

export function patientQuery(id: string) {
  return queryOptions({
    queryKey: patientDetailKey(id),
    queryFn: () => getPatient(id),
  });
}

/**
 * Is sharing in force for a linked patient (spec 10 G)? Asked only for a patient linked to records
 * elsewhere, so other patients' pages send nothing new.
 */
export function sharingStatusQuery(id: string) {
  return queryOptions({
    queryKey: [...patientDetailKey(id), "sharing"],
    queryFn: () => getSharingStatus(id),
  });
}

/**
 * The doctor's "From other facilities" (spec 10 F1): the server re-checks the consent and records
 * every opening, so it is asked once per page opening — never on focus, never prefetched.
 */
export function sharedRecordsQuery(id: string) {
  return queryOptions({
    queryKey: [...patientDetailKey(id), "shared"],
    queryFn: () => getSharedRecords(id),
    staleTime: 0,
    gcTime: 0,
    refetchOnWindowFocus: false,
    refetchOnReconnect: false,
  });
}

export const vitalsKey = (id: string) => [...patientDetailKey(id), "vitals"] as const;

export function vitalsQuery(id: string) {
  return queryOptions({
    queryKey: vitalsKey(id),
    queryFn: () => searchAll<FhirObservation>(buildVitalsUrl(id, VITALS_QUERY_CODES)),
  });
}

/** Active conditions; with `includeHistory`, every condition (the "Show history" view). */
export function conditionsQuery(id: string, includeHistory = false) {
  return queryOptions({
    queryKey: includeHistory
      ? [...patientDetailKey(id), "conditions", "all"]
      : [...patientDetailKey(id), "conditions"],
    queryFn: () => searchAll<FhirResource>(buildConditionsUrl(id, { includeHistory })),
  });
}

/** Active medication requests; with `includeHistory`, every request. */
export function medicationsQuery(id: string, includeHistory = false) {
  return queryOptions({
    queryKey: includeHistory
      ? [...patientDetailKey(id), "medications", "all"]
      : [...patientDetailKey(id), "medications"],
    queryFn: () => searchAll<FhirResource>(buildMedicationsUrl(id, { includeHistory })),
  });
}

/** Lab results, newest first (one page of 100). */
export function labsQuery(id: string) {
  return queryOptions({
    queryKey: [...patientDetailKey(id), "labs"],
    queryFn: () => searchBundleResources(buildLabsUrl(id)) as Promise<FhirResource[]>,
  });
}

/** Active allergies. */
export function allergiesQuery(id: string) {
  return queryOptions({
    queryKey: [...patientDetailKey(id), "allergies"],
    queryFn: () => searchBundleResources(buildAllergiesUrl(id)) as Promise<FhirResource[]>,
  });
}

/** The five most recent Encounters ("Recent visits"). */
export function recentEncountersQuery(id: string) {
  return queryOptions({
    queryKey: [...patientDetailKey(id), "encounters"],
    queryFn: () => searchBundleResources(buildRecentEncountersUrl(id)) as Promise<FhirResource[]>,
  });
}

/** The latest smoking status Observation (for the R8 reminder and the header). */
export function smokingStatusQuery(id: string) {
  return queryOptions({
    queryKey: [...patientDetailKey(id), "smoking"],
    queryFn: () => searchBundleResources(buildSmokingStatusUrl(id)) as Promise<FhirResource[]>,
  });
}

/** The outpatient note saved when a visit (Encounter) was finished. */
export function visitNoteQuery(patientId: string, encounterId: string) {
  return queryOptions({
    queryKey: [...patientDetailKey(patientId), "note", encounterId],
    queryFn: () => searchBundleResources(buildVisitNoteUrl(encounterId)) as Promise<FhirResource[]>,
  });
}

/** The visit whose slip the front desk may print from the patient page (spec 10b), or null. */
export function latestPrescriptionQuery(id: string) {
  return queryOptions({
    queryKey: [...patientDetailKey(id), "latest-prescription"],
    queryFn: async () =>
      latestPrescription(await searchBundleResources(buildLatestPrescriptionUrl(id))),
  });
}

/**
 * Warms the cache with every query the details page starts with for this role (history views and
 * a finished visit's note load only when needed). Fresh cached queries are not refetched. prefetchQuery
 * never throws; a failed prefetch leaves the page to fetch again and show the error.
 */
export function prefetchPatientDetails(
  queryClient: QueryClient,
  id: string,
  role: "doctor" | "front-desk" | null,
): void {
  void queryClient.prefetchQuery(patientQuery(id));
  void queryClient.prefetchQuery(vitalsQuery(id));
  // The front desk's page shows the patient and vitals only (spec 08 B4), and its latest slip.
  if (role === "front-desk") void queryClient.prefetchQuery(latestPrescriptionQuery(id));
  if (role !== "doctor") return;
  void queryClient.prefetchQuery(conditionsQuery(id));
  void queryClient.prefetchQuery(medicationsQuery(id));
  void queryClient.prefetchQuery(labsQuery(id));
  void queryClient.prefetchQuery(allergiesQuery(id));
  void queryClient.prefetchQuery(recentEncountersQuery(id));
  void queryClient.prefetchQuery(smokingStatusQuery(id));
}

const HEIGHT_LOINC = "8302-2";

/**
 * The patient's latest height in cm (one small request), to prefill the vitals form; null when
 * none is recorded in cm. Kept apart from the vitals query so opening the form doesn't download
 * every vital.
 */
export function latestHeightQuery(id: string) {
  return queryOptions({
    queryKey: [...patientDetailKey(id), "latest-height"],
    staleTime: 5 * 60_000,
    queryFn: async (): Promise<number | null> => {
      const [obs] = (await searchBundleResources(
        buildLatestObservationUrl(id, HEIGHT_LOINC),
      )) as FhirObservation[];
      const q = obs?.valueQuantity;
      return typeof q?.value === "number" && (q.unit ?? q.code) === "cm" ? q.value : null;
    },
  });
}

/**
 * The patient list's pages as one list (spec 09c D): each patient once (by id, first seen wins,
 * a safety net should pages ever overlap again), the server's total, and whether "Load more"
 * should show — only while the last page has a `next` link and fewer than the total are shown.
 */
export function mergePatientPages(pages: PatientPage[]): {
  patients: FhirPatient[];
  total: number | null;
  hasMore: boolean;
} {
  const seen = new Set<string>();
  const patients: FhirPatient[] = [];
  for (const page of pages) {
    for (const p of page.patients) {
      if (p.id && seen.has(p.id)) continue;
      if (p.id) seen.add(p.id);
      patients.push(p);
    }
  }
  const total = pages[0]?.total ?? null;
  const last = pages.at(-1);
  const hasMore = Boolean(last?.nextUrl) && (total === null || patients.length < total);
  return { patients, total, hasMore };
}

/** The list's getNextPageParam: the server's next link, while mergePatientPages says more. */
export const nextPatientPage = (last: PatientPage, pages: PatientPage[]): string | undefined =>
  mergePatientPages(pages).hasMore ? (last.nextUrl ?? undefined) : undefined;

/** Encounters asked for per register page (50 patients, a few visits each). */
export const REGISTER_LAST_VISITS_COUNT = 500;

/**
 * The last visit of each patient on one register page (spec 12 A6): ONE Encounter search for the
 * page's ids. `complete` is false when the answer filled the page (then a missing date means
 * "not in this answer", and the row shows nothing rather than "—").
 */
export function lastVisitsQuery(ids: string[]) {
  const sorted = [...ids].sort();
  return queryOptions({
    queryKey: ["patients", "last-visits", sorted] as const,
    queryFn: async () => {
      const encounters = (await searchBundleResources(
        buildLastVisitsUrl(sorted, REGISTER_LAST_VISITS_COUNT),
      )) as { subject?: { reference?: string }; period?: { start?: string } }[];
      return {
        dates: lastVisitDates(encounters),
        complete: encounters.length < REGISTER_LAST_VISITS_COUNT,
      };
    },
    enabled: sorted.length > 0,
    staleTime: 5 * 60_000,
  });
}
