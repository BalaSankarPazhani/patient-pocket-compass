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
import { birthAndAgeText, patientDisplayName, patientMrn, type FhirPatient } from "@/lib/patient";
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
}

const SEX_LABEL: Record<string, string> = { male: "Male", female: "Female", other: "Other" };
const sexLabel = (p: FhirPatient) =>
  SEX_LABEL[p.gender ?? ""] ?? (p.gender === "unknown" ? "Unknown" : "—");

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
 * The patient register: Patient (photo or initials, name) · MRN · Gender · Date of birth (with
 * age). The whole row opens the patient; editing is on the patient's page.
 */
export function PatientTable({ patients, isLoading, error, searchTerm, onRetry }: Props) {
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
      />
      <div className="hidden sm:block">
        <Table className="text-base">
          <TableHeader>
            <TableRow className="hover:bg-transparent">
              <TableHead className="pl-6">Patient</TableHead>
              <TableHead>MRN</TableHead>
              <TableHead>Gender</TableHead>
              <TableHead className="pr-6">Date of birth</TableHead>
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
                return (
                  <TableRow
                    key={p.id ?? `row-${i}`}
                    className="group relative animate-in fade-in duration-300"
                    onPointerEnter={p.id ? () => prefetch.onPointerEnter(p.id!) : undefined}
                    onPointerLeave={p.id ? () => prefetch.onPointerLeave(p.id!) : undefined}
                    onFocus={p.id ? (e) => prefetch.onFocus(p.id!, e.target) : undefined}
                  >
                    <TableCell className="pl-6">
                      <div className="flex items-center gap-3">
                        <PatientAvatar patient={p} />
                        <PatientLink
                          patient={p}
                          className="font-medium text-foreground group-hover:text-primary group-hover:underline"
                        />
                      </div>
                    </TableCell>
                    <TableCell className="tabular-nums text-muted-foreground">
                      {mrn ?? "—"}
                    </TableCell>
                    <TableCell className="text-foreground">{sexLabel(p)}</TableCell>
                    <TableCell className="pr-6 text-foreground">{birthAndAgeText(p)}</TableCell>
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
          ? "Try a different name, or the full MRN (e.g. SWC-0412)."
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
}: {
  patients: FhirPatient[];
  isLoading: boolean;
  searchTerm: string;
  prefetch: ReturnType<typeof usePrefetchOnIntent>;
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
        const details = [patientMrn(p), SEX_LABEL[p.gender ?? ""]].filter(Boolean).join(" · ");
        return (
          <li
            key={p.id ?? `card-${i}`}
            className="group relative flex min-w-0 items-center gap-3 px-4 py-4 animate-in fade-in duration-300"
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
              {details && <span className="block text-sm text-muted-foreground">{details}</span>}
              <span className="block text-sm text-muted-foreground">Born {birthAndAgeText(p)}</span>
            </div>
          </li>
        );
      })}
    </ul>
  );
}
