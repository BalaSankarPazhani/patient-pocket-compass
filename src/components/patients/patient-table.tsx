import { useEffect, useRef } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { Link, useNavigate } from "@tanstack/react-router";
import { AlertCircle, ChevronRight, Pencil, RotateCw, Users } from "lucide-react";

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
  formatBirthDate,
  isBirthDateEstimated,
  patientAgeText,
  patientDisplayName,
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
  onEdit: (patient: FhirPatient) => void;
}

export function PatientTable({ patients, isLoading, error, searchTerm, onRetry, onEdit }: Props) {
  const navigate = useNavigate();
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
        onEdit={onEdit}
        prefetch={prefetch}
      />
      <div className="hidden sm:block">
        <Table className="text-base">
          <TableHeader>
            <TableRow className="hover:bg-transparent">
              <TableHead className="pl-6">Patient</TableHead>
              <TableHead>Gender</TableHead>
              <TableHead>Date of birth</TableHead>
              <TableHead className="pr-4 text-right">
                <span className="sr-only">Actions</span>
              </TableHead>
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
                    <Skeleton className="h-5 w-16 rounded-full" />
                  </TableCell>
                  <TableCell>
                    <Skeleton className="h-4 w-28" />
                  </TableCell>
                  <TableCell className="pr-4">
                    <Skeleton className="ml-auto h-11 w-36" />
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
                const age = patientAgeText(p);
                return (
                  <TableRow
                    key={p.id ?? `row-${i}`}
                    className={`group animate-in fade-in duration-300 ${p.id ? "cursor-pointer" : ""}`}
                    onClick={(e) => {
                      if (!p.id || (e.target as HTMLElement).closest("a,button")) return;
                      void navigate({
                        to: "/patient/$id",
                        params: { id: p.id },
                        search: { from: "patients" },
                      });
                    }}
                    onPointerEnter={p.id ? () => prefetch.onPointerEnter(p.id!) : undefined}
                    onPointerLeave={p.id ? () => prefetch.onPointerLeave(p.id!) : undefined}
                    onFocus={p.id ? (e) => prefetch.onFocus(p.id!, e.target) : undefined}
                  >
                    <TableCell className="pl-6">
                      <div className="flex items-center gap-3">
                        <PatientAvatar patient={p} />
                        {p.id ? (
                          <Link
                            to="/patient/$id"
                            params={{ id: p.id }}
                            search={{ from: "patients" }}
                            className="font-medium text-foreground underline-offset-4 group-hover:text-primary group-hover:underline focus-visible:underline"
                          >
                            {patientDisplayName(p)}
                          </Link>
                        ) : (
                          <span className="font-medium text-foreground">
                            {patientDisplayName(p)}
                          </span>
                        )}
                      </div>
                    </TableCell>
                    <TableCell>
                      <span className="inline-flex rounded-full border border-border bg-muted px-2.5 py-0.5 text-sm capitalize text-muted-foreground">
                        {p.gender ?? "not set"}
                      </span>
                    </TableCell>
                    <TableCell>
                      <span className="text-foreground">
                        {formatBirthDate(p.birthDate, isBirthDateEstimated(p))}
                      </span>
                      {age !== null && (
                        <span className="ml-2 text-sm text-muted-foreground">{age}y</span>
                      )}
                    </TableCell>
                    <TableCell className="pr-4 text-right">
                      <div className="inline-flex items-center gap-1">
                        <Button
                          variant="outline"
                          className="h-11 px-4"
                          onClick={() => onEdit(p)}
                          disabled={!p.id}
                          aria-label={`Edit ${patientDisplayName(p)}`}
                        >
                          <Pencil /> Edit
                        </Button>
                        {p.id && (
                          // A 44 px touch target for opening the patient. Keyboard and screen-reader
                          // users already have the name link, so this one stays out of the tab order.
                          <Link
                            to="/patient/$id"
                            params={{ id: p.id }}
                            search={{ from: "patients" }}
                            tabIndex={-1}
                            aria-hidden="true"
                            className="inline-flex h-11 w-11 items-center justify-center rounded-md text-muted-foreground hover:bg-accent hover:text-primary"
                          >
                            <ChevronRight className="h-5 w-5 transition-transform group-hover:translate-x-0.5" />
                          </Link>
                        )}
                      </div>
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
          ? "Try a shorter or different name."
          : "Create the first patient to get started."}
      </p>
    </>
  );
}

const SEX_LABEL: Record<string, string> = { male: "Male", female: "Female", other: "Other" };

/** "Female · 52y": sex and age on one line, either part left out when unknown. */
function sexAge(p: FhirPatient): string {
  const age = patientAgeText(p);
  return [SEX_LABEL[p.gender ?? ""], age !== null ? `${age}y` : null].filter(Boolean).join(" · ");
}

/**
 * Below 640 px each patient is a stacked card (photo, name, sex · age, date of birth and a
 * full-width 44 px Edit button), like the queue, so nothing scrolls sideways or gets cut off.
 */
function PatientCards({
  patients,
  isLoading,
  searchTerm,
  onEdit,
  prefetch,
}: {
  patients: FhirPatient[];
  isLoading: boolean;
  searchTerm: string;
  onEdit: (patient: FhirPatient) => void;
  prefetch: ReturnType<typeof usePrefetchOnIntent>;
}) {
  if (isLoading) {
    return (
      <ul className="divide-y divide-border sm:hidden" aria-busy="true">
        {Array.from({ length: 6 }).map((_, i) => (
          <li key={i} className="space-y-3 px-4 py-4">
            <div className="flex items-center gap-3">
              <Skeleton className="h-10 w-10 rounded-full" />
              <div className="space-y-2">
                <Skeleton className="h-4 w-40" />
                <Skeleton className="h-4 w-24" />
              </div>
            </div>
            <Skeleton className="h-11 w-full" />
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
        const name = patientDisplayName(p);
        const details = sexAge(p);
        return (
          <li
            key={p.id ?? `card-${i}`}
            className="space-y-3 px-4 py-4 animate-in fade-in duration-300"
            onPointerEnter={p.id ? () => prefetch.onPointerEnter(p.id!) : undefined}
            onPointerLeave={p.id ? () => prefetch.onPointerLeave(p.id!) : undefined}
            onFocus={p.id ? (e) => prefetch.onFocus(p.id!, e.target) : undefined}
          >
            <div className="flex min-w-0 items-center gap-3">
              <PatientAvatar patient={p} />
              <div className="min-w-0 flex-1">
                {p.id ? (
                  <Link
                    to="/patient/$id"
                    params={{ id: p.id }}
                    search={{ from: "patients" }}
                    className="block break-words text-base font-medium text-foreground underline-offset-4 hover:text-primary hover:underline"
                  >
                    {name}
                  </Link>
                ) : (
                  <span className="block break-words text-base font-medium">{name}</span>
                )}
                {details && <span className="block text-sm text-muted-foreground">{details}</span>}
                <span className="block text-sm text-muted-foreground">
                  Born {formatBirthDate(p.birthDate, isBirthDateEstimated(p))}
                </span>
              </div>
              {p.id && (
                <Link
                  to="/patient/$id"
                  params={{ id: p.id }}
                  search={{ from: "patients" }}
                  tabIndex={-1}
                  aria-hidden="true"
                  className="inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-md text-muted-foreground hover:bg-accent hover:text-primary"
                >
                  <ChevronRight className="h-5 w-5" />
                </Link>
              )}
            </div>
            <Button
              variant="outline"
              className="h-11 w-full"
              onClick={() => onEdit(p)}
              disabled={!p.id}
              aria-label={`Edit ${name}`}
            >
              <Pencil /> Edit
            </Button>
          </li>
        );
      })}
    </ul>
  );
}
