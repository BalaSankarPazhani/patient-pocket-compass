import { useEffect, useRef } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { AlertCircle, RotateCw, Users } from "lucide-react";

import { PatientAvatar } from "@/components/patients/patient-avatar";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import {
  formatMobile,
  lastVisitText,
  patientDisplayName,
  patientMobile,
  patientMrn,
  sexAgeText,
  type FhirPatient,
} from "@/lib/patient";
import { useRole } from "@/hooks/use-role";
import { prefetchPatientDetails } from "@/lib/patient-queries";

/** How long the pointer must rest on a row before its details are prefetched. */
const PREFETCH_DWELL_MS = 150;

/** True when focus arrived by keyboard (Tab), not by a mouse click. */
function isKeyboardFocus(el: EventTarget): boolean {
  try {
    return el instanceof Element && el.matches(":focus-visible");
  } catch {
    return false;
  }
}

/**
 * Prefetches a row's details page on intent: after the pointer rests on the row, or at once
 * on keyboard focus. Only one row is ever pending; entering another row cancels it.
 */
function usePrefetchOnIntent() {
  const queryClient = useQueryClient();
  const role = useRole();
  const pending = useRef<{ id: string; timer: ReturnType<typeof setTimeout> } | null>(null);

  const cancel = () => {
    if (pending.current) clearTimeout(pending.current.timer);
    pending.current = null;
  };
  useEffect(() => {
    const ref = pending;
    return () => {
      if (ref.current) clearTimeout(ref.current.timer);
    };
  }, []);

  return {
    onPointerEnter: (id: string) => {
      cancel();
      const timer = setTimeout(() => {
        pending.current = null;
        prefetchPatientDetails(queryClient, id, role);
      }, PREFETCH_DWELL_MS);
      pending.current = { id, timer };
    },
    onPointerLeave: (id: string) => {
      if (pending.current?.id === id) cancel();
    },
    onFocus: (id: string, target: EventTarget) => {
      if (!isKeyboardFocus(target)) return;
      cancel();
      prefetchPatientDetails(queryClient, id, role);
    },
  };
}

interface Props {
  patients: FhirPatient[];
  isLoading: boolean;
  error: Error | null;
  searchTerm: string;
  onRetry: () => void;
  /** Last visit per patient id: a date, null for none; absent while unknown (spec 12 A6). */
  lastVisits: Map<string, string | null>;
  /** The desk's patients with a follow-up to call about; null for the doctor. */
  followUpDue: Set<string> | null;
  today: string;
}

/** The row's last visit: "12 Nov", "—" for none, empty while it loads. */
function LastVisit({
  id,
  rows,
  today,
}: {
  id?: string | undefined;
  rows: Map<string, string | null>;
  today: string;
}) {
  if (!id || !rows.has(id)) return <span className="text-muted-foreground" aria-label="Loading" />;
  return <>{lastVisitText(rows.get(id), today)}</>;
}

function FollowUpDue() {
  return (
    <span className="ml-2 inline-flex items-center rounded-full bg-amber-100 px-2 py-0.5 text-xs font-medium text-amber-900">
      Follow-up due
    </span>
  );
}

/**
 * The patient's name as a link stretched over its whole row or card (spec 09c E): one real link
 * per patient, so click anywhere, keyboard, middle-click and open-in-new-tab all work.
 */
function PatientLink({ patient, className }: { patient: FhirPatient; className: string }) {
  const name = patientDisplayName(patient);
  if (!patient.id) return <span className={className}>{name}</span>;
  return (
    <Link
      to="/patient/$id"
      params={{ id: patient.id }}
      search={{ from: "patients" }}
      className={`${className} underline-offset-4 after:absolute after:inset-0 after:content-[''] focus-visible:outline-none focus-visible:after:rounded-md focus-visible:after:ring-2 focus-visible:after:ring-inset focus-visible:after:ring-ring`}
    >
      {name}
    </Link>
  );
}

/**
 * The patient register (spec 12 A6): Patient (photo, name, MRN underneath) · Sex · age · Mobile ·
 * Last visit; the desk also sees "Follow-up due". The whole row opens the patient; editing is on
 * the patient's page.
 */
export function PatientTable({
  patients,
  isLoading,
  error,
  searchTerm,
  onRetry,
  lastVisits,
  followUpDue,
  today,
}: Props) {
  const prefetch = usePrefetchOnIntent();
  if (error && patients.length === 0) {
    return (
      <div className="p-6">
        <Alert variant="destructive">
          <AlertCircle className="h-4 w-4" />
          <AlertTitle>Couldn't load patients</AlertTitle>
          <AlertDescription className="space-y-3">
            <p>{error.message}</p>
            <Button size="sm" variant="outline" onClick={onRetry}>
              <RotateCw /> Try again
            </Button>
          </AlertDescription>
        </Alert>
      </div>
    );
  }

  return (
    <>
      <PatientCards
        patients={patients}
        isLoading={isLoading}
        searchTerm={searchTerm}
        prefetch={prefetch}
        lastVisits={lastVisits}
        followUpDue={followUpDue}
        today={today}
      />
      <div className="hidden sm:block">
        <Table className="text-base">
          <TableHeader>
            <TableRow className="hover:bg-transparent">
              <TableHead className="pl-6">Patient</TableHead>
              <TableHead>Sex · age</TableHead>
              <TableHead>Mobile</TableHead>
              <TableHead className="pr-6">Last visit</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {isLoading &&
              Array.from({ length: 6 }).map((_, i) => (
                <TableRow key={`s${i}`} className="hover:bg-transparent">
                  <TableCell className="pl-6">
                    <div className="flex items-center gap-3">
                      <Skeleton className="h-10 w-10 rounded-full" />
                      <Skeleton className="h-4 w-40" />
                    </div>
                  </TableCell>
                  <TableCell>
                    <Skeleton className="h-4 w-20" />
                  </TableCell>
                  <TableCell>
                    <Skeleton className="h-4 w-14" />
                  </TableCell>
                  <TableCell className="pr-6">
                    <Skeleton className="h-4 w-36" />
                  </TableCell>
                </TableRow>
              ))}

            {!isLoading && patients.length === 0 && (
              <TableRow className="hover:bg-transparent">
                <TableCell colSpan={4} className="py-16 text-center">
                  <EmptyState searchTerm={searchTerm} />
                </TableCell>
              </TableRow>
            )}

            {!isLoading &&
              patients.map((p, i) => {
                const mrn = patientMrn(p);
                const mobile = patientMobile(p);
                return (
                  <TableRow
                    key={p.id ?? `row-${i}`}
                    className="group relative"
                    onPointerEnter={p.id ? () => prefetch.onPointerEnter(p.id!) : undefined}
                    onPointerLeave={p.id ? () => prefetch.onPointerLeave(p.id!) : undefined}
                    onFocus={p.id ? (e) => prefetch.onFocus(p.id!, e.target) : undefined}
                  >
                    <TableCell className="pl-6">
                      <div className="flex items-center gap-3">
                        <PatientAvatar patient={p} />
                        <div className="min-w-0">
                          <PatientLink
                            patient={p}
                            className="font-medium text-foreground group-hover:text-primary group-hover:underline"
                          />
                          <span className="block text-sm tabular-nums text-muted-foreground">
                            {mrn ?? "No MRN"}
                            {p.id && followUpDue?.has(p.id) && <FollowUpDue />}
                          </span>
                        </div>
                      </div>
                    </TableCell>
                    <TableCell className="whitespace-nowrap text-foreground">
                      {sexAgeText(p, today)}
                    </TableCell>
                    <TableCell className="whitespace-nowrap tabular-nums text-foreground">
                      {mobile ? formatMobile(mobile) : "—"}
                    </TableCell>
                    <TableCell className="whitespace-nowrap pr-6 text-foreground">
                      <LastVisit id={p.id} rows={lastVisits} today={today} />
                    </TableCell>
                  </TableRow>
                );
              })}
          </TableBody>
        </Table>
      </div>
    </>
  );
}

function EmptyState({ searchTerm }: { searchTerm: string }) {
  return (
    <>
      <Users className="mx-auto mb-3 h-8 w-8 text-muted-foreground" />
      <p className="font-display text-lg text-foreground">
        {searchTerm ? `No patients match “${searchTerm}”` : "No patients yet"}
      </p>
      <p className="mt-1 text-sm text-muted-foreground">
        {searchTerm
          ? "Try a different name, the full MRN (e.g. SWC-0412) or the mobile number (all 10 digits, or the last 4 or more)."
          : "Create the first patient to get started."}
      </p>
    </>
  );
}

/** Below 640 px each patient is a stacked card, like the queue; the whole card opens the patient. */
function PatientCards({
  patients,
  isLoading,
  searchTerm,
  prefetch,
  lastVisits,
  followUpDue,
  today,
}: {
  patients: FhirPatient[];
  isLoading: boolean;
  searchTerm: string;
  prefetch: ReturnType<typeof usePrefetchOnIntent>;
  lastVisits: Map<string, string | null>;
  followUpDue: Set<string> | null;
  today: string;
}) {
  if (isLoading) {
    return (
      <ul className="divide-y divide-border sm:hidden" aria-busy="true">
        {Array.from({ length: 6 }).map((_, i) => (
          <li key={i} className="flex items-center gap-3 px-4 py-4">
            <Skeleton className="h-10 w-10 rounded-full" />
            <div className="space-y-2">
              <Skeleton className="h-4 w-40" />
              <Skeleton className="h-4 w-24" />
            </div>
          </li>
        ))}
      </ul>
    );
  }
  if (patients.length === 0) {
    return (
      <div className="px-4 py-16 text-center sm:hidden">
        <EmptyState searchTerm={searchTerm} />
      </div>
    );
  }
  return (
    <ul className="divide-y divide-border sm:hidden">
      {patients.map((p, i) => {
        return (
          <li
            key={p.id ?? `card-${i}`}
            className="group relative flex min-w-0 items-center gap-3 px-4 py-4"
            onPointerEnter={p.id ? () => prefetch.onPointerEnter(p.id!) : undefined}
            onPointerLeave={p.id ? () => prefetch.onPointerLeave(p.id!) : undefined}
            onFocus={p.id ? (e) => prefetch.onFocus(p.id!, e.target) : undefined}
          >
            <PatientAvatar patient={p} />
            <div className="min-w-0 flex-1">
              <PatientLink
                patient={p}
                className="block break-words text-base font-medium text-foreground group-hover:text-primary group-hover:underline"
              />
              {/* On phones: name, sex · age and last visit (spec 12 A6). */}
              <span className="block text-sm text-muted-foreground">
                {sexAgeText(p, today)} · Last visit{" "}
                <LastVisit id={p.id} rows={lastVisits} today={today} />
                {p.id && followUpDue?.has(p.id) && <FollowUpDue />}
              </span>
            </div>
          </li>
        );
      })}
    </ul>
  );
}
