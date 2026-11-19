import { useEffect, useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Loader2, Users } from "lucide-react";

import { PatientAvatar } from "@/components/patients/patient-avatar";
import { Button } from "@/components/ui/button";
import { formatClinicDay, parseInstant, clinicDate } from "@/lib/clinic-time";
import { buildLastVisitsUrl, buildPatientMatchUrl, searchBundleResources } from "@/lib/fhir-client";
import {
  lastVisitDates,
  matchSummary,
  matchTerms,
  rankMatches,
  type MatchDraft,
} from "@/lib/patient-match";
import {
  maskMobile,
  patientDisplayName,
  patientMobile,
  todayIso,
  type FhirPatient,
} from "@/lib/patient";
import { cn } from "@/lib/utils";

const DEBOUNCE_MS = 300;
const MATCH_STALE_MS = 30_000;

function useDebounced<T>(value: T, delay: number): T {
  const [debounced, setDebounced] = useState(value);
  useEffect(() => {
    const t = setTimeout(() => setDebounced(value), delay);
    return () => clearTimeout(t);
  }, [value, delay]);
  return debounced;
}

const patientsOnly = (resources: { resourceType?: string }[]) =>
  resources.filter((r): r is FhirPatient => r.resourceType === "Patient");

/** One duplicate-check search, cached per term so typing more of the name doesn't redo the rest. */
function useMatchSearch(by: "given" | "phone" | "email", value: string | null) {
  return useQuery({
    queryKey: ["patients", "match", by, value],
    queryFn: async () =>
      patientsOnly(await searchBundleResources(buildPatientMatchUrl(by, value!))),
    enabled: Boolean(value),
    staleTime: MATCH_STALE_MS,
  });
}

/** The Encounter search returns at most this many (newest first) for all the matches together. */
const LAST_VISITS_PAGE = 50;

/** "Last visit 23 November 2026"; when not found, "No visits on record" only if the search was complete. */
function lastVisitText(start: string | undefined, complete: boolean): string | null {
  const at = parseInstant(start);
  if (!at) return complete ? "No visits on record" : null;
  const day = clinicDate(at);
  return `Last visit ${formatClinicDay(day).split(", ")[1]} ${day.slice(0, 4)}`;
}

/**
 * "Possible existing patients" while registering (spec 05 A). Searches the server in parallel
 * (given-name prefix, and the mobile or email once complete) 300 ms after typing stops, filters
 * and ranks in patient-match.ts, and offers up to five with "Use this patient". A shared mobile
 * or email is labelled as a hint; nothing is ever selected automatically.
 */
export function PossibleMatches({
  draft,
  onUse,
}: {
  draft: MatchDraft;
  onUse: (patient: FhirPatient & { id: string }) => void;
}) {
  const today = todayIso();
  const debounced = useDebounced(draft, DEBOUNCE_MS);
  const terms = matchTerms(debounced, today);
  const byName = useMatchSearch("given", terms.givenPrefix);
  const byPhone = useMatchSearch("phone", terms.phone);
  const byEmail = useMatchSearch("email", terms.email);
  const [dismissed, setDismissed] = useState<string | null>(null);

  const matches = useMemo(
    () =>
      rankMatches(
        debounced,
        { byName: byName.data, byPhone: byPhone.data, byEmail: byEmail.data },
        today,
      ),
    [debounced, byName.data, byPhone.data, byEmail.data, today],
  );
  const ids = matches.map((m) => m.patient.id).sort();
  const visits = useQuery({
    queryKey: ["patients", "match", "last-visits", ids],
    queryFn: async () => {
      const encounters = (await searchBundleResources(buildLastVisitsUrl(ids))) as {
        subject?: { reference?: string };
        period?: { start?: string };
      }[];
      // A patient with many newer visits can fill the page; then "none found" means "not seen".
      return { dates: lastVisitDates(encounters), complete: encounters.length < LAST_VISITS_PAGE };
    },
    enabled: ids.length > 0,
    staleTime: MATCH_STALE_MS,
  });

  const searching = [byName, byPhone, byEmail].some((q) => q.isFetching);
  const key = ids.join(",");
  if (!terms.givenPrefix && !terms.phone && !terms.email) return null;
  if (matches.length === 0) {
    return searching ? (
      <p className="flex items-center gap-2 text-sm text-muted-foreground" aria-live="polite">
        <Loader2 className="h-4 w-4 animate-spin" /> Checking for existing patients…
      </p>
    ) : null;
  }
  if (dismissed === key) {
    return (
      <p className="text-sm text-muted-foreground" aria-live="polite">
        {matches.length} possible existing patient{matches.length === 1 ? "" : "s"} set aside.{" "}
        <button
          type="button"
          className="min-h-11 underline underline-offset-4 hover:text-foreground"
          onClick={() => setDismissed(null)}
        >
          Show again
        </button>
      </p>
    );
  }

  return (
    <section
      aria-label="Possible existing patients"
      aria-live="polite"
      className="rounded-lg border border-signal/60 bg-[#fdf3dc] p-3"
    >
      <h3 className="flex items-center gap-2 text-base font-medium text-foreground">
        <Users className="h-4 w-4" aria-hidden="true" />
        Possible existing patients
        {searching && <Loader2 className="h-3.5 w-3.5 animate-spin text-muted-foreground" />}
      </h3>
      <p className="mt-0.5 text-sm text-muted-foreground">
        Check before creating a new record. A shared mobile or email may belong to family.
      </p>
      <ul className="mt-2 divide-y divide-border overflow-hidden rounded-md border border-border bg-card">
        {matches.map(({ patient, label }) => {
          const mobile = patientMobile(patient);
          const summary = matchSummary(patient, today);
          const visit = visits.data
            ? lastVisitText(visits.data.dates.get(patient.id), visits.data.complete)
            : null;
          return (
            <li key={patient.id} className="flex flex-wrap items-center gap-x-3 gap-y-2 p-2.5">
              <PatientAvatar patient={patient} />
              <div className="min-w-0 flex-1 basis-48">
                <p className="truncate text-base font-medium text-foreground">
                  {patientDisplayName(patient)}
                </p>
                <p className="text-sm text-muted-foreground">
                  {[summary, mobile ? maskMobile(mobile) : null, visit].filter(Boolean).join(" · ")}
                </p>
                {label && (
                  <p className={cn("mt-0.5 text-sm font-medium text-secondary-foreground")}>
                    {label}
                  </p>
                )}
              </div>
              <Button
                type="button"
                variant="outline"
                className="h-11 w-full shrink-0 sm:w-auto"
                onClick={() => onUse(patient)}
                aria-label={`Use ${patientDisplayName(patient)}`}
              >
                Use this patient
              </Button>
            </li>
          );
        })}
      </ul>
      <Button
        type="button"
        variant="ghost"
        className="mt-1 h-11 px-2 text-sm"
        onClick={() => setDismissed(key)}
      >
        None of these — create new
      </Button>
    </section>
  );
}
