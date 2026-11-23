import { useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { CalendarPlus, Loader2, Phone, PhoneMissed, X } from "lucide-react";
import { toast } from "sonner";

import { PatientAvatar } from "@/components/patients/patient-avatar";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { Button } from "@/components/ui/button";
import { BookFollowUpDialog, type Proposed } from "@/components/visits/follow-ups-to-book";
import {
  TO_BOOK_DAYS,
  callList,
  dueText,
  followUpRequest,
  followUpsText,
  groupByPatient,
  lastCallText,
  type CallOutcome,
  type FollowUpRequest,
} from "@/lib/checkout";
import { clinicDate } from "@/lib/clinic-time";
import { isVersionConflict } from "@/lib/fhir-client";
import {
  formatMobile,
  patientDisplayName,
  patientMobile,
  patientMrn,
  type FhirPatient,
} from "@/lib/patient";
import { followUpsToBookQuery, useRecordFollowUpCall } from "@/lib/visit-queries";
import { appointmentPatientRef, type FhirAppointment } from "@/lib/visits";

interface CallRow {
  a: Proposed;
  request: FollowUpRequest;
}

/** One patient's row: the newest follow-up, and the patient's older open ones (spec 10a). */
type CallGroup = CallRow & { older: CallRow[] };

/**
 * The front desk's follow-up calls on Appointments (spec 09c B): the doctor's proposed follow-ups,
 * overdue first (longest overdue first), then those due within 14 days. Each row gives the patient,
 * the reason, the window, the full mobile number to call, and Book · No answer · Declined. Overdue
 * by more than 60 days behind "Show older (n)"; due more than 14 days ahead behind "Later (n)".
 */
export function FollowUpCalls({ now }: { now: Date }) {
  const query = useQuery(followUpsToBookQuery);
  const record = useRecordFollowUpCall();
  const [booking, setBooking] = useState<CallGroup | null>(null);
  const [declining, setDeclining] = useState<CallGroup | null>(null);
  const [showOlder, setShowOlder] = useState(false);
  const [showLater, setShowLater] = useState(false);
  const patients = useMemo(
    () => new Map((query.data?.patients ?? []).map((p) => [p.id, p])),
    [query.data],
  );
  const today = clinicDate(now);
  const list = useMemo(
    () =>
      callList<CallGroup>(
        groupByPatient<CallRow>(
          (query.data?.appointments ?? []).flatMap((a) => {
            const request = followUpRequest(a);
            return request ? [{ a, request }] : [];
          }),
          ({ a }) => appointmentPatientRef(a)?.reference ?? a.id,
        ),
        today,
      ),
    [query.data, today],
  );
  const patientOf = (a: FhirAppointment): FhirPatient | null => {
    const id = appointmentPatientRef(a)?.reference?.split("/").pop();
    return (id && patients.get(id)) || null;
  };
  const nameOf = (a: FhirAppointment) => {
    const patient = patientOf(a);
    return patient ? patientDisplayName(patient) : (appointmentPatientRef(a)?.display ?? "Patient");
  };

  const save = (g: CallGroup, outcome: CallOutcome) =>
    record.mutate(
      { proposed: g.a, older: g.older.map((o) => o.a), outcome },
      {
        onSuccess: () =>
          toast.success(
            outcome === "declined"
              ? `${nameOf(g.a)}: ${g.older.length ? "follow-ups" : "follow-up"} declined`
              : `${nameOf(g.a)}: no answer, noted`,
          ),
        onError: (error) =>
          toast.error(
            isVersionConflict(error)
              ? "This follow-up was changed on another device. The list has been refreshed."
              : error.message,
          ),
      },
    );

  if (!query.data) return null;
  const overdue = list.shown.filter((r) => r.request.end < today).length;
  const rows = [...(showOlder ? list.older : []), ...list.shown, ...(showLater ? list.later : [])];

  return (
    <section
      aria-labelledby="follow-up-calls"
      className="mt-8 overflow-hidden rounded-xl border border-signal/60 bg-card shadow-card"
    >
      <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1 border-b border-border bg-[#fdf3dc] px-4 py-3 sm:px-6">
        <h2 id="follow-up-calls" className="font-display text-2xl text-foreground">
          Follow-up calls
        </h2>
        <span className="text-sm text-muted-foreground">
          {overdue} overdue · {list.shown.length - overdue} due within {TO_BOOK_DAYS} days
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
      {rows.length === 0 && (
        <p className="px-4 py-3 text-sm text-muted-foreground sm:px-6">
          No follow-ups to call about in the next {TO_BOOK_DAYS} days.
        </p>
      )}
      <ul>
        {rows.map((g) => {
          const { a, request } = g;
          const patient = patientOf(a);
          const name = nameOf(a);
          const mrn = patient ? patientMrn(patient) : null;
          const mobile = patient ? patientMobile(patient) : null;
          const tried = lastCallText(a);
          const busy = record.isPending && record.variables?.proposed.id === a.id;
          return (
            <li
              key={a.id}
              className="flex flex-wrap items-center gap-x-4 gap-y-3 border-b border-border px-4 py-3 last:border-b-0 sm:px-6"
            >
              <div className="flex min-w-0 flex-1 basis-72 items-start gap-4">
                <PatientAvatar patient={patient} />
                <div className="min-w-0 flex-1">
                  <p className="text-base font-medium text-foreground">
                    {name}
                    {mrn && (
                      <span className="ml-2 text-sm font-normal text-muted-foreground">{mrn}</span>
                    )}
                  </p>
                  <p className="text-sm text-muted-foreground">
                    {followUpsText([request, ...g.older.map((o) => o.request)])} ·{" "}
                    <span className={request.end < today ? "font-medium text-foreground" : ""}>
                      {dueText(request, today)}
                    </span>
                    {tried && <> · {tried}</>}
                  </p>
                  <p className="mt-0.5 text-sm">
                    {mobile ? (
                      <a
                        href={`tel:${mobile}`}
                        className="inline-flex items-center gap-1.5 font-medium text-foreground underline-offset-2 hover:underline"
                      >
                        <Phone className="h-3.5 w-3.5" aria-hidden />
                        {formatMobile(mobile)}
                      </a>
                    ) : (
                      <span className="text-muted-foreground">No mobile on record</span>
                    )}
                  </p>
                </div>
              </div>
              <div className="flex flex-wrap gap-2">
                <Button
                  variant="outline"
                  className="h-11 px-4 text-base"
                  onClick={() => setBooking(g)}
                  disabled={busy}
                  aria-label={`Book follow-up for ${name}`}
                >
                  <CalendarPlus /> Book
                </Button>
                <Button
                  variant="ghost"
                  className="h-11 px-3 text-base"
                  onClick={() => save(g, "no-answer")}
                  disabled={busy}
                  aria-label={`No answer from ${name}`}
                >
                  {busy && record.variables?.outcome === "no-answer" ? (
                    <Loader2 className="animate-spin" />
                  ) : (
                    <PhoneMissed />
                  )}
                  No answer
                </Button>
                <Button
                  variant="ghost"
                  className="h-11 px-3 text-base"
                  onClick={() => setDeclining(g)}
                  disabled={busy}
                  aria-label={`${name} declined the follow-up`}
                >
                  {busy && record.variables?.outcome === "declined" ? (
                    <Loader2 className="animate-spin" />
                  ) : (
                    <X />
                  )}
                  Declined
                </Button>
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

      <BookFollowUpDialog
        proposed={booking?.a ?? null}
        supersede={booking?.older.map((o) => o.a) ?? []}
        name={booking ? nameOf(booking.a) : ""}
        now={now}
        onClose={() => setBooking(null)}
      />
      <AlertDialog open={Boolean(declining)} onOpenChange={(open) => !open && setDeclining(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>
              {declining
                ? `${nameOf(declining.a)} declined the ${declining.older.length ? "follow-ups" : "follow-up"}?`
                : "Declined?"}
            </AlertDialogTitle>
            <AlertDialogDescription>
              {declining?.older.length
                ? `All ${declining.older.length + 1} follow-ups are cancelled and leave this list.`
                : "The follow-up is cancelled and leaves this list."}{" "}
              The doctor sees {declining?.older.length ? "them" : "it"} as declined.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel className="h-11">Keep it</AlertDialogCancel>
            <AlertDialogAction
              className="h-11"
              onClick={() => {
                if (declining) save(declining, "declined");
                setDeclining(null);
              }}
            >
              Patient declined
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </section>
  );
}
