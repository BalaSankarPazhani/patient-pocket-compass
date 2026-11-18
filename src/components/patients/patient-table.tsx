import { Link, useNavigate } from "@tanstack/react-router";
import { AlertCircle, ChevronRight, Pencil, RotateCw, Users } from "lucide-react";

import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import {
  ageInYears,
  formatBirthDate,
  patientDisplayName,
  patientInitials,
  type FhirPatient,
} from "@/lib/patient";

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
    <Table>
      <TableHeader>
        <TableRow className="hover:bg-transparent">
          <TableHead className="pl-6">Patient</TableHead>
          <TableHead>Gender</TableHead>
          <TableHead>Date of birth</TableHead>
          <TableHead className="hidden md:table-cell">FHIR id</TableHead>
          <TableHead className="pr-6 text-right">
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
                  <Skeleton className="h-9 w-9 rounded-full" />
                  <Skeleton className="h-4 w-40" />
                </div>
              </TableCell>
              <TableCell><Skeleton className="h-5 w-16 rounded-full" /></TableCell>
              <TableCell><Skeleton className="h-4 w-28" /></TableCell>
              <TableCell className="hidden md:table-cell"><Skeleton className="h-4 w-24" /></TableCell>
              <TableCell className="pr-6"><Skeleton className="ml-auto h-8 w-16" /></TableCell>
            </TableRow>
          ))}

        {!isLoading && patients.length === 0 && (
          <TableRow className="hover:bg-transparent">
            <TableCell colSpan={5} className="py-16 text-center">
              <Users className="mx-auto mb-3 h-8 w-8 text-muted-foreground" />
              <p className="font-display text-lg text-foreground">
                {searchTerm ? `No patients match “${searchTerm}”` : "No patients yet"}
              </p>
              <p className="mt-1 text-sm text-muted-foreground">
                {searchTerm ? "Try a shorter or different name." : "Create the first patient to get started."}
              </p>
            </TableCell>
          </TableRow>
        )}

        {!isLoading &&
          patients.map((p, i) => {
            const age = ageInYears(p.birthDate);
            return (
              <TableRow
                key={p.id ?? `row-${i}`}
                className={`group animate-in fade-in duration-300 ${p.id ? "cursor-pointer" : ""}`}
                onClick={(e) => {
                  if (!p.id || (e.target as HTMLElement).closest("a,button")) return;
                  void navigate({ to: "/patient/$id", params: { id: p.id } });
                }}
              >
                <TableCell className="pl-6">
                  <div className="flex items-center gap-3">
                    <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-accent font-mono text-xs font-medium text-accent-foreground">
                      {patientInitials(p)}
                    </span>
                    {p.id ? (
                      <Link
                        to="/patient/$id"
                        params={{ id: p.id }}
                        className="font-medium text-foreground underline-offset-4 group-hover:text-primary group-hover:underline focus-visible:underline"
                      >
                        {patientDisplayName(p)}
                      </Link>
                    ) : (
                      <span className="font-medium text-foreground">{patientDisplayName(p)}</span>
                    )}
                  </div>
                </TableCell>
                <TableCell>
                  <span className="inline-flex rounded-full border border-border bg-muted px-2.5 py-0.5 text-xs capitalize text-muted-foreground">
                    {p.gender ?? "not set"}
                  </span>
                </TableCell>
                <TableCell>
                  <span className="text-foreground">{formatBirthDate(p.birthDate)}</span>
                  {age !== null && <span className="ml-2 font-mono text-xs text-muted-foreground">{age}y</span>}
                </TableCell>
                <TableCell className="hidden max-w-[12rem] truncate font-mono text-xs text-muted-foreground md:table-cell">
                  {p.id ?? "—"}
                </TableCell>
                <TableCell className="pr-6 text-right">
                  <Button
                    size="sm"
                    variant="outline"
                    onClick={() => onEdit(p)}
                    disabled={!p.id}
                    aria-label={`Edit ${patientDisplayName(p)}`}
                  >
                    <Pencil /> Edit
                  </Button>
                  {p.id && (
                    <ChevronRight className="ml-2 inline h-4 w-4 text-muted-foreground transition-transform group-hover:translate-x-0.5 group-hover:text-primary" />
                  )}
                </TableCell>
              </TableRow>
            );
          })}
      </TableBody>
    </Table>
  );
}
