import { useEffect, useRef, useState, type FormEvent } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { AlertCircle, Loader2, Search, UserPlus, X } from "lucide-react";
import { toast } from "sonner";

import { PatientAvatar } from "@/components/patients/patient-avatar";
import { PatientForm } from "@/components/patients/patient-form-dialog";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  availableSlots,
  clinicDate,
  clinicInstant,
  formatClinicDay,
  formatClinicTime,
  isOpenOn,
} from "@/lib/clinic-time";
import { searchPatients } from "@/lib/fhir-client";
import { patientAgeText, patientDisplayName, type FhirPatient } from "@/lib/patient";
import { bookVisit, clinicQuery, useClinicProfile } from "@/lib/visit-queries";
import { REASON_MAX, type VisitType } from "@/lib/visits";
import { cn } from "@/lib/utils";

type PickedPatient = FhirPatient & { id: string };
type FormErrors = {
  patient?: string | undefined;
  reason?: string | undefined;
  slot?: string | undefined;
};

interface Props {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** Clinic-local date the page is showing; a later day opens the dialog on "Later". */
  date?: string;
}

export function BookAppointmentDialog({ open, onOpenChange, date }: Props) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[92vh] overflow-y-auto sm:max-w-xl">
        {/* Content unmounts when the dialog closes, so each open starts fresh. */}
        <BookingForm initialDate={date} onDone={() => onOpenChange(false)} />
      </DialogContent>
    </Dialog>
  );
}

function useDebounced<T>(value: T, delay = 250): T {
  const [debounced, setDebounced] = useState(value);
  useEffect(() => {
    const t = setTimeout(() => setDebounced(value), delay);
    return () => clearTimeout(t);
  }, [value, delay]);
  return debounced;
}

function patientSummary(p: FhirPatient): string {
  const age = patientAgeText(p);
  const sex = p.gender === "male" ? "M" : p.gender === "female" ? "F" : (p.gender ?? "");
  return [age !== null ? `${age}y` : null, sex || null].filter(Boolean).join(" · ");
}

function BookingForm({
  initialDate,
  onDone,
}: {
  initialDate?: string | undefined;
  onDone: () => void;
}) {
  const queryClient = useQueryClient();
  const today = clinicDate();
  const startsLater = Boolean(initialDate && initialDate > today);

  const [patient, setPatient] = useState<PickedPatient | null>(null);
  const [creating, setCreating] = useState(false);
  const [reason, setReason] = useState("");
  const [type, setType] = useState<VisitType>(startsLater ? "routine" : "walk-in");
  const [laterDate, setLaterDate] = useState(startsLater ? initialDate! : today);
  const [slot, setSlot] = useState("");
  const [errors, setErrors] = useState<FormErrors>({});
  const reasonRef = useRef<HTMLInputElement>(null);

  // Warm the clinic lookup (cached for the session) while the user picks a patient.
  useEffect(() => {
    void queryClient.prefetchQuery(clinicQuery);
  }, [queryClient]);

  // The clinic's opening hours come with the clinic profile the shell already loaded.
  const { hours } = useClinicProfile();
  const slots = availableSlots(laterDate, hours);
  const closedThatDay = !isOpenOn(laterDate, hours);
  useEffect(() => {
    if (slot && !slots.includes(slot)) setSlot("");
  }, [slot, slots]);

  const pick = (p: PickedPatient) => {
    setPatient(p);
    setErrors((e) => ({ ...e, patient: undefined }));
    // The next thing to fill in is the reason.
    setTimeout(() => reasonRef.current?.focus(), 0);
  };

  const mutation = useMutation({
    mutationFn: () => {
      if (!patient) throw new Error("Choose a patient.");
      const walkIn = type === "walk-in";
      return bookVisit(queryClient, {
        patient,
        type,
        date: walkIn ? clinicDate() : laterDate,
        start: walkIn ? new Date() : new Date(clinicInstant(laterDate, slot)),
        reason,
      });
    },
    onSuccess: ({ token, appointment }) => {
      const name = patient ? patientDisplayName(patient) : "Patient";
      if (type === "walk-in") {
        toast.success(`Token ${token} · ${name} checked in`);
      } else {
        const start = new Date(appointment.start ?? "");
        toast.success(
          `Token ${token} · ${name} booked for ${formatClinicDay(laterDate)}, ${formatClinicTime(start)}`,
        );
      }
      onDone();
    },
  });

  const onSubmit = (event: FormEvent) => {
    event.preventDefault();
    const next: typeof errors = {};
    if (!patient) next.patient = "Choose a patient.";
    if (!reason.trim()) next.reason = "Enter the reason for the visit.";
    if (type === "routine" && !slot) next.slot = "Choose a time.";
    setErrors(next);
    if (Object.keys(next).length === 0) mutation.mutate();
  };

  if (creating) {
    return (
      <PatientForm
        patient={null}
        onDone={() => setCreating(false)}
        onSaved={(saved) => {
          if (saved?.id) pick(saved as PickedPatient);
        }}
        onUseExisting={(existing) => {
          setCreating(false);
          pick(existing);
        }}
      />
    );
  }

  return (
    <form onSubmit={onSubmit} noValidate className="space-y-6">
      <DialogHeader>
        <p className="eyebrow">POST Appointment{type === "walk-in" ? " + Encounter" : ""}</p>
        <DialogTitle className="font-display text-2xl tracking-tight">Book appointment</DialogTitle>
        <DialogDescription>
          {type === "walk-in"
            ? "A walk-in is checked in as soon as it's saved."
            : "The patient gets a token for the day of the appointment."}
        </DialogDescription>
      </DialogHeader>

      <div className="space-y-2">
        <Label htmlFor="book-patient" className={cn(errors.patient && "text-destructive")}>
          Patient
        </Label>
        {patient ? (
          <div className="flex items-center gap-3 rounded-lg border border-border bg-muted/50 p-3">
            <PatientAvatar patient={patient} />
            <div className="min-w-0 flex-1">
              <p className="truncate text-base font-medium text-foreground">
                {patientDisplayName(patient)}
              </p>
              <p className="text-sm text-muted-foreground">{patientSummary(patient)}</p>
            </div>
            <Button
              type="button"
              variant="ghost"
              className="h-11"
              onClick={() => setPatient(null)}
              aria-label="Choose a different patient"
            >
              <X /> Change
            </Button>
          </div>
        ) : (
          <PatientPicker
            onPick={pick}
            onNew={() => setCreating(true)}
            invalid={Boolean(errors.patient)}
          />
        )}
        {errors.patient && <p className="text-sm text-destructive">{errors.patient}</p>}
      </div>

      <div className="space-y-2">
        <Label htmlFor="book-reason" className={cn(errors.reason && "text-destructive")}>
          Reason for visit
        </Label>
        <Input
          id="book-reason"
          ref={reasonRef}
          value={reason}
          onChange={(e) => {
            setReason(e.target.value);
            if (errors.reason) setErrors((x) => ({ ...x, reason: undefined }));
          }}
          placeholder="e.g. Fever for 3 days"
          maxLength={REASON_MAX}
          autoComplete="off"
          aria-invalid={Boolean(errors.reason)}
          className="h-11 text-base"
        />
        <div className="flex justify-between text-sm">
          <span className="text-destructive">{errors.reason}</span>
          <span className="text-muted-foreground">
            {reason.length}/{REASON_MAX}
          </span>
        </div>
      </div>

      <fieldset className="space-y-3">
        <legend className="text-sm font-medium leading-none">When</legend>
        <div role="radiogroup" className="grid grid-cols-2 gap-2">
          {(
            [
              ["walk-in", "Walk-in now"],
              ["routine", "Later"],
            ] as const
          ).map(([value, label]) => (
            <button
              key={value}
              type="button"
              role="radio"
              aria-checked={type === value}
              onClick={() => setType(value)}
              className={cn(
                "h-11 rounded-md border border-input bg-card text-base font-medium text-foreground transition-colors",
                "hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
                type === value &&
                  "border-primary bg-primary text-primary-foreground hover:bg-primary",
              )}
            >
              {label}
            </button>
          ))}
        </div>

        {type === "routine" && (
          <div className="grid gap-3 sm:grid-cols-2">
            <div className="space-y-1.5">
              <Label htmlFor="book-date">Date</Label>
              <Input
                id="book-date"
                type="date"
                value={laterDate}
                min={today}
                onChange={(e) => e.target.value && setLaterDate(e.target.value)}
                aria-describedby={closedThatDay ? "book-date-closed" : undefined}
                className="h-11 text-base"
              />
              {closedThatDay && (
                <p id="book-date-closed" className="text-sm text-muted-foreground">
                  The clinic is closed on {formatClinicDay(laterDate).split(",")[0]}s.
                </p>
              )}
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="book-time" className={cn(errors.slot && "text-destructive")}>
                Time
              </Label>
              <select
                id="book-time"
                value={slot}
                onChange={(e) => {
                  setSlot(e.target.value);
                  if (errors.slot) setErrors((x) => ({ ...x, slot: undefined }));
                }}
                aria-invalid={Boolean(errors.slot)}
                className="flex h-11 w-full rounded-md border border-input bg-card px-3 text-base focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
              >
                <option value="">
                  {slots.length ? "Choose a time" : closedThatDay ? "Closed" : "No times left"}
                </option>
                {slots.map((t) => (
                  <option key={t} value={t}>
                    {formatClinicTime(new Date(clinicInstant(laterDate, t)))}
                  </option>
                ))}
              </select>
              {errors.slot && <p className="text-sm text-destructive">{errors.slot}</p>}
            </div>
          </div>
        )}
      </fieldset>

      {mutation.isError && (
        <Alert variant="destructive">
          <AlertCircle className="h-4 w-4" />
          <AlertTitle>Couldn't book the appointment</AlertTitle>
          <AlertDescription>{mutation.error.message}</AlertDescription>
        </Alert>
      )}

      <DialogFooter className="gap-2">
        <Button
          type="button"
          variant="ghost"
          className="h-11"
          onClick={onDone}
          disabled={mutation.isPending}
        >
          Cancel
        </Button>
        <Button type="submit" className="h-11 px-5 text-base" disabled={mutation.isPending}>
          {mutation.isPending && <Loader2 className="animate-spin" />}
          {type === "walk-in" ? "Book & check in" : "Book appointment"}
        </Button>
      </DialogFooter>
    </form>
  );
}

function PatientPicker({
  onPick,
  onNew,
  invalid,
}: {
  onPick: (p: PickedPatient) => void;
  onNew: () => void;
  invalid: boolean;
}) {
  const [search, setSearch] = useState("");
  const term = useDebounced(search.trim());
  const query = useQuery({
    queryKey: ["patients", "pick", term],
    queryFn: () => searchPatients({ name: term }),
    enabled: term.length > 0,
    staleTime: 30_000,
  });
  const results = (query.data?.patients ?? []).filter((p): p is PickedPatient => Boolean(p.id));

  return (
    <div className="space-y-2">
      <div className="relative">
        <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
        <Input
          id="book-patient"
          autoFocus
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          placeholder="Search by name…"
          autoComplete="off"
          maxLength={100}
          aria-invalid={invalid}
          className="h-11 pl-9 text-base"
        />
      </div>
      {term && (
        <div
          className="max-h-64 overflow-y-auto rounded-lg border border-border"
          aria-live="polite"
        >
          {query.isPending ? (
            <p className="flex items-center gap-2 p-3 text-sm text-muted-foreground">
              <Loader2 className="h-4 w-4 animate-spin" /> Searching…
            </p>
          ) : query.error ? (
            <p className="p-3 text-sm text-destructive">{query.error.message}</p>
          ) : results.length === 0 ? (
            <p className="p-3 text-sm text-muted-foreground">No patients match “{term}”.</p>
          ) : (
            <ul>
              {results.map((p) => (
                <li key={p.id}>
                  <button
                    type="button"
                    onClick={() => onPick(p)}
                    className="flex min-h-14 w-full items-center gap-3 border-b border-border px-3 py-2 text-left last:border-b-0 hover:bg-muted focus-visible:bg-muted focus-visible:outline-none"
                  >
                    <PatientAvatar patient={p} />
                    <span className="min-w-0 flex-1 truncate text-base font-medium text-foreground">
                      {patientDisplayName(p)}
                    </span>
                    <span className="text-sm text-muted-foreground">{patientSummary(p)}</span>
                  </button>
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
      <Button type="button" variant="outline" className="h-11" onClick={onNew}>
        <UserPlus /> New patient
      </Button>
    </div>
  );
}
