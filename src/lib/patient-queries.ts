/**
 * React Query options for one patient's details. The details page, the edit dialog and the
 * list's prefetch-on-hover all use these, so keys and fetchers can't drift apart.
 * Every key sits under ["patients", ...] so saving a patient invalidates all of them.
 */
import { queryOptions, type QueryClient } from "@tanstack/react-query";

import { VITALS_QUERY_CODES, type FhirObservation, type FhirResource } from "./clinical";
import {
  buildConditionsUrl,
  buildMedicationsUrl,
  buildVitalsUrl,
  getPatient,
  searchAll,
} from "./fhir-client";

export const patientDetailKey = (id: string) => ["patients", "detail", id] as const;

export function patientQuery(id: string) {
  return queryOptions({
    queryKey: patientDetailKey(id),
    queryFn: () => getPatient(id),
  });
}

export function vitalsQuery(id: string) {
  return queryOptions({
    queryKey: [...patientDetailKey(id), "vitals"],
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

/**
 * Warms the cache with the four queries the details page starts with (history views load
 * only when asked). Fresh cached queries are not refetched. prefetchQuery never throws; a
 * failed prefetch leaves the page to fetch again and show the error.
 */
export function prefetchPatientDetails(queryClient: QueryClient, id: string): void {
  void queryClient.prefetchQuery(patientQuery(id));
  void queryClient.prefetchQuery(vitalsQuery(id));
  void queryClient.prefetchQuery(conditionsQuery(id));
  void queryClient.prefetchQuery(medicationsQuery(id));
}
