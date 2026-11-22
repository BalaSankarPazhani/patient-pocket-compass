import { useEffect, useMemo, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { AlertCircle, CalendarPlus, Loader2 } from "lucide-react";
import { toast } from "sonner";

import { PatientAvatar } from "@/components/patients/patient-avatar";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { FollowUpSlotPicker, type Slot } from "@/components/visits/follow-up-slot-picker";
import type { Role } from "@/hooks/use-role";
import { TO_BOOK_DAYS, followUpRequest, shortDay, toBookList, windowText } from "@/lib/checkout";
import { clinicDate, clinicInstant, formatClinicTime } from "@/lib/clinic-time";
import { isVersionConflict } from "@/lib/fhir-client";
import { patientDisplayName, type FhirPatient } from "@/lib/patient";
import { clinicQuery, followUpsToBookQuery, useBookFollowUp } from "@/lib/visit-queries";
import { appointmentPatientRef, type FhirAppointment } from "@/lib/visits";

type Proposed = FhirAppointment & { id: string };

/**
 * Follow-ups the doctor asked for that nobody has booked yet ("To book"): those due within the
 * next 14 days or overdue by up to 14 days, soonest first, each with Book for the front desk;
 * older overdue ones behind "Show older (n)". Hidden when there are none of either.
 */
export function FollowUpsToBook({ role, now }: { role: Role; now: Date }) {
  const query = useQuery(followUpsToBookQuery);
  const [booking, setBooking] = useState<Proposed | null>(null);
  const [showOlder, setShowOlder] = useState(false);
  const patients = useMemo(
    () => new Map((query.data?.patients ?? []).map((p) => [p.id, p])),
    [query.data],
  );
  const today = clinicDate(now);
  const list = useMemo(
    () =>
      toBookList(
        (query.data?.appointments ?? []).flatMap((a) => {
          const request = followUpRequest(a);
          return request ? [{ a, request }] : [];
        }),
        today,
      ),
    [query.data, today],
  );
  const rows = showOlder ? [...list.older, ...list.shown] : list.shown;
  const patientOf = (a: FhirAppointment): FhirPatient | null => {
    const id = appointmentPatientRef(a)?.reference?.split("/").pop();
    return (id && patients.get(id)) || null;
  };

  if (!query.data || list.shown.length + list.older.length === 0) return null;
  return (
    <section
      aria-labelledby="to-book"
      className="mt-8 overflow-hidden rounded-xl border border-signal/60 bg-card shadow-card"
    >
      <div className="flex items-center justify-between gap-3 border-b border-border bg-[#fdf3dc] px-4 py-3 sm:px-6">
        <h2 id="to-book" className="font-display text-2xl text-foreground">
          To book
        </h2>
        <span className="text-sm text-muted-foreground">
          {list.shown.length} follow-up{list.shown.length === 1 ? "" : "s"} due within{" "}
          {TO_BOOK_DAYS} days or overdue
        </span>
      </div>
      {list.older.length > 0 && (
        <div className="border-b border-border px-4 py-2 sm:px-6">
          <Button
            variant="ghost"
            className="h-10 px-2 text-sm"
            aria-expanded={showOlder}
            onClick={() => setShowOlder((v) => !v)}
          >
            {showOlder ? "Hide older" : `Show older (${list.older.length})`}
          </Button>
        </div>
      )}
      {list.shown.length === 0 && !showOlder && (
        <p className="px-4 py-3 text-sm text-muted-foreground sm:px-6">
          Nothing due in the next {TO_BOOK_DAYS} days.
        </p>
      )}
      <ul>
        {rows.map(({ a, request }) => {
          const patient = patientOf(a);
          const name = patient
            ? patientDisplayName(patient)
            : (appointmentPatientRef(a)?.display ?? "Patient");
          return (
            <li
              key={a.id}
              className="flex flex-wrap items-center gap-x-4 gap-y-2 border-b border-border px-4 py-3 last:border-b-0 sm:px-6"
            >
              <PatientAvatar patient={patient} />
              <div className="min-w-0 flex-1">
                <p className="truncate text-base font-medium text-foreground">{name}</p>
                <p className="text-sm text-muted-foreground">
                  {request.reason} · {request.when} · {windowText(request)}
                  {request.end < today && (
                    <span className="font-medium text-foreground"> · overdue</span>
                  )}
                </p>
              </div>
              {role === "front-desk" && (
                <Button
                  variant="outline"
                  className="h-11 px-4 text-base"
                  onClick={() => setBooking(a)}
                  aria-label={`Book follow-up for ${name}`}
                >
                  <CalendarPlus /> Book
                </Button>
              )}
            </li>
          );
        })}
      </ul>
      <BookFollowUpDialog
        proposed={booking}
        name={booking ? (patientOf(booking) ? patientDisplayName(patientOf(booking)!) : "") : ""}
        now={now}
        onClose={() => setBooking(null)}
      />
    </section>
  );
}

function BookFollowUpDialog({
  proposed,
  name,
  now,
  onClose,
}: {
  proposed: Proposed | null;
  name: string;
  now: Date;
  onClose: () => void;
}) {
  return (
    <Dialog open={Boolean(proposed)} onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="max-h-[92vh] overflow-y-auto sm:max-w-lg">
        {proposed && (
          <BookFollowUpForm proposed={proposed} name={name} now={now} onDone={onClose} />
        )}
      </DialogContent>
    </Dialog>
  );
}

function BookFollowUpForm({
  proposed,
  name,
  now,
  onDone,
}: {
  proposed: Proposed;
  name: string;
  now: Date;
  onDone: () => void;
}) {
  const request = useMemo(() => followUpRequest(proposed), [proposed]);
  const [slot, setSlot] = useState<Slot | null>(null);
  const book = useBookFollowUp();
  const queryClient = useQueryClient();
  // Warm the clinic lookup (the OPD is added to the booking) so Book is a single request.
  useEffect(() => {
    void queryClient.prefetchQuery(clinicQuery);
  }, [queryClient]);
  const ready = slot && slot.time ? slot : null;
  const error = book.error
    ? isVersionConflict(book.error)
      ? "This follow-up was changed on another device. Close this and try again."
      : book.error.message
    : null;

  return (
    <div className="space-y-5">
      <DialogHeader>
        <p className="eyebrow">PUT Appointment (proposed → booked)</p>
        <DialogTitle className="font-display text-2xl tracking-tight">
          Book follow-up{name ? ` · ${name}` : ""}
        </DialogTitle>
        <DialogDescription className="text-base">
          {request
            ? `${request.reason}, ${request.when}: ${windowText(request)}. The token is given on the day, at check-in.`
            : "This follow-up has no requested window."}
        </DialogDescription>
      </DialogHeader>
      {request && (
        <FollowUpSlotPicker request={request} value={slot} onChange={setSlot} now={now} />
      )}
      {error && (
        <Alert variant="destructive">
          <AlertCircle className="h-4 w-4" />
          <AlertDescription>{error}</AlertDescription>
        </Alert>
      )}
      <DialogFooter className="gap-2 sm:items-center">
        {!ready && (
          <p className="text-sm text-muted-foreground sm:mr-auto">Choose a day and time to book.</p>
        )}
        <Button type="button" variant="ghost" className="h-11" onClick={onDone}>
          Cancel
        </Button>
        <Button
          type="button"
          className="h-11 px-5 text-base"
          disabled={!ready || book.isPending}
          onClick={() =>
            ready &&
            book.mutate(
              { proposed, date: ready.date, time: ready.time },
              {
                onSuccess: () => {
                  toast.success(
                    `Follow-up booked: ${name || "patient"}, ${shortDay(ready.date)} ${formatClinicTime(
                      new Date(clinicInstant(ready.date, ready.time)),
                    )}`,
                  );
                  onDone();
                },
              },
            )
          }
        >
          {book.isPending && <Loader2 className="animate-spin" />}
          Book follow-up
        </Button>
      </DialogFooter>
    </div>
  );
}
