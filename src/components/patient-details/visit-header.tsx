import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { CheckCheck, DoorOpen, Loader2, LogOut, Pencil, TriangleAlert } from "lucide-react";

import { LatestPrescriptionButton } from "@/components/patient-details/latest-prescription";
import { sourceAnchor } from "@/components/patient-details/reveal";
import { SectionError } from "@/components/patient-details/section-state";
import { PatientAvatar } from "@/components/patients/patient-avatar";
import { PatientFormDialog } from "@/components/patients/patient-form-dialog";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { StageChip } from "@/components/visits/stage-chip";
import { useRole } from "@/hooks/use-role";
import { formatClinicTime, formatDuration, minutesBetween } from "@/lib/clinic-time";
import { toAllergyRows, toSmokingStatus } from "@/lib/clinical";
import {
  formatBirthDate,
  formatMobile,
  isBirthDateEstimated,
  patientAgeText,
  patientDisplayName,
  patientEmail,
  patientMobile,
  patientMrn,
  tokenInitials,
  type FhirPatient,
} from "@/lib/patient";
import {
  allergiesQuery,
  latestPrescriptionQuery,
  patientQuery as patientQueryOptions,
  smokingStatusQuery,
} from "@/lib/patient-queries";
import { useVisitActions } from "@/lib/visit-queries";
import { isRecallDue, type Visit } from "@/lib/visits";
import { cn } from "@/lib/utils";

const SEX = { male: "Male", female: "Female", other: "Other", unknown: "Unknown" } as const;

function ageSex(patient: FhirPatient): string {
  const age = patientAgeText(patient);
  const sex = patient.gender ? SEX[patient.gender as keyof typeof SEX] : null;
  return [age !== null ? `${age} y` : null, sex].filter(Boolean).join(" · ");
}

/** "Waited 23 min" (arrival → called in) or, still waiting, "waiting 23 min" live. */
function waitText(visit: Visit, now: Date): string | null {
  if (!visit.arrivedAt) return null;
  if (visit.calledInAt) {
    return `waited ${formatDuration(minutesBetween(visit.arrivedAt, visit.calledInAt))}`;
  }
  if (visit.stage === "front-desk" || visit.stage === "ready") {
    return `waiting ${formatDuration(minutesBetween(visit.arrivedAt, now))}`;
  }
  return null;
}

/**
 * Active allergies (never implying "no allergies" as a fact when none are recorded) and, when
 * recorded, tobacco smoking status.
 */
function AllergiesLine({ patientId }: { patientId: string }) {
  const allergies = useQuery(allergiesQuery(patientId));
  const smoking = useQuery(smokingStatusQuery(patientId));
  const rows = allergies.data ? toAllergyRows(allergies.data) : [];
  const tobacco = smoking.data ? toSmokingStatus(smoking.data) : null;
  return (
    <div className="mt-4 space-y-1 text-base">
      <p className="flex items-start gap-2">
        <TriangleAlert
          className={cn(
            "mt-1 h-4 w-4 shrink-0",
            rows.length ? "text-primary" : "text-muted-foreground",
          )}
          aria-hidden="true"
        />
        <span>
          <span className="font-medium text-foreground">Allergies: </span>
          {allergies.error ? (
            <span className="text-destructive">couldn't load allergies</span>
          ) : allergies.isPending ? (
            <span className="text-muted-foreground">loading…</span>
          ) : rows.length === 0 ? (
            <span className="text-muted-foreground">No known allergies recorded</span>
          ) : (
            rows.map((a, i) => (
              <span key={a.id}>
                {i > 0 && ", "}
                <span className={cn(a.critical && "font-semibold text-primary")}>{a.name}</span>
                {a.critical && <span className="text-sm text-primary"> (high risk)</span>}
                {a.reactions.length > 0 && (
                  <span className="text-muted-foreground"> — {a.reactions.join(", ")}</span>
                )}
              </span>
            ))
          )}
        </span>
      </p>
      {tobacco && (
        <p
          id={sourceAnchor("smoking", tobacco.id)}
          className="scroll-mt-24 rounded pl-6 text-muted-foreground"
        >
          <span className="font-medium text-foreground">Tobacco: </span>
          {tobacco.text}
        </p>
      )}
    </div>
  );
}

interface HeaderProps {
  patientId: string;
  visit: Visit | null;
  now: Date;
}

/**
 * The top of the patient page. With a visit today: photo, name, age · sex, token, reason,
 * arrival and wait, status, and the doctor's Call in. Without one: demographics. Both show the
 * allergies line.
 */
export function PatientHeader({ patientId, visit, now }: HeaderProps) {
  const role = useRole();
  const actions = useVisitActions();
  const query = useQuery(patientQueryOptions(patientId));
  const patient = query.data;
  // Start the allergies search with the rest of the page, not after the Patient arrives (the
  // allergies line only mounts then); the line's own useQuery shares this request. Doctor only:
  // the front desk can't read allergies (spec 08 B2).
  useQuery({ ...allergiesQuery(patientId), enabled: role === "doctor" });
  // Same for the front desk's "Print latest prescription" (spec 10b).
  useQuery({ ...latestPrescriptionQuery(patientId), enabled: role === "front-desk" });
  const [editing, setEditing] = useState(false);

  if (query.error) {
    return (
      <section className="rounded-xl border border-border bg-card p-6 shadow-card sm:p-8">
        <SectionError
          title="Couldn't load this patient"
          error={query.error}
          onRetry={() => void query.refetch()}
        />
      </section>
    );
  }
  if (!patient) {
    return (
      <section className="rounded-xl border border-border bg-card p-6 shadow-card sm:p-8">
        <div className="flex items-center gap-5">
          <Skeleton className="h-16 w-16 rounded-full" />
          <div className="space-y-3">
            <Skeleton className="h-8 w-64" />
            <Skeleton className="h-4 w-80" />
          </div>
        </div>
      </section>
    );
  }

  const name = patientDisplayName(patient);
  const callable =
    role === "doctor" &&
    visit &&
    (visit.stage === "ready" || visit.stage === "front-desk" || visit.stage === "sent-out");
  const pending = visit ? actions.pendingIds.has(visit.id) : false;
  const wait = visit ? waitText(visit, now) : null;
  const age = patientAgeText(patient);
  const mobile = patientMobile(patient);
  const email = patientEmail(patient);
  const mrn = patientMrn(patient);

  return (
    <section
      aria-label={visit ? "Today's visit" : "Patient"}
      className={cn(
        "rounded-xl border bg-card p-5 shadow-card sm:p-7",
        visit?.stage === "with-doctor" ? "border-primary/40" : "border-border",
      )}
    >
      <div className="flex flex-wrap items-start gap-x-5 gap-y-4">
        <PatientAvatar patient={patient} size="lg" />
        <div className="min-w-0 flex-1">
          {mrn && <p className="eyebrow tabular-nums">{mrn}</p>}
          <h1 className="font-display text-3xl leading-tight tracking-tight text-foreground sm:text-4xl">
            {name}
          </h1>
          {visit && (
            <p className="mt-1 text-base text-muted-foreground">
              {ageSex(patient) || "Age and sex not recorded"}
            </p>
          )}
          {visit && (mobile || email) && (
            <p className="mt-0.5 break-words text-base text-muted-foreground">
              {[mobile ? formatMobile(mobile) : null, email].filter(Boolean).join(" · ")}
            </p>
          )}
        </div>
        {/* Both roles edit demographics here (spec 09c F); the dialog loads its own fresh copy. */}
        <Button
          variant="outline"
          className="h-11 px-4 text-base"
          onClick={() => setEditing(true)}
          aria-label={`Edit ${name}`}
        >
          <Pencil /> Edit
        </Button>
        {role === "front-desk" && <LatestPrescriptionButton patientId={patientId} />}
        {visit && (
          <div className="flex basis-full items-center gap-3 sm:basis-auto sm:flex-col sm:items-end sm:gap-1.5">
            <span className="font-display text-4xl leading-none text-foreground">
              <span className="mr-1.5 font-sans text-base text-muted-foreground">Token</span>
              {visit.token ?? "—"}
              {visit.token !== null && (
                <span className="ml-1.5 font-sans text-xl text-muted-foreground">
                  · {tokenInitials(patient)}
                </span>
              )}
            </span>
            <StageChip stage={visit.stage} due={isRecallDue(visit, now)} />
          </div>
        )}
      </div>

      {visit ? (
        <div className="mt-5 flex flex-col gap-4 border-t border-border pt-4 sm:flex-row sm:items-end sm:justify-between">
          <div className="min-w-0">
            <p className="eyebrow">Reason for visit</p>
            <p className="mt-1 text-xl leading-snug text-foreground">{visit.reason || "—"}</p>
            <p className="mt-1.5 text-base text-muted-foreground">
              {visit.arrivedAt && <>Arrived {formatClinicTime(visit.arrivedAt)}</>}
              {wait && <> · {wait}</>}
              {visit.stage === "done" && visit.finishedAt && (
                <> · finished {formatClinicTime(visit.finishedAt)}</>
              )}
            </p>
            {visit.stage === "sent-out" && (
              <p className="mt-1 text-base font-medium text-primary">
                Sent out
                {visit.recallReason
                  ? ` for ${visit.recallReason.charAt(0).toLowerCase()}${visit.recallReason.slice(1)}`
                  : ""}
                {visit.recallAt && <> · recall {formatClinicTime(visit.recallAt)}</>}
              </p>
            )}
          </div>
          {callable && (
            <Button
              className="h-12 shrink-0 px-5 text-base"
              disabled={pending}
              onClick={() => actions.run("call-in", visit)}
              aria-label={`Call in ${name}`}
            >
              {pending ? <Loader2 className="animate-spin" /> : <DoorOpen />} Call in
            </Button>
          )}
        </div>
      ) : (
        <dl className="mt-5 grid grid-cols-2 gap-6 border-t border-border pt-4 sm:max-w-lg">
          <div>
            <dt className="eyebrow">Gender</dt>
            <dd className="mt-1 text-lg capitalize text-foreground">
              {patient.gender ?? "Not set"}
            </dd>
          </div>
          <div>
            <dt className="eyebrow">Date of birth</dt>
            <dd className="mt-1 text-lg text-foreground">
              {formatBirthDate(patient.birthDate, isBirthDateEstimated(patient))}
              {age !== null && <span className="ml-2 text-sm text-muted-foreground">{age}y</span>}
            </dd>
          </div>
          {mobile && (
            <div>
              <dt className="eyebrow">Mobile</dt>
              <dd className="mt-1 text-lg text-foreground">{formatMobile(mobile)}</dd>
            </div>
          )}
          {email && (
            <div className="min-w-0">
              <dt className="eyebrow">Email</dt>
              <dd className="mt-1 break-words text-lg text-foreground">{email}</dd>
            </div>
          )}
        </dl>
      )}

      {role === "doctor" && <AllergiesLine patientId={patientId} />}
      <PatientFormDialog open={editing} onOpenChange={setEditing} patientId={patientId} />
    </section>
  );
}

/**
 * The doctor's sticky bottom bar while the patient is with them: Send out (and recall, spec 06 E)
 * and the Finish visit panel.
 */
export function FinishVisitBar({
  visit,
  name,
  now,
  onSendOut,
  onFinish,
}: {
  visit: Visit;
  name: string;
  now: Date;
  onSendOut: () => void;
  onFinish: () => void;
}) {
  return (
    <div
      role="region"
      aria-label="Current visit"
      className="fixed inset-x-0 bottom-0 z-30 border-t border-primary/25 bg-[#f7e9e4]/95 pb-[env(safe-area-inset-bottom)] backdrop-blur"
    >
      <div className="mx-auto flex max-w-6xl items-center gap-4 px-4 py-3 sm:px-6">
        <span className="font-display text-3xl leading-none text-foreground">
          <span className="sr-only">Token </span>
          {visit.token ?? "—"}
          {visit.token !== null && visit.patient && (
            <span className="ml-1 font-sans text-base text-muted-foreground">
              · {tokenInitials(visit.patient)}
            </span>
          )}
        </span>
        <span className="min-w-0 flex-1 text-base text-foreground">
          <span className="block truncate font-medium">{name}</span>
          {visit.calledInAt && (
            <span className="block text-sm text-muted-foreground">
              With you since {formatClinicTime(visit.calledInAt)} ·{" "}
              {formatDuration(minutesBetween(visit.calledInAt, now))}
            </span>
          )}
        </span>
        <Button
          variant="outline"
          className="h-12 shrink-0 bg-card px-4 text-base"
          onClick={onSendOut}
          aria-label={`Send out ${name}`}
        >
          <LogOut /> <span className="hidden sm:inline">Send out</span>
        </Button>
        <Button className="h-12 shrink-0 px-5 text-base" onClick={onFinish}>
          <CheckCheck /> Finish visit
        </Button>
      </div>
    </div>
  );
}
