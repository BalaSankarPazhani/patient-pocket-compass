import { useQuery } from "@tanstack/react-query";

import { SectionError, TruncatedNote } from "@/components/patient-details/section-state";
import { Skeleton } from "@/components/ui/skeleton";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { formatFhirDate, toConditionRows, toMedicationRows, type FhirResource } from "@/lib/clinical";
import { buildConditionsUrl, buildMedicationsUrl, searchAll } from "@/lib/fhir-client";
import { cn } from "@/lib/utils";

function SkeletonRows({ cols }: { cols: number }) {
  return (
    <>
      {Array.from({ length: 4 }).map((_, i) => (
        <TableRow key={i} className="hover:bg-transparent">
          {Array.from({ length: cols }).map((__, j) => (
            <TableCell key={j} className={j === 0 ? "pl-6" : "pr-6"}>
              <Skeleton className={cn("h-4", j === 0 ? "w-56" : "w-24")} />
            </TableCell>
          ))}
        </TableRow>
      ))}
    </>
  );
}

function EmptyRow({ cols, text }: { cols: number; text: string }) {
  return (
    <TableRow className="hover:bg-transparent">
      <TableCell colSpan={cols} className="py-10 text-center text-sm text-muted-foreground">
        {text}
      </TableCell>
    </TableRow>
  );
}

function SectionCard({ title, count, children }: { title: string; count: number | null; children: React.ReactNode }) {
  return (
    <section className="overflow-hidden rounded-xl border border-border bg-card shadow-card">
      <header className="flex items-baseline justify-between border-b border-border px-6 py-4">
        <h2 className="font-display text-xl font-semibold text-foreground">{title}</h2>
        {count !== null && <span className="font-mono text-xs text-muted-foreground">{count} total</span>}
      </header>
      {children}
    </section>
  );
}

export function ConditionsTable({ patientId }: { patientId: string }) {
  const query = useQuery({
    queryKey: ["patients", "detail", patientId, "conditions"],
    queryFn: () => searchAll<FhirResource>(buildConditionsUrl(patientId)),
    retry: false,
    refetchOnWindowFocus: false,
  });
  const rows = query.data ? toConditionRows(query.data.resources) : [];

  return (
    <SectionCard title="Conditions" count={query.data ? rows.length : null}>
      {query.error ? (
        <div className="p-6">
          <SectionError title="Couldn't load conditions" error={query.error} onRetry={() => void query.refetch()} />
        </div>
      ) : (
        <div className="max-h-[28rem] overflow-auto">
          <Table>
            <TableHeader>
              <TableRow className="hover:bg-transparent">
                <TableHead className="pl-6">Condition</TableHead>
                <TableHead className="pr-6">Onset date</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {query.isPending && <SkeletonRows cols={2} />}
              {query.data && rows.length === 0 && <EmptyRow cols={2} text="No conditions recorded." />}
              {rows.map((r) => (
                <TableRow key={r.id}>
                  <TableCell className="pl-6 font-medium text-foreground">{r.name}</TableCell>
                  <TableCell className="whitespace-nowrap pr-6 text-muted-foreground">{formatFhirDate(r.onset)}</TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </div>
      )}
      {query.data?.truncated && <div className="px-6 pb-4"><TruncatedNote /></div>}
    </SectionCard>
  );
}

const STATUS_STYLES: Record<string, string> = {
  active: "border-primary/30 bg-accent text-accent-foreground",
  "on-hold": "border-signal/40 bg-signal/15 text-signal-foreground",
};

export function MedicationsTable({ patientId }: { patientId: string }) {
  const query = useQuery({
    queryKey: ["patients", "detail", patientId, "medications"],
    queryFn: () => searchAll<FhirResource>(buildMedicationsUrl(patientId)),
    retry: false,
    refetchOnWindowFocus: false,
  });
  const rows = query.data ? toMedicationRows(query.data.resources) : [];

  return (
    <SectionCard title="Medications" count={query.data ? rows.length : null}>
      {query.error ? (
        <div className="p-6">
          <SectionError title="Couldn't load medications" error={query.error} onRetry={() => void query.refetch()} />
        </div>
      ) : (
        <div className="max-h-[28rem] overflow-auto">
          <Table>
            <TableHeader>
              <TableRow className="hover:bg-transparent">
                <TableHead className="pl-6">Medication</TableHead>
                <TableHead className="pr-6">Status</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {query.isPending && <SkeletonRows cols={2} />}
              {query.data && rows.length === 0 && <EmptyRow cols={2} text="No medications recorded." />}
              {rows.map((r) => (
                <TableRow key={r.id}>
                  <TableCell className="pl-6 font-medium text-foreground">{r.name}</TableCell>
                  <TableCell className="pr-6">
                    <span
                      className={cn(
                        "inline-flex whitespace-nowrap rounded-full border border-border bg-muted px-2.5 py-0.5 text-xs capitalize text-muted-foreground",
                        STATUS_STYLES[r.status],
                      )}
                    >
                      {r.status.replace(/-/g, " ")}
                    </span>
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </div>
      )}
      {query.data?.truncated && <div className="px-6 pb-4"><TruncatedNote /></div>}
    </SectionCard>
  );
}
