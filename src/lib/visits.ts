/**
 * Visits: one Appointment plus, after check-in, one Encounter. Pure builders for every status
 * transition and the queue/appointments rows the screens render. No network here; mutations live
 * in visit-queries.ts.
 */
import type { FhirObservation } from "./clinical";
import {
  clinicDate,
  clinicNow,
  minutesBetween,
  parseInstant,
  toClinicIso,
  SLOT_MINUTES,
} from "./clinic-time";
import type { FhirPatient } from "./patient";

export const ID_SYSTEM = "https://phoenix-clinic.lovable.app/id";
export const TOKEN_SYSTEM = "https://phoenix-clinic.lovable.app/token";
const APPOINTMENT_TYPE_SYSTEM = "http://terminology.hl7.org/CodeSystem/v2-0276";
const ACT_CODE_SYSTEM = "http://terminology.hl7.org/CodeSystem/v3-ActCode";
export const REASON_MAX = 200;

export interface Reference {
  reference?: string;
  display?: string;
}
interface Period {
  start?: string;
  end?: string;
}
interface Meta {
  versionId?: string;
  tag?: { system?: string; code?: string }[];
  [key: string]: unknown;
}

export type AppointmentStatus =
  | "proposed"
  | "pending"
  | "booked"
  | "arrived"
  | "fulfilled"
  | "cancelled"
  | "noshow"
  | "entered-in-error"
  | "checked-in"
  | "waitlist";

export interface FhirAppointment {
  resourceType: "Appointment";
  id?: string;
  meta?: Meta;
  identifier?: { system?: string; value?: string }[];
  status: AppointmentStatus;
  appointmentType?: { coding?: { system?: string; code?: string; display?: string }[] };
  reasonCode?: { text?: string }[];
  description?: string;
  start?: string;
  end?: string;
  minutesDuration?: number;
  created?: string;
  participant?: { actor?: Reference; status?: string; required?: string }[];
  /** A follow-up's window, as clinic dates (spec 05 B). */
  requestedPeriod?: Period[];
  /** A follow-up points at the Encounter that asked for it. */
  supportingInformation?: Reference[];
  /** Free text; the desk's call attempts on a follow-up, one line each (spec 09c B). */
  comment?: string;
  cancelationReason?: { text?: string };
  [key: string]: unknown;
}

export type EncounterStatus =
  | "planned"
  | "arrived"
  | "triaged"
  | "in-progress"
  | "onleave"
  | "finished"
  | "cancelled"
  | "entered-in-error"
  | "unknown";

export interface FhirEncounter {
  resourceType: "Encounter";
  id?: string;
  meta?: Meta;
  status: EncounterStatus;
  statusHistory?: { status: EncounterStatus; period: Period }[];
  class?: { system?: string; code?: string; display?: string };
  subject?: Reference;
  appointment?: Reference[];
  participant?: { individual?: Reference }[];
  serviceProvider?: Reference;
  location?: { location: Reference }[];
  period?: Period;
  [key: string]: unknown;
}

/** References to the clinic's own resources, found by identifier (never created by the app). */
export interface ClinicRefs {
  doctor: Reference;
  /** Mr. Sheikh Rahman, the performer of vitals taken at the desk. */
  frontDesk: Reference;
  location: Reference;
  organization: Reference;
}

export type VisitType = "walk-in" | "routine";

// ---------------------------------------------------------------------------------------------
// Tokens

/** The visit's day-token number, e.g. 7 for "2026-11-19/7"; null when it has none. */
export function tokenNumber(appointment: FhirAppointment): number | null {
  const value = appointment.identifier?.find((i) => i.system === TOKEN_SYSTEM)?.value;
  const match = value?.match(/^\d{4}-\d{2}-\d{2}\/(\d+)$/);
  return match ? Number(match[1]) : null;
}

/** 1 + the highest token already used on `date` (clinic-local) among these appointments. */
export function nextToken(date: string, appointments: FhirAppointment[]): number {
  let max = 0;
  for (const a of appointments) {
    const value = a.identifier?.find((i) => i.system === TOKEN_SYSTEM)?.value;
    if (!value?.startsWith(`${date}/`)) continue;
    const n = tokenNumber(a);
    if (n !== null && n > max) max = n;
  }
  return max + 1;
}

export const tokenValue = (date: string, n: number) => `${date}/${n}`;

// ---------------------------------------------------------------------------------------------
// Builders

export interface NewAppointment {
  patient: Reference;
  start: Date;
  type: VisitType;
  reason: string;
  token: string;
  now: Date;
}

/**
 * A new Appointment. Walk-ins are created already `arrived` (the patient is at the desk and
 * is checked in in the same save); booked-later ones start `booked`.
 */
export function buildAppointment(input: NewAppointment, clinic: ClinicRefs): FhirAppointment {
  const reason = input.reason.trim();
  if (!reason) throw new Error("Enter the reason for the visit.");
  if (reason.length > REASON_MAX) {
    throw new Error(`The reason must be ${REASON_MAX} characters or fewer.`);
  }
  const walkIn = input.type === "walk-in";
  const end = new Date(input.start.getTime() + SLOT_MINUTES * 60_000);
  return {
    resourceType: "Appointment",
    identifier: [{ system: TOKEN_SYSTEM, value: input.token }],
    status: walkIn ? "arrived" : "booked",
    appointmentType: {
      coding: [
        walkIn
          ? {
              system: APPOINTMENT_TYPE_SYSTEM,
              code: "WALKIN",
              display: "A previously unscheduled walk-in visit",
            }
          : {
              system: APPOINTMENT_TYPE_SYSTEM,
              code: "ROUTINE",
              display: "Routine appointment - default if not valued",
            },
      ],
    },
    reasonCode: [{ text: reason }],
    start: toClinicIso(input.start),
    end: toClinicIso(end),
    minutesDuration: SLOT_MINUTES,
    created: toClinicIso(input.now),
    participant: [
      { actor: input.patient, required: "required", status: "accepted" },
      { actor: clinic.doctor, required: "required", status: "accepted" },
      { actor: clinic.location, required: "required", status: "accepted" },
    ],
  };
}

/** The Appointment's patient reference. */
export function appointmentPatientRef(appointment: FhirAppointment): Reference | undefined {
  return appointment.participant?.find((p) => p.actor?.reference?.startsWith("Patient/"))?.actor;
}

/** The Encounter created at check-in: arrived now, linked to the Appointment. */
export function buildCheckInEncounter(
  appointment: FhirAppointment,
  clinic: ClinicRefs,
  now: Date,
): FhirEncounter {
  if (!appointment.id) throw new Error("Save the appointment before checking in.");
  const subject = appointmentPatientRef(appointment);
  if (!subject) throw new Error("The appointment has no patient.");
  const at = toClinicIso(now);
  return {
    resourceType: "Encounter",
    status: "arrived",
    statusHistory: [{ status: "arrived", period: { start: at } }],
    class: { system: ACT_CODE_SYSTEM, code: "AMB", display: "ambulatory" },
    subject,
    appointment: [{ reference: `Appointment/${appointment.id}` }],
    participant: [{ individual: clinic.doctor }],
    serviceProvider: clinic.organization,
    location: [{ location: clinic.location }],
    period: { start: at },
  };
}

/**
 * Appointment statuses. A visit stays `arrived` after the doctor finishes it and becomes
 * `fulfilled` at checkout (spec 05 C). A follow-up starts `proposed` and is `booked` by the desk.
 */
const APPOINTMENT_TRANSITIONS: Partial<Record<AppointmentStatus, AppointmentStatus[]>> = {
  proposed: ["booked", "cancelled"],
  booked: ["arrived", "cancelled", "noshow"],
  arrived: ["fulfilled", "cancelled"],
};

const ENCOUNTER_TRANSITIONS: Partial<Record<EncounterStatus, EncounterStatus[]>> = {
  arrived: ["triaged", "in-progress", "cancelled"],
  triaged: ["in-progress", "cancelled"],
  "in-progress": ["finished", "onleave"],
  // Sent out and recalled (spec 06 E): back with the doctor.
  onleave: ["in-progress"],
};

export class IllegalTransitionError extends Error {
  constructor(kind: string, from: string, to: string) {
    super(`A ${kind} can't go from ${from} to ${to}.`);
    this.name = "IllegalTransitionError";
  }
}

/** The Appointment with a new status. Throws on an illegal transition. */
export function transitionAppointment(
  appointment: FhirAppointment,
  to: AppointmentStatus,
): FhirAppointment {
  if (!APPOINTMENT_TRANSITIONS[appointment.status]?.includes(to)) {
    throw new IllegalTransitionError("appointment", appointment.status, to);
  }
  return { ...appointment, status: to };
}

/**
 * The Encounter with a new status: closes the open statusHistory entry at `now`, appends the
 * new status from `now`, and on finish/cancel sets period.end. Throws on an illegal transition.
 */
export function transitionEncounter(
  encounter: FhirEncounter,
  to: EncounterStatus,
  now: Date,
): FhirEncounter {
  if (!ENCOUNTER_TRANSITIONS[encounter.status]?.includes(to)) {
    throw new IllegalTransitionError("visit", encounter.status, to);
  }
  const at = toClinicIso(now);
  const history = (encounter.statusHistory ?? []).map((h) => ({ ...h, period: { ...h.period } }));
  // Encounters created elsewhere may lack history: start it from the current status.
  if (history.length === 0) {
    history.push({
      status: encounter.status,
      period: { start: encounter.period?.start ?? at },
    });
  }
  const last = history[history.length - 1]!;
  if (!last.period.end) last.period.end = at;
  history.push({ status: to, period: { start: at } });

  const ending = to === "finished" || to === "cancelled";
  // The recall extension belongs to the time out only.
  const extension = (encounter["extension"] as { url?: string }[] | undefined)?.filter(
    (x) => x.url !== RECALL_URL,
  );
  return {
    ...encounter,
    ...(encounter["extension"] ? { extension: extension?.length ? extension : undefined } : {}),
    status: to,
    statusHistory: history,
    period: { ...encounter.period, ...(ending ? { end: at } : {}) },
  };
}

// ---------------------------------------------------------------------------------------------
// Send out and recall (spec 06 E)

export const RECALL_URL = "https://phoenix-clinic.lovable.app/StructureDefinition/recall";

export const SEND_OUT_REASONS = [
  "Nebulisation",
  "Observation after injection",
  "Test",
  "Dilation drops",
  "Other",
] as const;
export type SendOutReason = (typeof SEND_OUT_REASONS)[number];
export const RECALL_MINUTES = [10, 15, 20, 30, 45, 60] as const;
export const SEND_OUT_NOTE_MAX = 100;

export interface SendOut {
  reason: SendOutReason;
  /** Optional detail, e.g. "NS1 rapid test". */
  note: string;
  minutes: number;
}

/** "Nebulisation", "Test: NS1 rapid test", or the note alone for Other. */
export function sendOutReasonText({ reason, note }: Pick<SendOut, "reason" | "note">): string {
  const detail = note.trim();
  if (reason === "Other") return detail || "Other";
  return detail ? `${reason}: ${detail}` : reason;
}

/**
 * The Encounter sent out: `onleave` (FHIR R4: patient temporarily absent), history appended, and
 * the recall extension with recall-at (now + minutes) and recall-reason. Throws unless the patient
 * is with the doctor.
 */
export function sendOutEncounter(encounter: FhirEncounter, out: SendOut, now: Date): FhirEncounter {
  const next = transitionEncounter(encounter, "onleave", now);
  const others = (next["extension"] as { url?: string }[] | undefined) ?? [];
  return {
    ...next,
    extension: [
      ...others,
      {
        url: RECALL_URL,
        extension: [
          {
            url: "recall-at",
            valueDateTime: toClinicIso(new Date(now.getTime() + out.minutes * 60_000)),
          },
          { url: "recall-reason", valueString: sendOutReasonText(out) },
        ],
      },
    ],
  };
}

/** When and why a sent-out patient is to be called back; null without the extension. */
export function recallOf(encounter: FhirEncounter): { at: Date | null; reason: string } | null {
  const ext = (
    encounter["extension"] as
      | {
          url?: string;
          extension?: { url?: string; valueDateTime?: string; valueString?: string }[];
        }[]
      | undefined
  )?.find((x) => x.url === RECALL_URL);
  if (!ext) return null;
  const part = (url: string) => ext.extension?.find((x) => x.url === url);
  return {
    at: parseInstant(part("recall-at")?.valueDateTime),
    reason: part("recall-reason")?.valueString ?? "",
  };
}

/** True when a sent-out patient's recall time has come. */
export function isRecallDue(visit: Visit, now: Date): boolean {
  return (
    visit.stage === "sent-out" &&
    (visit.recallAt === null || visit.recallAt.getTime() <= now.getTime())
  );
}

/** Whole minutes left until the recall (0 once due). */
export function recallMinutes(visit: Visit, now: Date): number {
  if (!visit.recallAt) return 0;
  return Math.max(0, Math.ceil((visit.recallAt.getTime() - now.getTime()) / 60_000));
}

// ---------------------------------------------------------------------------------------------
// Reading a day's visits

export type Stage =
  | "with-doctor"
  | "sent-out"
  | "ready"
  | "front-desk"
  | "checkout"
  | "booked"
  | "done"
  | "no-show"
  | "cancelled";

/**
 * Stages the other role will move the visit on from (spec 12 B1): waiting for vitals, ready for
 * the doctor, with the doctor, sent out, at checkout. While a patient's visit is in one of these,
 * their page keeps today's visits fresh; otherwise it fetches once.
 */
export const LIVE_STAGES: readonly Stage[] = [
  "front-desk",
  "ready",
  "with-doctor",
  "sent-out",
  "checkout",
];

/** Whether the patient page should keep polling today's visits for this visit. */
export function pollsPatientPage(visit: Pick<Visit, "stage"> | null): boolean {
  return visit !== null && LIVE_STAGES.includes(visit.stage);
}

export const STAGE_LABELS: Record<Stage, string> = {
  booked: "Booked",
  "front-desk": "Waiting for vitals",
  ready: "Ready for doctor",
  "with-doctor": "With doctor",
  "sent-out": "Sent out",
  checkout: "Checkout",
  done: "Done",
  "no-show": "No-show",
  cancelled: "Cancelled",
};

export interface DayBundle {
  appointments: FhirAppointment[];
  encounters: FhirEncounter[];
  patients: FhirPatient[];
  /** Observations recorded on the day's Encounters (the vitals taken at the desk). */
  observations?: FhirObservation[];
  /** Follow-up Appointments requested on the day's Encounters (proposed or booked). */
  followUps?: FhirAppointment[];
}

export interface Visit {
  /** Appointment id; stable key for rows. */
  id: string;
  appointment: FhirAppointment;
  encounter: FhirEncounter | null;
  patient: FhirPatient | null;
  patientId: string | null;
  token: number | null;
  stage: Stage;
  start: Date | null;
  arrivedAt: Date | null;
  calledInAt: Date | null;
  finishedAt: Date | null;
  type: VisitType;
  reason: string;
  /** Observations recorded on this visit's Encounter. */
  observations: FhirObservation[];
  /** The follow-up the doctor asked for on this visit (proposed, or booked at checkout). */
  followUp: FhirAppointment | null;
  /** Sent out (spec 06 E): when to call back, and why; null otherwise. */
  recallAt: Date | null;
  recallReason: string | null;
}

/** The id in a `Type/id` reference (absolute or relative), or null. */
export function refId(ref: Reference | undefined, type: string): string | null {
  const r = ref?.reference;
  if (!r) return null;
  const parts = r.split("/");
  const i = parts.lastIndexOf(type);
  return i >= 0 && parts[i + 1] ? parts[i + 1]! : null;
}

function historyStart(encounter: FhirEncounter, status: EncounterStatus): Date | null {
  const entry = encounter.statusHistory?.find((h) => h.status === status);
  return parseInstant(entry?.period.start);
}

function stageOf(appointment: FhirAppointment, encounter: FhirEncounter | null): Stage {
  if (encounter) {
    switch (encounter.status) {
      case "in-progress":
        return "with-doctor";
      case "onleave":
        return "sent-out";
      case "triaged":
        return "ready";
      case "arrived":
        return "front-desk";
      case "finished":
        // The doctor is done; the visit is done once the front desk has checked the patient out.
        return appointment.status === "fulfilled" ? "done" : "checkout";
      case "cancelled":
        return "cancelled";
      default:
        break;
    }
  }
  switch (appointment.status) {
    case "noshow":
      return "no-show";
    case "cancelled":
    case "entered-in-error":
      return "cancelled";
    case "fulfilled":
      return "done";
    // Arrived but no Encounter yet (its create failed): still at the front desk.
    case "arrived":
    case "checked-in":
      return "front-desk";
    default:
      return "booked";
  }
}

/** The Encounter id a follow-up Appointment was requested on, or null. */
export function followUpEncounterId(appointment: FhirAppointment): string | null {
  for (const ref of appointment.supportingInformation ?? []) {
    const id = refId(ref, "Encounter");
    if (id) return id;
  }
  return null;
}

/** True for a follow-up Appointment (requested by the doctor at Finish visit). */
export function isFollowUp(appointment: FhirAppointment): boolean {
  return Boolean(
    appointment.appointmentType?.coding?.some((c) => c.code === "FOLLOWUP") &&
    followUpEncounterId(appointment),
  );
}

/** Joins a day's Appointments with their Encounter and Patient. */
export function toVisits(bundle: DayBundle): Visit[] {
  const patients = new Map(bundle.patients.map((p) => [p.id, p]));
  const followUps = new Map<string, FhirAppointment>();
  for (const a of [...(bundle.followUps ?? []), ...bundle.appointments]) {
    if (a.status === "cancelled" || a.status === "entered-in-error" || !isFollowUp(a)) continue;
    const id = followUpEncounterId(a)!;
    if (!followUps.has(id)) followUps.set(id, a);
  }
  const observations = new Map<string, FhirObservation[]>();
  for (const o of bundle.observations ?? []) {
    const id = refId(o["encounter"] as Reference | undefined, "Encounter");
    if (id) observations.set(id, [...(observations.get(id) ?? []), o]);
  }
  const encounters = new Map<string, FhirEncounter>();
  for (const e of bundle.encounters) {
    for (const ref of e.appointment ?? []) {
      const id = refId(ref, "Appointment");
      // Prefer a live Encounter if a cancelled one also points at the appointment.
      if (id && (!encounters.has(id) || e.status !== "cancelled")) encounters.set(id, e);
    }
  }
  return bundle.appointments
    .filter((a): a is FhirAppointment & { id: string } => Boolean(a.id))
    .map((a) => {
      const encounter = encounters.get(a.id) ?? null;
      const patientId = refId(appointmentPatientRef(a), "Patient");
      const walkIn = a.appointmentType?.coding?.some((c) => c.code === "WALKIN") ?? false;
      const recall = encounter?.status === "onleave" ? recallOf(encounter) : null;
      return {
        id: a.id,
        appointment: a,
        encounter,
        patient: (patientId && patients.get(patientId)) || null,
        patientId,
        token: tokenNumber(a),
        stage: stageOf(a, encounter),
        start: parseInstant(a.start),
        arrivedAt: encounter
          ? (historyStart(encounter, "arrived") ?? parseInstant(encounter.period?.start))
          : null,
        calledInAt: encounter ? historyStart(encounter, "in-progress") : null,
        finishedAt: encounter
          ? (historyStart(encounter, "finished") ?? parseInstant(encounter.period?.end))
          : null,
        type: walkIn ? "walk-in" : "routine",
        reason: a.reasonCode?.[0]?.text ?? "",
        observations: (encounter?.id && observations.get(encounter.id)) || [],
        followUp: (encounter?.id && followUps.get(encounter.id)) || null,
        recallAt: recall?.at ?? null,
        recallReason: recall ? recall.reason : null,
      };
    });
}

const STAGE_ORDER: Stage[] = [
  "with-doctor",
  "ready",
  "front-desk",
  "sent-out",
  "checkout",
  "booked",
  "done",
  "no-show",
  "cancelled",
];

const time = (d: Date | null) => d?.getTime() ?? Number.POSITIVE_INFINITY;

/**
 * Queue order: with doctor → recalls due (by recall time) → ready for doctor → waiting for vitals
 * (by arrival) → sent out, not yet due (by recall time) → checkout (by finish) → booked (by time)
 * → done → no-show / cancelled. Ties fall back to the token.
 */
export function sortQueue(visits: Visit[], now: Date = clinicNow()): Visit[] {
  const rank = (v: Visit) => (isRecallDue(v, now) ? 0.5 : STAGE_ORDER.indexOf(v.stage));
  const key = (v: Visit): number => {
    if (v.stage === "booked") return time(v.start);
    if (v.stage === "with-doctor") return time(v.calledInAt);
    if (v.stage === "sent-out") return time(v.recallAt);
    if (v.stage === "done" || v.stage === "checkout") return time(v.finishedAt);
    return time(v.arrivedAt ?? v.start);
  };
  return [...visits].sort(
    (a, b) => rank(a) - rank(b) || key(a) - key(b) || (a.token ?? 0) - (b.token ?? 0),
  );
}

/** Appointments-page order: by start time, then token. */
export function sortByStart(visits: Visit[]): Visit[] {
  return [...visits].sort(
    (a, b) => time(a.start) - time(b.start) || (a.token ?? 0) - (b.token ?? 0),
  );
}

export interface QueueStats {
  /** Checked out (Appointment fulfilled). */
  done: number;
  /** Finished by the doctor, not yet checked out. */
  checkout: number;
  /** Waiting for vitals. */
  frontDesk: number;
  withDoctor: number;
  /** Waiting for vitals, ready for the doctor, or sent out (spec 06 E). */
  waiting: number;
  sentOut: number;
  /** Mean minutes from arrival to called in, over visits that were called in. */
  averageWait: number | null;
  /** Minutes the longest-waiting patient (arrived or ready) has waited so far. */
  longestWait: number | null;
}

/** The four tiles and the wait line. Counts are over Encounters only (checked-in visits). */
export function queueStats(visits: Visit[], now: Date): QueueStats {
  const withEncounter = visits.filter((v) => v.encounter);
  const count = (stage: Stage) => withEncounter.filter((v) => v.stage === stage).length;
  const waits = withEncounter
    .filter((v) => v.arrivedAt && v.calledInAt)
    .map((v) => minutesBetween(v.arrivedAt!, v.calledInAt!));
  const current = withEncounter
    .filter((v) => (v.stage === "front-desk" || v.stage === "ready") && v.arrivedAt)
    .map((v) => minutesBetween(v.arrivedAt!, now));
  return {
    done: count("done"),
    checkout: count("checkout"),
    frontDesk: count("front-desk"),
    withDoctor: count("with-doctor"),
    waiting: count("front-desk") + count("ready") + count("sent-out"),
    sentOut: count("sent-out"),
    averageWait: waits.length
      ? Math.round(waits.reduce((sum, w) => sum + w, 0) / waits.length)
      : null,
    longestWait: current.length ? Math.max(...current) : null,
  };
}

/**
 * Who the doctor should call next: a sent-out patient whose recall is due (earliest first), else
 * the longest-waiting ready patient, else the longest arrived.
 */
export function nextToCall(visits: Visit[], now: Date = clinicNow()): Visit | null {
  const recall =
    visits
      .filter((v) => v.encounter && isRecallDue(v, now))
      .sort((a, b) => time(a.recallAt) - time(b.recallAt))[0] ?? null;
  const byArrival = (stage: Stage) =>
    visits
      .filter((v) => v.stage === stage && v.encounter)
      .sort((a, b) => time(a.arrivedAt) - time(b.arrivedAt))[0] ?? null;
  return recall ?? byArrival("ready") ?? byArrival("front-desk");
}

/** Minutes waited so far for a patient still waiting; null otherwise. */
export function waitingMinutes(visit: Visit, now: Date): number | null {
  if (visit.stage !== "front-desk" && visit.stage !== "ready") return null;
  return visit.arrivedAt ? minutesBetween(visit.arrivedAt, now) : null;
}

/** True when a booked appointment can be marked no-show: its start time has passed. */
export function canMarkNoShow(visit: Visit, now: Date): boolean {
  return visit.stage === "booked" && visit.start !== null && visit.start.getTime() <= now.getTime();
}

/**
 * True when the visit can be checked in now: a booked appointment for today (clinic time), or
 * an arrived one whose Encounter create failed (checking in again creates just the Encounter).
 */
export function canCheckIn(visit: Visit, now: Date): boolean {
  if (visit.encounter || visit.start === null) return false;
  if (clinicDate(visit.start) !== clinicDate(now)) return false;
  return visit.stage === "booked" || visit.appointment.status === "arrived";
}

/**
 * True for an Appointment marked arrived (or checked-in) that has no Encounter: the visit record
 * is missing — its create failed, or it was deleted (stage 7b: a demo-day clear took another
 * day's Encounters). The desk sees it flagged rather than as an ordinary "Check in"; checking in
 * again creates just the Encounter.
 */
export function visitRecordMissing(visit: Visit): boolean {
  return (
    !visit.encounter &&
    (visit.appointment.status === "arrived" || visit.appointment.status === "checked-in")
  );
}

const OPEN_FIRST: Stage[] = ["with-doctor", "sent-out", "ready", "front-desk", "checkout", "done"];

/**
 * The patient's checked-in visit today, for the patient page's visit header: `preferId` (the
 * appointment the page was opened for) when it is one of them, else the most current one (with
 * the doctor, ready, waiting for vitals, at checkout, then done). Visits without an Encounter (booked, no-show)
 * and cancelled ones don't count.
 */
export function patientVisitToday(
  visits: Visit[],
  patientId: string,
  preferId?: string,
): Visit | null {
  const mine = visits.filter(
    (v) => v.patientId === patientId && v.encounter && OPEN_FIRST.includes(v.stage),
  );
  return (
    mine.find((v) => v.id === preferId) ??
    [...mine].sort(
      (a, b) =>
        OPEN_FIRST.indexOf(a.stage) - OPEN_FIRST.indexOf(b.stage) ||
        time(b.arrivedAt) - time(a.arrivedAt),
    )[0] ??
    null
  );
}

// ---------------------------------------------------------------------------------------------
// Swimlanes (spec 07 A): the front desk's view over the same day's visits. No extra request.

export const LANES = [
  "booked",
  "front-desk",
  "ready",
  "with-doctor",
  "sent-out",
  "checkout",
  "done",
] as const satisfies readonly Stage[];
export type Lane = (typeof LANES)[number];

/** Lanes the front desk acts in: their cards carry the desk's next step. */
export const DESK_LANES: readonly Lane[] = ["booked", "front-desk", "checkout"];

/**
 * The day's visits by lane, each lane in queue order (sortQueue). A sent-out patient whose recall
 * is due moves to the top of Ready for doctor, as in the doctor's queue and Call next. No-shows and
 * cancelled visits are in no lane.
 */
export function groupByLane(visits: Visit[], now: Date = clinicNow()): Record<Lane, Visit[]> {
  const lanes = Object.fromEntries(LANES.map((l) => [l, [] as Visit[]])) as Record<Lane, Visit[]>;
  for (const v of sortQueue(visits, now)) {
    if (isRecallDue(v, now)) lanes.ready.push(v);
    else if ((LANES as readonly string[]).includes(v.stage)) lanes[v.stage as Lane].push(v);
  }
  return lanes;
}

/**
 * When the visit entered its current stage: the start of the Encounter's latest status, the
 * finish time at checkout; null for booked (not yet here), done and visits without an Encounter.
 */
export function stageSince(visit: Visit): Date | null {
  const e = visit.encounter;
  if (!e || visit.stage === "booked" || visit.stage === "done") return null;
  if (visit.stage === "checkout") return visit.finishedAt;
  const last = e.statusHistory?.[e.statusHistory.length - 1];
  if (last?.status === e.status) return parseInstant(last.period.start);
  return visit.arrivedAt;
}

/** Whole minutes in the current stage; null when the stage has no start (see stageSince). */
export function minutesInStage(visit: Visit, now: Date): number | null {
  const since = stageSince(visit);
  return since ? minutesBetween(since, now) : null;
}
