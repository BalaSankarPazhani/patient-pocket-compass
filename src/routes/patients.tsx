import { useEffect, useMemo, useState } from "react";
import { createFileRoute, useNavigate } from "@tanstack/react-router";
import {
  useInfiniteQuery,
  useQueries,
  useQuery,
  useQueryClient,
  type InfiniteData,
} from "@tanstack/react-query";
import { AlertCircle, Loader2, Plus, Search, X } from "lucide-react";

import { AppShell } from "@/components/app-shell";
import { HELP_TITLE_ROW, HelpLink } from "@/components/help/help-link";
import { PatientFormDialog } from "@/components/patients/patient-form-dialog";
import { PatientTable } from "@/components/patients/patient-table";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { useNow } from "@/hooks/use-now";
import { useRole } from "@/hooks/use-role";
import { followUpDuePatients } from "@/lib/checkout";
import { clinicDate } from "@/lib/clinic-time";
import { searchPatients, type PatientPage } from "@/lib/fhir-client";
import { sortPatientsByName } from "@/lib/patient";
import { lastVisitsQuery, mergePatientPages, nextPatientPage } from "@/lib/patient-queries";
import { followUpsToBookQuery, useClinicName } from "@/lib/visit-queries";

export const Route = createFileRoute("/patients")({
  head: () => ({
    meta: [
      { title: "Patients · Phoenix" },
      { name: "description", content: "Search, add and update patients stored on your FHIR R4 server." },
      { property: "og:title", content: "Patients · Phoenix" },
      { property: "og:description", content: "Search, add and update patients stored on your FHIR R4 server." },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary_large_image" },
    ],
  }),
  component: PatientsPage,
});

function useDebouncedValue<T>(value: T, delay = 350): T {
  const [debounced, setDebounced] = useState(value);
  useEffect(() => {
    const t = setTimeout(() => setDebounced(value), delay);
    return () => clearTimeout(t);
  }, [value, delay]);
  return debounced;
}

function PatientsPage() {
  const role = useRole();
  const { name: clinicName } = useClinicName();
  const [search, setSearch] = useState("");
  const term = useDebouncedValue(search.trim());
  const [dialogOpen, setDialogOpen] = useState(false);
  const navigate = useNavigate();
  const queryClient = useQueryClient();

  const query = useInfiniteQuery({
    queryKey: ["patients", term],
    queryFn: ({ pageParam }) => searchPatients({ name: term, pageUrl: pageParam }),
    initialPageParam: undefined as string | undefined,
    // Only the server's next link, and only while fewer than the total are shown (spec 09c D).
    getNextPageParam: nextPatientPage,
  });

  // Each patient once, sorted by name client-side across the pages loaded so far (50 a page).
  const merged = useMemo(() => mergePatientPages(query.data?.pages ?? []), [query.data]);
  const patients = useMemo(() => sortPatientsByName(merged.patients), [merged]);
  const total = merged.total;
  // The register's size for the subtitle: the unfiltered list's total (spec 09c E), from the
  // cache while a search is shown, so it costs no request of its own.
  const registerTotal = term
    ? (queryClient.getQueryData<InfiniteData<PatientPage>>(["patients", ""])?.pages[0]?.total ??
      null)
    : total;
  const isInitialLoading = query.isPending;
  const today = clinicDate(useNow());

  // Last visit: ONE Encounter search per page of 50 shown (spec 12 A6), cached per page.
  const pageIds = useMemo(
    () =>
      (query.data?.pages ?? []).map((page) => page.patients.flatMap((p) => (p.id ? [p.id] : []))),
    [query.data],
  );
  const lastVisits = useQueries({
    queries: pageIds.map((ids) => lastVisitsQuery(ids)),
    combine: (results) => {
      const out = new Map<string, string | null>();
      results.forEach((r, i) => {
        if (!r.data) return;
        for (const id of pageIds[i] ?? []) {
          const date = r.data.dates.get(id);
          if (date) out.set(id, date);
          else if (r.data.complete) out.set(id, null);
        }
      });
      return out;
    },
  });
  // The desk's "follow-up due": the Follow-up calls list's own data, one search for every row.
  const followUps = useQuery({ ...followUpsToBookQuery, enabled: role === "front-desk" });
  const followUpDue = useMemo(
    () =>
      role === "front-desk" && followUps.data
        ? followUpDuePatients(followUps.data.appointments, today)
        : null,
    [role, followUps.data, today],
  );

  const openCreate = () => setDialogOpen(true);

  return (
    <AppShell title="Patients">
      <main className="mx-auto max-w-6xl px-4 py-8 sm:px-6 sm:py-10">
        <header className="flex flex-col gap-6 sm:flex-row sm:items-end sm:justify-between">
          <div>
            <div className={HELP_TITLE_ROW}>
              <h1 className="font-display text-4xl tracking-tight text-foreground sm:text-5xl">
                Patients
              </h1>
              <HelpLink
                anchor={role === "doctor" ? "the-patient-page" : "register-a-new-patient"}
                topic="patients"
              />
            </div>
            <p className="mt-2 max-w-xl text-muted-foreground">
              {registerTotal !== null
                ? `${registerTotal} patient${registerTotal === 1 ? "" : "s"}`
                : `${clinicName ? `${clinicName}'s` : "The clinic's"} patient register`}
            </p>
          </div>
          <Button size="lg" onClick={openCreate} className="px-5">
            <Plus /> New patient
          </Button>
        </header>

        <section className="mt-10 overflow-hidden rounded-xl border border-border bg-card shadow-card">
          <div className="flex flex-col gap-3 border-b border-border px-6 py-4 sm:flex-row sm:items-center sm:justify-between">
            <div className="relative w-full sm:max-w-sm">
              <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
              <Input
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Search by name, MRN or mobile"
                aria-label="Search patients by name, MRN or mobile"
                className="pl-9 pr-9"
                maxLength={100}
              />
              {search && (
                <button
                  type="button"
                  onClick={() => setSearch("")}
                  className="absolute right-2 top-1/2 -translate-y-1/2 rounded p-1 text-muted-foreground hover:text-foreground"
                  aria-label="Clear search"
                >
                  <X className="h-4 w-4" />
                </button>
              )}
            </div>
            <div className="flex items-center gap-2 text-sm text-muted-foreground">
              {query.isFetching && !query.isPending ? (
                <>
                  <Loader2 className="h-3.5 w-3.5 animate-spin" /> Refreshing…
                </>
              ) : query.isPending ? (
                <>
                  <Loader2 className="h-3.5 w-3.5 animate-spin" /> Loading patients…
                </>
              ) : (
                <span>
                  {patients.length}
                  {total !== null ? ` of ${total}` : ""} patient{(total ?? patients.length) === 1 ? "" : "s"}
                  {term ? ` matching “${term}”` : ""}
                </span>
              )}
            </div>
          </div>

          <PatientTable
            patients={patients}
            isLoading={isInitialLoading}
            error={query.error}
            searchTerm={term}
            onRetry={() => void query.refetch()}
            lastVisits={lastVisits}
            followUpDue={followUpDue}
            today={today}
          />

          {(query.isFetchNextPageError || (query.isRefetchError && patients.length > 0)) && (
            <div className="flex items-center gap-2 border-t border-border px-6 py-3 text-sm text-destructive">
              <AlertCircle className="h-4 w-4" /> {query.error?.message}
            </div>
          )}

          {query.hasNextPage && (
            <div className="flex justify-center border-t border-border px-6 py-4">
              <Button
                variant="outline"
                onClick={() => void query.fetchNextPage()}
                disabled={query.isFetchingNextPage}
              >
                {query.isFetchingNextPage && <Loader2 className="animate-spin" />}
                Load more patients
              </Button>
            </div>
          )}
        </section>
      </main>

      <PatientFormDialog
        open={dialogOpen}
        onOpenChange={setDialogOpen}
        patientId={null}
        onUseExisting={(p) =>
          void navigate({ to: "/patient/$id", params: { id: p.id }, search: { from: "patients" } })
        }
      />
    </AppShell>
  );
}
