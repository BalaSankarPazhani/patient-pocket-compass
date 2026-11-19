import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { ChevronRight } from "lucide-react";

import { SectionError, TruncatedNote } from "@/components/patient-details/section-state";
import { Label } from "@/components/ui/label";
import { Skeleton } from "@/components/ui/skeleton";
import { Switch } from "@/components/ui/switch";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import {
  formatFhirDate,
  groupConditionRows,
  historyRows,
  toConditionRows,
  toMedicationRows,
  type ConditionRow,
  type FhirResource,
  type MedicationRow,
} from "@/lib/clinical";
import { buildConditionsUrl, buildMedicationsUrl, searchAll } from "@/lib/fhir-client";
import { cn } from "@/lib/utils";

function SkeletonRows({ cols, count = 4 }: { cols: number; count?: number }) {
  return (
    <>
      {Array.from({ length: count }).map((_, i) => (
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

/** A label row that starts a group of rows inside a table body. */
function GroupLabelRow({ cols, children }: { cols: number; children: React.ReactNode }) {
  return (
    <TableRow className="bg-muted/40 hover:bg-muted/40">
      <TableCell colSpan={cols} className="py-2 pl-6 pr-6">
        <span className="eyebrow">{children}</span>
      </TableCell>
    </TableRow>
  );
}

/** A group label row that expands and collapses the rows below it. */
function CollapsibleGroupRow({
  cols,
  label,
  open,
  onToggle,
}: {
  cols: number;
  label: string;
  open: boolean;
  onToggle: () => void;
}) {
  return (
    <TableRow className="bg-muted/40 hover:bg-muted/60">
      <TableCell colSpan={cols} className="p-0">
        <button
          type="button"
          onClick={onToggle}
          aria-expanded={open}
          className="flex w-full items-center gap-1.5 py-2 pl-6 pr-6 text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
        >
          <ChevronRight
            className={cn(
              "h-3.5 w-3.5 text-muted-foreground transition-transform",
              open && "rotate-90",
            )}
          />
          <span className="eyebrow">{label}</span>
        </button>
      </TableCell>
    </TableRow>
  );
}

function SectionCard({
  title,
  activeCount,
  showHistory,
  onShowHistoryChange,
  children,
}: {
  title: string;
  activeCount: number | null;
  showHistory: boolean;
  onShowHistoryChange: (show: boolean) => void;
  children: React.ReactNode;
}) {
  const switchId = `${title.toLowerCase()}-history`;
  return (
    <section className="overflow-hidden rounded-xl border border-border bg-card shadow-card">
      <header className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 border-b border-border px-6 py-4">
        <div className="flex items-baseline gap-3">
          <h2 className="font-display text-xl font-semibold text-foreground">{title}</h2>
          {activeCount !== null && (
            <span className="font-mono text-xs text-muted-foreground">{activeCount} active</span>
          )}
        </div>
        <div className="flex items-center gap-2">
          <Switch id={switchId} checked={showHistory} onCheckedChange={onShowHistoryChange} />
          <Label
            htmlFor={switchId}
            className="cursor-pointer text-xs font-normal text-muted-foreground"
          >
            Show history
          </Label>
        </div>
      </header>
      {children}
    </section>
  );
}

function StatusPill({ status, className }: { status: string; className?: string | undefined }) {
  return (
    <span
      className={cn(
        "inline-flex whitespace-nowrap rounded-full border border-border bg-muted px-2.5 py-0.5 text-xs capitalize text-muted-foreground",
        className,
      )}
    >
      {status.replace(/-/g, " ")}
    </span>
  );
}

/** Loading, error and empty states for the history rows, which come from their own query. */
function HistoryState({
  cols,
  query,
  noun,
}: {
  cols: number;
  query: { isPending: boolean; error: Error | null; refetch: () => unknown };
  noun: string;
}) {
  if (query.error) {
    return (
      <TableRow className="hover:bg-transparent">
        <TableCell colSpan={cols} className="p-6">
          <SectionError
            title={`Couldn't load past ${noun}`}
            error={query.error}
            onRetry={() => void query.refetch()}
          />
        </TableCell>
      </TableRow>
    );
  }
  if (query.isPending) return <SkeletonRows cols={cols} count={2} />;
  return null;
}

function ConditionRows({ rows }: { rows: ConditionRow[] }) {
  return (
    <>
      {rows.map((r) => (
        <TableRow key={r.id}>
          <TableCell className="pl-6 font-medium text-foreground">{r.name}</TableCell>
          <TableCell className="whitespace-nowrap pr-6 text-muted-foreground">
            {formatFhirDate(r.onset)}
          </TableCell>
        </TableRow>
      ))}
    </>
  );
}

export function ConditionsTable({ patientId }: { patientId: string }) {
  const [showHistory, setShowHistory] = useState(false);
  const [findingsOpen, setFindingsOpen] = useState(false);

  const query = useQuery({
    queryKey: ["patients", "detail", patientId, "conditions"],
    queryFn: () => searchAll<FhirResource>(buildConditionsUrl(patientId)),
    retry: false,
    refetchOnWindowFocus: false,
  });
  const historyQuery = useQuery({
    queryKey: ["patients", "detail", patientId, "conditions", "all"],
    queryFn: () => searchAll<FhirResource>(buildConditionsUrl(patientId, { includeHistory: true })),
    enabled: showHistory,
    retry: false,
    refetchOnWindowFocus: false,
  });

  const rows = query.data ? toConditionRows(query.data.resources) : [];
  const { diagnoses, findings } = groupConditionRows(rows);
  const past =
    query.data && historyQuery.data
      ? historyRows(toConditionRows(historyQuery.data.resources), rows)
      : [];

  return (
    <SectionCard
      title="Conditions"
      activeCount={query.data ? rows.length : null}
      showHistory={showHistory}
      onShowHistoryChange={setShowHistory}
    >
      {query.error ? (
        <div className="p-6">
          <SectionError
            title="Couldn't load conditions"
            error={query.error}
            onRetry={() => void query.refetch()}
          />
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
              {query.data && rows.length === 0 && (
                <EmptyRow cols={2} text="No active conditions recorded." />
              )}
              {findings.length > 0 && diagnoses.length > 0 && (
                <GroupLabelRow cols={2}>Diagnoses ({diagnoses.length})</GroupLabelRow>
              )}
              <ConditionRows rows={diagnoses} />
              {findings.length > 0 && (
                <CollapsibleGroupRow
                  cols={2}
                  label={`Social & other findings (${findings.length})`}
                  open={findingsOpen}
                  onToggle={() => setFindingsOpen((o) => !o)}
                />
              )}
              {findingsOpen && <ConditionRows rows={findings} />}

              {showHistory && (
                <>
                  <GroupLabelRow cols={2}>
                    History{historyQuery.data && query.data ? ` (${past.length})` : ""}
                  </GroupLabelRow>
                  <HistoryState cols={2} query={historyQuery} noun="conditions" />
                  {historyQuery.data && query.data && past.length === 0 && (
                    <EmptyRow cols={2} text="No past conditions recorded." />
                  )}
                  {past.map((r) => (
                    <TableRow key={r.id} className="text-muted-foreground">
                      <TableCell className="pl-6">
                        <span className="mr-2">{r.name}</span>
                        <StatusPill status={r.clinicalStatus ?? "unknown"} />
                      </TableCell>
                      <TableCell className="whitespace-nowrap pr-6">
                        {formatFhirDate(r.onset)}
                      </TableCell>
                    </TableRow>
                  ))}
                </>
              )}
            </TableBody>
          </Table>
        </div>
      )}
      {(query.data?.truncated || (showHistory && historyQuery.data?.truncated)) && (
        <div className="px-6 pb-4">
          <TruncatedNote />
        </div>
      )}
    </SectionCard>
  );
}

const STATUS_STYLES: Record<string, string> = {
  active: "border-primary/30 bg-accent text-accent-foreground",
  "on-hold": "border-signal/40 bg-signal/15 text-signal-foreground",
};

function MedicationRows({ rows, muted = false }: { rows: MedicationRow[]; muted?: boolean }) {
  return (
    <>
      {rows.map((r) => (
        <TableRow key={r.id} className={cn(muted && "text-muted-foreground")}>
          <TableCell className={cn("pl-6", !muted && "font-medium text-foreground")}>
            {r.name}
          </TableCell>
          <TableCell className="pr-6">
            <StatusPill status={r.status} className={muted ? undefined : STATUS_STYLES[r.status]} />
          </TableCell>
        </TableRow>
      ))}
    </>
  );
}

export function MedicationsTable({ patientId }: { patientId: string }) {
  const [showHistory, setShowHistory] = useState(false);

  const query = useQuery({
    queryKey: ["patients", "detail", patientId, "medications"],
    queryFn: () => searchAll<FhirResource>(buildMedicationsUrl(patientId)),
    retry: false,
    refetchOnWindowFocus: false,
  });
  const historyQuery = useQuery({
    queryKey: ["patients", "detail", patientId, "medications", "all"],
    queryFn: () =>
      searchAll<FhirResource>(buildMedicationsUrl(patientId, { includeHistory: true })),
    enabled: showHistory,
    retry: false,
    refetchOnWindowFocus: false,
  });

  const rows = query.data ? toMedicationRows(query.data.resources) : [];
  const past =
    query.data && historyQuery.data
      ? historyRows(toMedicationRows(historyQuery.data.resources), rows)
      : [];

  return (
    <SectionCard
      title="Medications"
      activeCount={query.data ? rows.length : null}
      showHistory={showHistory}
      onShowHistoryChange={setShowHistory}
    >
      {query.error ? (
        <div className="p-6">
          <SectionError
            title="Couldn't load medications"
            error={query.error}
            onRetry={() => void query.refetch()}
          />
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
              {query.data && rows.length === 0 && (
                <EmptyRow cols={2} text="No active medications recorded." />
              )}
              <MedicationRows rows={rows} />

              {showHistory && (
                <>
                  <GroupLabelRow cols={2}>
                    History{historyQuery.data && query.data ? ` (${past.length})` : ""}
                  </GroupLabelRow>
                  <HistoryState cols={2} query={historyQuery} noun="medications" />
                  {historyQuery.data && query.data && past.length === 0 && (
                    <EmptyRow cols={2} text="No past medications recorded." />
                  )}
                  <MedicationRows rows={past} muted />
                </>
              )}
            </TableBody>
          </Table>
        </div>
      )}
      {(query.data?.truncated || (showHistory && historyQuery.data?.truncated)) && (
        <div className="px-6 pb-4">
          <TruncatedNote />
        </div>
      )}
    </SectionCard>
  );
}
