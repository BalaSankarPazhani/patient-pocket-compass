import { useEffect, useMemo, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { AlertCircle, ChevronDown, Loader2 } from "lucide-react";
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
import { useToBookOpen } from "@/hooks/use-to-book-open";
import { TO_BOOK_DAYS, followUpRequest, shortDay, toBookList, windowText } from "@/lib/checkout";
import { clinicDate, clinicInstant, formatClinicTime } from "@/lib/clinic-time";
import { isVersionConflict } from "@/lib/fhir-client";
import { patientDisplayName, type FhirPatient } from "@/lib/patient";
import { clinicQuery, followUpsToBookQuery, useBookFollowUp } from "@/lib/visit-queries";
import { appointmentPatientRef, type FhirAppointment } from "@/lib/visits";

export type Proposed = FhirAppointment & { id: string };

/**
 * The doctor's view of follow-ups nobody has booked yet ("To book"): those due within the next 14
 * days or overdue by up to 14 days, soonest first; older overdue ones behind "Show older (n)" and
 * those due later behind "Later (n)". The front desk gets FollowUpCalls instead. Starts collapsed
 * to a one-line summary (spec 09c C), so the day's appointments come first; open/closed is
 * remembered per device. Hidden when there are none at all.
 */
export function FollowUpsToBook({ now }: { now: Date }) {
  const query = useQuery(followUpsToBookQuery);
  const [showOlder, setShowOlder] = useState(false);
  const [showLater, setShowLater] = useState(false);
  const [open, setOpen] = useToBookOpen();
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
  const rows = [...(showOlder ? list.older : []), ...list.shown, ...(showLater ? list.later : [])];
  const patientOf = (a: FhirAppointment): FhirPatient | null => {
    const id = appointmentPatientRef(a)?.reference?.split("/").pop();
    return (id && patients.get(id)) || null;
  };

  if (!query.data || list.shown.length + list.older.length + list.later.length === 0) return null;
  const overdue = list.shown.filter((r) => r.request.end < today).length;
  return (
    <section
      aria-labelledby="to-book"
      className="mt-8 overflow-hidden rounded-xl border border-signal/60 bg-card shadow-card"
    >
      <h2 id="to-book" className="bg-[#fdf3dc]">
        <button
          type="button"
          aria-expanded={open}
          aria-controls="to-book-list"
          onClick={() => setOpen(!open)}
          className="flex min-h-14 w-full items-center gap-3 px-4 py-3 text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring sm:px-6"
        >
          <span className="min-w-0 flex-1 text-base text-foreground">
            <span className="font-display text-2xl">Follow-ups to book</span>
            <span className="sr-only">: </span>
            <span className="ml-2 inline-block text-sm text-muted-foreground">
              <span className="font-medium text-foreground">{overdue} overdue</span>,{" "}
              {list.shown.length - overdue} due soon
            </span>
          </span>
          <ChevronDown
            aria-hidden
            className={`h-5 w-5 shrink-0 text-muted-foreground transition-transform ${open ? "rotate-180" : ""}`}
          />
        </button>
      </h2>
      <div id="to-book-list" hidden={!open} className="border-t border-border">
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
        {list.shown.length === 0 && !showOlder && !showLater && (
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
              </li>
            );
          })}
        </ul>
        {list.later.length > 0 && (
          <div className="border-t border-border px-4 py-2 sm:px-6">
            <Button
              variant="ghost"
              className="h-10 px-2 text-sm"
              aria-expanded={showLater}
              onClick={() => setShowLater((v) => !v)}
            >
              {showLater ? "Hide later" : `Later (${list.later.length})`}
            </Button>
          </div>
        )}
      </div>
    </section>
  );
}

export function BookFollowUpDialog({
  proposed,
  supersede,
  name,
  now,
  onClose,
}: {
  proposed: Proposed | null;
  /** The patient's older open follow-ups, closed as superseded when this one is booked. */
  supersede?: Proposed[];
  name: string;
  now: Date;
  onClose: () => void;
}) {
  return (
    <Dialog open={Boolean(proposed)} onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="max-h-[92vh] overflow-y-auto sm:max-w-lg">
        {proposed && (
          <BookFollowUpForm
            proposed={proposed}
            supersede={supersede ?? []}
            name={name}
            now={now}
            onDone={onClose}
          />
        )}
      </DialogContent>
    </Dialog>
  );
}

function BookFollowUpForm({
  proposed,
  supersede,
  name,
  now,
  onDone,
}: {
  proposed: Proposed;
  supersede: Proposed[];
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
        <DialogTitle className="font-display text-2xl tracking-tight">
          Book follow-up{name ? ` · ${name}` : ""}
        </DialogTitle>
        <DialogDescription className="text-base">
          {request
            ? `${request.reason}, ${
                request.end < clinicDate(now)
                  ? `was due by ${shortDay(request.end)}`
                  : `${request.when}: ${windowText(request)}`
              }. The token is given on the day, at check-in.${
                supersede.length
                  ? ` This also closes the patient's older ${
                      supersede.length > 1 ? `${supersede.length} follow-ups` : "follow-up"
                    }.`
                  : ""
              }`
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
              { proposed, supersede, date: ready.date, time: ready.time },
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
