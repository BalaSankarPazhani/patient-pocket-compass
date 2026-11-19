import { useEffect, useState } from "react";
import { createFileRoute } from "@tanstack/react-router";
import { useInfiniteQuery } from "@tanstack/react-query";
import { AlertCircle, Loader2, Plus, Search, X } from "lucide-react";

import { PatientFormDialog } from "@/components/patients/patient-form-dialog";
import { PatientTable } from "@/components/patients/patient-table";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { searchPatients } from "@/lib/fhir-client";
import type { FhirPatient } from "@/lib/patient";

export const Route = createFileRoute("/")({
  head: () => ({
    meta: [
      { title: "Patient Registry — FHIR R4" },
      { name: "description", content: "Search, add and update patients stored on your FHIR R4 server." },
      { property: "og:title", content: "Patient Registry — FHIR R4" },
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
  const [search, setSearch] = useState("");
  const term = useDebouncedValue(search.trim());
  const [dialogOpen, setDialogOpen] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);

  const query = useInfiniteQuery({
    queryKey: ["patients", term],
    queryFn: ({ pageParam }) => searchPatients({ name: term, pageUrl: pageParam }),
    initialPageParam: undefined as string | undefined,
    getNextPageParam: (last) => last.nextUrl ?? undefined,
    retry: false,
    refetchOnWindowFocus: false,
  });

  const patients = query.data?.pages.flatMap((p) => p.patients) ?? [];
  const total = query.data?.pages[0]?.total ?? null;
  const isInitialLoading = query.isPending;

  const openCreate = () => {
    setEditingId(null);
    setDialogOpen(true);
  };
  // The dialog loads its own fresh copy; the list's copy is never used for saving.
  const openEdit = (p: FhirPatient) => {
    setEditingId(p.id ?? null);
    setDialogOpen(true);
  };

  return (
    <div className="min-h-screen bg-ledger">
      <main className="mx-auto max-w-6xl px-4 py-10 sm:px-6 sm:py-14">
        <header className="flex flex-col gap-6 sm:flex-row sm:items-end sm:justify-between">
          <div>
            <p className="eyebrow">FHIR R4 · Patient resource</p>
            <h1 className="mt-2 font-display text-4xl font-semibold tracking-tight text-foreground sm:text-5xl">
              Patient registry
            </h1>
            <p className="mt-2 max-w-xl text-muted-foreground">
              Every record here is read from and saved to your FHIR server.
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
                placeholder="Search by name…"
                aria-label="Search patients by name"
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
            <div className="flex items-center gap-2 font-mono text-xs text-muted-foreground">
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
            onEdit={openEdit}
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

      <PatientFormDialog open={dialogOpen} onOpenChange={setDialogOpen} patientId={editingId} />
    </div>
  );
}
