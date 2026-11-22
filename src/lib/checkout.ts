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
}

/**
 * The "To book" list on the Appointments page. A follow-up is overdue once its window has
 * ended (as on the practice dashboard); those due further out than 14 days aren't listed yet.
 */
export function toBookList<T extends { request: FollowUpRequest }>(
  rows: T[],
  today: string,
): ToBookList<T> {
  const oldest = addDays(today, -TO_BOOK_DAYS);
  const latest = addDays(today, TO_BOOK_DAYS);
  const sorted = [...rows].sort(
    (x, y) =>
      x.request.start.localeCompare(y.request.start) || x.request.end.localeCompare(y.request.end),
  );
  return {
    shown: sorted.filter((r) => r.request.end >= oldest && r.request.start <= latest),
    older: sorted.filter((r) => r.request.end < oldest),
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

/**
 * The days of the requested window that can still be booked, each with its open slots (the same
 * sessions and steps as booking, from the clinic's opening hours). Days already past, closed days and
 * days with no slot left are left out.
 */
export function followUpSlots(
  request: Pick<FollowUpRequest, "start" | "end">,
  now: Date,
  hours: OpeningHours | null = null,
): SlotDay[] {
  const out: SlotDay[] = [];
  const today = clinicDate(now);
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
