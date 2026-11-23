import { useQuery } from "@tanstack/react-query";

import { SectionError } from "@/components/patient-details/section-state";
import { Skeleton } from "@/components/ui/skeleton";
import { formatFhirDate, toRecentVisitRows } from "@/lib/clinical";
import { recentEncountersQuery } from "@/lib/patient-queries";
import { useClinicName } from "@/lib/visit-queries";
import { cn } from "@/lib/utils";

/** The last five Encounters at any facility, ours in bold: history from elsewhere at a glance. */
export function RecentVisits({ patientId }: { patientId: string }) {
  const query = useQuery(recentEncountersQuery(patientId));
  // Ours: visits whose serviceProvider is this clinic (by its Organization name).
  const { name } = useClinicName();
  const rows = query.data ? toRecentVisitRows(query.data, name ?? "") : null;
  return (
    <section className="overflow-hidden rounded-xl border border-border bg-card shadow-card">
      <h2 className="border-b border-border px-5 py-4 font-display text-xl text-foreground">
        Recent visits
      </h2>
      {query.error ? (
        <div className="p-5">
          <SectionError
            title="Couldn't load recent visits"
            error={query.error}
            onRetry={() => void query.refetch()}
          />
        </div>
      ) : !rows ? (
        <div className="space-y-3 p-5">
          {Array.from({ length: 3 }).map((_, i) => (
            <Skeleton key={i} className="h-10 w-full" />
          ))}
        </div>
      ) : rows.length === 0 ? (
        <p className="px-5 py-8 text-center text-sm text-muted-foreground">No visits on record.</p>
      ) : (
        <ol>
          {rows.map((r) => (
            <li key={r.id} className="border-b border-border px-5 py-3 last:border-b-0">
              <p className="flex items-baseline justify-between gap-3 text-base">
                <span
                  className={cn(
                    "min-w-0",
                    r.ours ? "font-semibold text-foreground" : "text-foreground",
                  )}
                >
                  {r.place}
                </span>
                <span className="shrink-0 whitespace-nowrap text-sm text-muted-foreground">
                  {formatFhirDate(r.date)}
                </span>
              </p>
              <p className="text-sm text-muted-foreground">
                {r.type}
                {r.practitioner && <> · {r.practitioner}</>}
              </p>
            </li>
          ))}
        </ol>
      )}
      <p className="border-t border-border px-5 py-3 text-sm text-muted-foreground">
        Visits at Swasthya only. Records from other facilities appear in their own panel, and only
        with the patient's consent.
      </p>
    </section>
  );
}
