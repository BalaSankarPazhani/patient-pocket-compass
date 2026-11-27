/**
 * Checkout at the front desk (spec 05 C): booking the doctor's follow-up, the optional payment
 * record and the one transaction that completes the visit. Pure functions, tested beside this
 * file. No network here (see visit-queries.ts).
 */
import {
  addDays,
  availableSlots,
  clinicDate,
  clinicInstant,
  formatClinicDay,
  formatClinicTime,
  isOpenOn,
  parseInstant,
  SLOT_MINUTES,
  toClinicIso,
  type OpeningHours,
} from "./clinic-time";
import type { PaymentMode } from "./clinic-settings";
import {
  appointmentPatientRef,
  transitionAppointment,
  type ClinicRefs,
  type FhirAppointment,
  type Reference,
} from "./visits";

export const INVOICE_ENCOUNTER_URL =
  "https://phoenix-clinic.lovable.app/StructureDefinition/invoice-encounter";

// ---------------------------------------------------------------------------------------------
// The follow-up request

export interface FollowUpRequest {
  /** First and last clinic dates the doctor asked for (inclusive). */
  start: string;
  end: string;
  /** What it is for, e.g. "BP review" ("Follow-up" when not given). */
  reason: string;
  /** "in about 2 weeks", from the description written at Finish visit. */
  when: string;
}

/** The doctor's request as the desk and the slip show it; null when it isn't one. */
export function followUpRequest(appointment: FhirAppointment): FollowUpRequest | null {
  const period = appointment.requestedPeriod?.[0];
  const start = period?.start?.slice(0, 10);
  const end = period?.end?.slice(0, 10) ?? start;
  if (!start || !end) return null;
  const description = appointment.description ?? "";
  const when = description.replace(/^Follow-up\s+/i, "") || "as requested";
  return { start, end, reason: appointment.reasonCode?.[0]?.text ?? "Follow-up", when };
}

/** How far either side of today the "To book" list looks (days). */
export const TO_BOOK_DAYS = 14;

export interface ToBookList<T> {
  /** Overdue by up to 14 days, or due within the next 14 days: soonest window first. */
  shown: T[];
  /** Overdue by more than 14 days, behind "Show older (n)". */
  older: T[];
  /** Due more than 14 days ahead, behind "Later (n)": soonest first. */
  later: T[];
}

const byWindow = (x: { request: FollowUpRequest }, y: { request: FollowUpRequest }) =>
  x.request.start.localeCompare(y.request.start) || x.request.end.localeCompare(y.request.end);

/**
 * The doctor's "To book" list on the Appointments page. A follow-up is overdue once its window
 * has ended (as on the practice dashboard).
 */
export function toBookList<T extends { request: FollowUpRequest }>(
  rows: T[],
  today: string,
): ToBookList<T> {
  const oldest = addDays(today, -TO_BOOK_DAYS);
  const latest = addDays(today, TO_BOOK_DAYS);
  const sorted = [...rows].sort(byWindow);
  return {
    shown: sorted.filter((r) => r.request.end >= oldest && r.request.start <= latest),
    older: sorted.filter((r) => r.request.end < oldest),
    later: sorted.filter((r) => r.request.start > latest),
  };
}

// ---------------------------------------------------------------------------------------------
// Follow-up calls (the front desk, spec 09c B)

/** Overdue follow-ups older than this (days) go behind "Show older (n)" in the call list. */
export const CALL_OLDER_DAYS = 60;

/**
 * The desk's call list: overdue first (the longest overdue first, up to 60 days), then those due
 * within 14 days (soonest first). Older overdue ones and those due later wait behind a button.
 */
export function callList<T extends { request: FollowUpRequest }>(
  rows: T[],
  today: string,
): ToBookList<T> {
  const oldest = addDays(today, -CALL_OLDER_DAYS);
  const latest = addDays(today, TO_BOOK_DAYS);
  const overdue = rows
    .filter((r) => r.request.end < today)
    .sort(
      (x, y) =>
        x.request.end.localeCompare(y.request.end) ||
        x.request.start.localeCompare(y.request.start),
    );
  const upcoming = rows.filter((r) => r.request.end >= today).sort(byWindow);
  return {
    shown: [
      ...overdue.filter((r) => r.request.end >= oldest),
      ...upcoming.filter((r) => r.request.start <= latest),
    ],
    older: overdue.filter((r) => r.request.end < oldest),
    later: upcoming.filter((r) => r.request.start > latest),
  };
}

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

/** "18 Nov" for a clinic date (YYYY-MM-DD). */
export function dayMonth(date: string): string {
  const [, m, d] = date.split("-");
  return `${Number(d)} ${MONTHS[Number(m) - 1] ?? ""}`;
}

/** "was due by 18 Nov" when the window has ended; "due 25–29 Nov" / "due 28 Nov – 2 Dec" before. */
export function dueText(r: Pick<FollowUpRequest, "start" | "end">, today: string): string {
  if (r.end < today) return `was due by ${dayMonth(r.end)}`;
  if (r.start === r.end) return `due ${dayMonth(r.start)}`;
  const [, sm, sd] = r.start.split("-");
  const [, em] = r.end.split("-");
  return sm === em
    ? `due ${Number(sd)}–${dayMonth(r.end)}`
    : `due ${dayMonth(r.start)} – ${dayMonth(r.end)}`;
}

export type CallOutcome = "no-answer" | "declined";

const OUTCOME_TEXT: Record<CallOutcome, string> = {
  "no-answer": "No answer",
  declined: "Declined",
};

export const DECLINED_REASON = "Patient declined follow-up";

/**
 * The proposed follow-up after a call (spec 09c B2): a line "23 Nov 2:10 pm · No answer · front
 * desk" added to `comment` (R4 Appointment has no `note`; HAPI drops it without an error), and
 * for Declined the Appointment cancelled with the reason. Keeps meta for the If-Match.
 */
export function recordCall<T extends FhirAppointment>(
  appointment: T,
  outcome: CallOutcome,
  now: Date,
): T {
  if (appointment.status !== "proposed") {
    throw new Error("This follow-up is no longer waiting to be booked.");
  }
  const line = `${dayMonth(clinicDate(now))} ${formatClinicTime(now)} · ${OUTCOME_TEXT[outcome]} · front desk`;
  const previous = appointment.comment?.trim() ?? "";
  const next = { ...appointment, comment: previous ? `${previous}\n${line}` : line };
  if (outcome !== "declined") return next;
  return {
    ...next,
    status: transitionAppointment(next, "cancelled").status,
    cancelationReason: { text: DECLINED_REASON },
  };
}

/** "Tried 23 Nov, no answer" from the last call line on the follow-up; null when none. */
export function lastCallText(appointment: FhirAppointment): string | null {
  const lines = (appointment.comment ?? "").split("\n").filter((l) => / · No answer · /.test(l));
  const last = lines.at(-1);
  const day = last?.match(/^(\d{1,2} [A-Z][a-z]{2})\b/)?.[1];
  return day ? `Tried ${day}, no answer` : null;
}

/** True when the follow-up was cancelled because the patient declined it. */
export function isDeclined(appointment: {
  status?: string;
  cancelationReason?: { text?: string };
}): boolean {
  return (
    appointment.status === "cancelled" && appointment.cancelationReason?.text === DECLINED_REASON
  );
}

export const SUPERSEDED_REASON = "Superseded by a later follow-up";

/**
 * An older open follow-up closed because the patient has a later one (spec 10a, Task 0.2):
 * cancelled with the reason, so the practice dashboard counts it as neither kept nor missed.
 */
export function supersede<T extends FhirAppointment>(appointment: T): T {
  if (appointment.status !== "proposed") {
    throw new Error("This follow-up is no longer waiting to be booked.");
  }
  return {
    ...appointment,
    status: transitionAppointment(appointment, "cancelled").status,
    cancelationReason: { text: SUPERSEDED_REASON },
  };
}

/**
 * One call-list row per patient (spec 10a, Task 0.2). A patient with several open follow-ups
 * gets one row led by the newest request (latest `created`, then latest window); the rest are in
 * `older`, newest first. Booking books the newest and supersedes the older ones; No answer and
 * Declined apply to all of them.
 */
export function groupByPatient<T extends { a: FhirAppointment; request: FollowUpRequest }>(
  rows: T[],
  patientOf: (row: T) => string,
): (T & { older: T[] })[] {
  const newestFirst = (x: T, y: T) =>
    (y.a.created ?? "").localeCompare(x.a.created ?? "") ||
    y.request.start.localeCompare(x.request.start) ||
    y.request.end.localeCompare(x.request.end);
  const groups = new Map<string, T[]>();
  for (const row of rows) {
    const key = patientOf(row);
    groups.set(key, [...(groups.get(key) ?? []), row]);
  }
  return [...groups.values()].map((list) => {
    const [newest, ...older] = [...list].sort(newestFirst);
    return { ...newest!, older };
  });
}

/** "BP review" for one follow-up; "2 follow-ups: BP review, Sugar review" for several. */
export function followUpsText(requests: Pick<FollowUpRequest, "reason">[]): string {
  if (requests.length <= 1) return requests[0]?.reason ?? "Follow-up";
  const reasons = [...new Set(requests.map((r) => r.reason))];
  return `${requests.length} follow-ups: ${reasons.join(", ")}`;
}

export interface AppointmentsBundle {
  resourceType: "Bundle";
  type: "transaction";
  entry: {
    fullUrl: string;
    resource: Resource;
    request: { method: "PUT"; url: string; ifMatch?: string };
  }[];
}

/** Several Appointments saved together or not at all, each a PUT with its version. */
export function buildAppointmentsTransaction(
  appointments: (FhirAppointment & { id: string })[],
): AppointmentsBundle {
  return {
    resourceType: "Bundle",
    type: "transaction",
    entry: appointments.map((r) => ({
      fullUrl: `Appointment/${r.id}`,
      resource: r as Resource,
      request: { method: "PUT" as const, url: `Appointment/${r.id}`, ...ifMatch(r) },
    })),
  };
}

/** "Wed 2 Dec" for a clinic date. */
export function shortDay(date: string): string {
  const [weekday, day] = formatClinicDay(date).split(", ");
  const [d, month] = (day ?? "").split(" ");
  return `${weekday!.slice(0, 3)} ${d} ${month!.slice(0, 3)}`;
}

/** "Wed 2 Dec – Sun 6 Dec". */
export const windowText = (r: Pick<FollowUpRequest, "start" | "end">) =>
  r.start === r.end ? shortDay(r.start) : `${shortDay(r.start)} – ${shortDay(r.end)}`;

/**
 * The follow-up as the slip and the patient see it: "Wed 2 Dec, 10:15 am — BP review" when booked,
 * else "in about 2 weeks (Fri 4 Dec – Tue 8 Dec) — BP review"; null when there is none.
 */
export function followUpLine(appointment: FhirAppointment | null): string | null {
  if (!appointment) return null;
  const request = followUpRequest(appointment);
  const reason = request && request.reason !== "Follow-up" ? ` — ${request.reason}` : "";
  if (appointment.status === "booked") return `${bookedText(appointment)}${reason}`;
  return request ? `${request.when} (${windowText(request)})${reason}` : null;
}

/** "Wed 2 Dec, 10:15 am" for a booked follow-up. */
export function bookedText(appointment: FhirAppointment): string {
  const start = parseInstant(appointment.start);
  if (!start) return "—";
  return `${shortDay(clinicDate(start))}, ${formatClinicTime(start)}`;
}

export interface SlotDay {
  date: string;
  /** Bookable HH:MM starts (clinic sessions, 15-minute steps, not yet started). */
  times: string[];
}

/** An overdue follow-up (its window has passed) is offered this many open days from today. */
export const OVERDUE_BOOKING_DAYS = 14;

/**
 * The days of the requested window that can still be booked, each with its open slots (the same
 * sessions and steps as booking, from the clinic's opening hours). Days already past, closed days and
 * days with no slot left are left out. When the whole window has passed (an overdue follow-up,
 * spec 09c B), the next 14 open days from today are offered instead, so the follow-up itself is
 * booked.
 */
export function followUpSlots(
  request: Pick<FollowUpRequest, "start" | "end">,
  now: Date,
  hours: OpeningHours | null = null,
): SlotDay[] {
  const out: SlotDay[] = [];
  const today = clinicDate(now);
  if (request.end < today) {
    // Up to 10 weeks ahead, so a clinic open only a few days a week still gets its 14 days.
    for (let i = 0; i < 70 && out.length < OVERDUE_BOOKING_DAYS; i++) {
      const date = addDays(today, i);
      const times = availableSlots(date, hours, now);
      if (times.length) out.push({ date, times });
    }
    return out;
  }
  let end = request.end;
  // A window that falls only on closed days (e.g. "Sunday") widens to the next open day.
  let anyOpen = false;
  for (let date = request.start; date <= end; date = addDays(date, 1)) {
    if (isOpenOn(date, hours)) anyOpen = true;
  }
  for (let i = 0; !anyOpen && i < 7; i++) {
    end = addDays(end, 1);
    anyOpen = isOpenOn(end, hours);
  }
  for (let date = request.start; date <= end; date = addDays(date, 1)) {
    if (date < today) continue;
    const times = availableSlots(date, hours, now);
    if (times.length) out.push({ date, times });
  }
  return out;
}

/**
 * The proposed follow-up booked for `date` at `time`: `booked`, start/end, the participants
 * accepted and the OPD added, as any booking. No token: tokens are per visit day and the patient
 * gets one at check-in on the day.
 */
export function bookFollowUp(
  proposed: FhirAppointment,
  date: string,
  time: string,
  clinic: Pick<ClinicRefs, "location">,
): FhirAppointment {
  const start = new Date(clinicInstant(date, time));
  const end = new Date(start.getTime() + SLOT_MINUTES * 60_000);
  const booked = transitionAppointment(proposed, "booked");
  const participant = (booked.participant ?? []).map((p) => ({ ...p, status: "accepted" }));
  if (!participant.some((p) => p.actor?.reference?.startsWith("Location/"))) {
    participant.push({ actor: clinic.location, required: "required", status: "accepted" });
  }
  return {
    ...booked,
    start: toClinicIso(start),
    end: toClinicIso(end),
    minutesDuration: SLOT_MINUTES,
    participant,
  };
}

// ---------------------------------------------------------------------------------------------
// Payment

export type PaymentMethod = "cash" | "upi";

export const PAYMENT_METHOD_LABELS: Record<PaymentMethod, string> = { cash: "Cash", upi: "UPI" };
export const FEE_MAX = 100_000;

export interface PaymentDraft {
  paid: boolean;
  /** Whole rupees as typed (amounts mode only). */
  fee: string;
  method: PaymentMethod;
}

export interface Payment {
  /** Whole rupees; null unless the clinic records amounts. */
  amount: number | null;
  method: PaymentMethod | null;
}

/**
 * What the desk recorded, per the clinic's setting: nothing (off, or not marked paid), "paid"
 * only, or an amount and method. Returns an error message for a bad fee.
 */
export function checkPayment(
  mode: PaymentMode,
  draft: PaymentDraft,
): { payment: Payment | null; error: string | null } {
  if (mode === "off" || !draft.paid) return { payment: null, error: null };
  if (mode === "paid-flag") return { payment: { amount: null, method: null }, error: null };
  const fee = draft.fee.trim();
  const amount = /^\d+$/.test(fee) ? Number(fee) : NaN;
  if (!(amount > 0 && amount <= FEE_MAX)) {
    return { payment: null, error: `Enter the fee in whole rupees, 1 to ${FEE_MAX}.` };
  }
  return { payment: { amount, method: draft.method }, error: null };
}

/**
 * The payment record: an Invoice, `balanced`, for the visit's patient, recorded by the front desk
 * and issued by the clinic, linked to the Encounter by an extension, one "Consultation" line.
 * `totalGross` and the method (as a note) only when the clinic records amounts.
 */
export function buildInvoice(input: {
  payment: Payment;
  patient: Reference;
  encounterId: string;
  clinic: Pick<ClinicRefs, "frontDesk" | "organization">;
  now: Date;
}): Record<string, unknown> & { resourceType: "Invoice" } {
  const { payment, patient, encounterId, clinic, now } = input;
  const money = payment.amount !== null ? { value: payment.amount, currency: "INR" } : null;
  return {
    resourceType: "Invoice",
    extension: [
      { url: INVOICE_ENCOUNTER_URL, valueReference: { reference: `Encounter/${encounterId}` } },
    ],
    status: "balanced",
    subject: patient,
    date: toClinicIso(now),
    participant: [{ role: { text: "Front desk" }, actor: clinic.frontDesk }],
    issuer: clinic.organization,
    lineItem: [
      {
        sequence: 1,
        chargeItemCodeableConcept: { text: "Consultation" },
        ...(money ? { priceComponent: [{ type: "base", amount: money }] } : {}),
      },
    ],
    ...(money ? { totalGross: money } : {}),
    note: [
      {
        text: payment.method ? `Paid by ${PAYMENT_METHOD_LABELS[payment.method]}` : "Paid",
      },
    ],
  };
}

/** Sum of the `totalGross` of balanced INR Invoices (the day's "Collected today"). */
export function collectedTotal(
  invoices: { status?: string; totalGross?: { value?: number; currency?: string } }[],
): number {
  return invoices.reduce((sum, i) => {
    const v = i.totalGross?.value;
    const inr = !i.totalGross?.currency || i.totalGross.currency === "INR";
    return i.status !== "cancelled" && typeof v === "number" && inr ? sum + v : sum;
  }, 0);
}

/** "₹1,250" in Indian digit grouping. */
export const formatRupees = (n: number) => `₹${n.toLocaleString("en-IN")}`;

// ---------------------------------------------------------------------------------------------
// The transaction

type Resource = { resourceType: string; id?: string; [key: string]: unknown };

export interface CheckoutBundle {
  resourceType: "Bundle";
  type: "transaction";
  entry: {
    fullUrl: string;
    resource: Resource;
    request: { method: "POST" | "PUT"; url: string; ifMatch?: string };
  }[];
}

const ifMatch = (r: { meta?: { versionId?: string } }) =>
  r.meta?.versionId ? { ifMatch: `W/"${r.meta.versionId}"` } : {};

/**
 * "Complete checkout" in one transaction: the visit's Appointment `fulfilled`, the follow-up
 * booked (when a slot was chosen) and the Invoice (when payment was recorded). Both PUTs carry
 * their version, so a change on another device saves nothing.
 */
export function buildCheckoutTransaction(input: {
  appointment: FhirAppointment & { id: string };
  /** The follow-up as booked by bookFollowUp, with the id and version of the proposal. */
  followUp?: (FhirAppointment & { id: string }) | null;
  invoice?: Resource | null;
  uuid?: () => string;
}): CheckoutBundle {
  const uuid = input.uuid ?? (() => crypto.randomUUID());
  const put = (r: FhirAppointment & { id: string }) => ({
    fullUrl: `Appointment/${r.id}`,
    resource: r as Resource,
    request: { method: "PUT" as const, url: `Appointment/${r.id}`, ...ifMatch(r) },
  });
  const entry: CheckoutBundle["entry"] = [
    put({ ...transitionAppointment(input.appointment, "fulfilled"), id: input.appointment.id }),
  ];
  if (input.followUp) entry.push(put(input.followUp));
  if (input.invoice) {
    entry.push({
      fullUrl: `urn:uuid:${uuid()}`,
      resource: input.invoice,
      request: { method: "POST", url: "Invoice" },
    });
  }
  return { resourceType: "Bundle", type: "transaction", entry };
}

/**
 * Patients the desk should call about a follow-up today (spec 12 A6): those the Follow-up calls
 * list shows (overdue, or due within its window). From the calls list's own data — no request
 * per row.
 */
export function followUpDuePatients(appointments: FhirAppointment[], today: string): Set<string> {
  const rows = appointments.flatMap((a) => {
    const request = followUpRequest(a);
    const id = appointmentPatientRef(a)?.reference?.split("/").pop();
    return request && id ? [{ id, request }] : [];
  });
  return new Set(callList(rows, today).shown.map((r) => r.id));
}
