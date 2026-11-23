/**
 * The patient-facing view (spec 07 B): what the patient at the desk may see, as ready-made,
 * minimal payloads. The view never fetches FHIR; staff screens build these and either show them
 * in a full-screen overlay or send them over a BroadcastChannel to the /counter window.
 *
 * Payloads carry only display text: never FHIR ids, MRNs, diagnoses, notes or vitals (a counter
 * is semi-public). Pure functions, tested beside this file.
 */
import { followUpLine } from "./checkout";
import { formatClinicDay, clinicDate } from "./clinic-time";
import { printLink, type Letterhead } from "./clinic-settings";
import { ageInYears, buildNameText, isValidIsoDate, todayIso } from "./patient";
import { medicineLine, type VisitRecord } from "./visit-record";

export const COUNTER_CHANNEL = "phoenix-counter";
/** The view goes back to idle this long after the last message. */
export const COUNTER_IDLE_MS = 60_000;
/** A counter window answers "hello" within this long, or there is none. */
export const COUNTER_PING_MS = 300;

/** The clinic as the counter shows it. */
export interface CounterClinic {
  name: string;
  tagline: string;
  /** Website and social links as plain text (host + path), for the patient to photograph. */
  links: string[];
}

export interface IdlePayload {
  mode: "idle";
  clinic: CounterClinic;
}

export interface EnrolmentPayload {
  mode: "enrolment";
  clinic: CounterClinic;
  /** Same-origin photo path, or null. */
  photo: string | null;
  /** The name as it will print. */
  name: string;
  /** "45 years", "about 70 years", or null. */
  age: string | null;
  sex: string | null;
  /** Only while the desk is editing the mobile field. */
  mobile: string | null;
  email: string | null;
}

export interface CheckoutPayload {
  mode: "checkout";
  clinic: CounterClinic;
  /** Whole rupees, only when the clinic records amounts. */
  amount: number | null;
  /** The clinic's payment QR (Part 2), or null. */
  qr: { src: string } | null;
}

export interface PrescriptionPayload {
  mode: "prescription";
  clinic: CounterClinic;
  medicines: { name: string; instruction: string }[];
  tests: string[];
  followUp: string | null;
}

/**
 * The demo OTP (spec 10 D3), shown as the patient's phone would show the SMS. Only ever on the
 * patient view (counter window or the same-screen overlay), never on the staff screen.
 */
export interface OtpPayload {
  mode: "otp";
  clinic: CounterClinic;
  /** 6 digits. */
  code: string;
}

/** The consent screen as the patient sees it (spec 10 E1): the desk presses what they say. */
export interface ConsentPayload {
  mode: "consent";
  clinic: CounterClinic;
  /** "Synthea General Hospital". */
  facility: string;
  /** "Dr. Anu Darshini, Swasthya Clinic". */
  asker: string;
  step: "choices" | "detail" | "done" | "declined";
  /** The big choice the desk pressed, while confirming it. */
  selected: "all" | "recent" | "details" | null;
  /** The detailed screen's choices, as plain lines. */
  detail: {
    details: string[];
    records: string[];
    sensitiveLeftOut: boolean;
    from: string;
    duration: string;
    agreedBy: string;
  } | null;
  /** "24 Dec 2026" once recorded. */
  until: string | null;
}

export type CounterPayload =
  | IdlePayload
  | EnrolmentPayload
  | CheckoutPayload
  | PrescriptionPayload
  | OtpPayload
  | ConsentPayload;

/** The OTP and consent screens stay up longer: the patient reads and decides (5 minutes). */
export const COUNTER_LONG_IDLE_MS = 5 * 60_000;

export type CounterMessage =
  | { type: "hello" }
  | { type: "here" }
  | { type: "bye" }
  | { type: "show"; payload: CounterPayload }
  | { type: "clear"; clinic?: CounterClinic }
  /** The clinic's name etc. for the idle screen; changes nothing that is being shown. */
  | { type: "clinic"; clinic: CounterClinic };

export function counterClinic(l: Pick<Letterhead, "name" | "tagline" | "website" | "social">) {
  return {
    name: l.name,
    tagline: l.tagline,
    links: [l.website, ...l.social].filter(Boolean).map(printLink),
  } satisfies CounterClinic;
}

export const idlePayload = (clinic: CounterClinic): IdlePayload => ({ mode: "idle", clinic });

/** "Wednesday, 25 November" — the idle screen's date. */
export const counterDate = (now: Date) => formatClinicDay(clinicDate(now));

const SEX: Record<string, string> = {
  male: "Male",
  female: "Female",
  other: "Other",
  unknown: "Not stated",
};

/** The registration form's draft, as typed (patient.ts form values). */
export interface EnrolmentDraft {
  initials: string;
  given: string;
  family: string;
  gender: string;
  birthMode: "exact" | "age";
  birthDate: string;
  age: string;
  mobile: string;
  email: string;
}

/**
 * The enrolment view of what the desk is typing: the name as it will print, the age (or "about N
 * years" when only the age is known), sex, email, and the mobile only while `editingMobile`.
 */
export function enrolmentPayload(
  clinic: CounterClinic,
  draft: EnrolmentDraft,
  options: { editingMobile: boolean; photo: string | null; today?: string },
): EnrolmentPayload {
  const today = options.today ?? todayIso();
  const given = draft.given.trim().split(/\s+/).filter(Boolean);
  const name = buildNameText(draft.initials, given, draft.family.trim());
  let age: string | null = null;
  if (draft.birthMode === "age") {
    const n = /^\d{1,3}$/.test(draft.age.trim()) ? Number(draft.age.trim()) : NaN;
    if (n >= 0 && n <= 120) age = `about ${n} year${n === 1 ? "" : "s"}`;
  } else if (isValidIsoDate(draft.birthDate)) {
    const n = ageInYears(draft.birthDate, today);
    if (n !== null) age = `${n} year${n === 1 ? "" : "s"}`;
  }
  const digits = draft.mobile.replace(/\D/g, "");
  return {
    mode: "enrolment",
    clinic,
    photo: safePhoto(options.photo),
    name,
    age,
    sex: SEX[draft.gender] ?? null,
    mobile: options.editingMobile && digits ? `+91 ${digits}` : null,
    email: draft.email.trim() || null,
  };
}

/** What to pay: the consultation fee only when the clinic records amounts; the QR when it has one. */
export function checkoutPayload(
  clinic: CounterClinic,
  options: { recordsAmounts: boolean; fee: string; qr: { src: string } | null },
): CheckoutPayload {
  const fee = /^\d+$/.test(options.fee.trim()) ? Number(options.fee.trim()) : null;
  return {
    mode: "checkout",
    clinic,
    amount: options.recordsAmounts && fee !== null && fee > 0 ? fee : null,
    qr: options.qr && safePhoto(options.qr.src) ? { src: options.qr.src } : null,
  };
}

/**
 * How to take the medicines: each one's plain-language line (older records fall back to the
 * dosage text), the tests to do and the follow-up. Never the diagnosis, notes or vitals.
 */
export function prescriptionPayload(
  clinic: CounterClinic,
  record: Pick<VisitRecord, "medicines" | "investigations" | "followUp">,
): PrescriptionPayload {
  return {
    mode: "prescription",
    clinic,
    medicines: record.medicines.map((m) => ({
      name: m.drug,
      instruction: m.instruction || medicineLine(m),
    })),
    tests: record.investigations.map((x) => x.label),
    followUp: followUpLine(record.followUp),
  };
}

/** A photo the view may load: same-origin paths only (no protocol-relative or external URLs). */
export function safePhoto(src: string | null | undefined): string | null {
  return src && src.startsWith("/") && !src.startsWith("//") ? src : null;
}

const str = (v: unknown): v is string => typeof v === "string";
const strOrNull = (v: unknown) => v === null || str(v);
const strArray = (v: unknown): v is string[] => Array.isArray(v) && v.every(str);

function isClinic(v: unknown): v is CounterClinic {
  const c = v as CounterClinic | null;
  return Boolean(c) && str(c!.name) && str(c!.tagline) && strArray(c!.links);
}

/** Checks a payload from the channel before the counter renders it. */
export function isCounterPayload(v: unknown): v is CounterPayload {
  const p = v as Record<string, unknown> | null;
  if (!p || typeof p !== "object" || !isClinic(p["clinic"])) return false;
  switch (p["mode"]) {
    case "idle":
      return true;
    case "enrolment":
      return (
        str(p["name"]) &&
        ["photo", "age", "sex", "mobile", "email"].every((k) => strOrNull(p[k])) &&
        (p["photo"] === null || safePhoto(p["photo"] as string) !== null)
      );
    case "checkout": {
      const qr = p["qr"] as { src?: unknown } | null;
      return (
        (p["amount"] === null || typeof p["amount"] === "number") &&
        (qr === null || (typeof qr === "object" && safePhoto(qr.src as string) !== null))
      );
    }
    case "otp":
      return str(p["code"]) && /^\d{6}$/.test(p["code"] as string);
    case "consent": {
      const d = p["detail"] as Record<string, unknown> | null;
      return (
        str(p["facility"]) &&
        str(p["asker"]) &&
        ["choices", "detail", "done", "declined"].includes(p["step"] as string) &&
        (p["selected"] === null ||
          ["all", "recent", "details"].includes(p["selected"] as string)) &&
        strOrNull(p["until"]) &&
        (d === null ||
          (typeof d === "object" &&
            strArray(d["details"]) &&
            strArray(d["records"]) &&
            typeof d["sensitiveLeftOut"] === "boolean" &&
            str(d["from"]) &&
            str(d["duration"]) &&
            str(d["agreedBy"])))
      );
    }
    case "prescription":
      return (
        Array.isArray(p["medicines"]) &&
        (p["medicines"] as unknown[]).every(
          (m) =>
            str((m as { name?: unknown })?.name) &&
            str((m as { instruction?: unknown }).instruction),
        ) &&
        strArray(p["tests"]) &&
        strOrNull(p["followUp"])
      );
    default:
      return false;
  }
}

/** Checks any message from the channel. */
export function isCounterMessage(v: unknown): v is CounterMessage {
  const m = v as { type?: unknown; payload?: unknown; clinic?: unknown } | null;
  if (!m || typeof m !== "object") return false;
  if (m.type === "hello" || m.type === "here" || m.type === "bye") return true;
  if (m.type === "show") return isCounterPayload(m.payload);
  if (m.type === "clear") return m.clinic === undefined || isClinic(m.clinic);
  if (m.type === "clinic") return isClinic(m.clinic);
  return false;
}

/**
 * The view's state machine, shared by the overlay and the /counter window: shows each payload,
 * and falls back to idle on Clear or `idleMs` after the last message. Remembers the clinic in
 * memory only, so the idle screen can name it.
 */
export function createCounterScreen(
  onChange: (payload: CounterPayload) => void,
  idleMs = COUNTER_IDLE_MS,
  initialClinic: CounterClinic = { name: "", tagline: "", links: [] },
) {
  let clinic = initialClinic;
  let idleNow = true;
  let timer: ReturnType<typeof setTimeout> | null = null;
  const stop = () => {
    if (timer) clearTimeout(timer);
    timer = null;
  };
  const idle = () => {
    stop();
    idleNow = true;
    onChange(idlePayload(clinic));
  };
  return {
    show(payload: CounterPayload) {
      clinic = payload.clinic;
      stop();
      idleNow = payload.mode === "idle";
      onChange(payload);
      if (payload.mode !== "idle") {
        const long = payload.mode === "otp" || payload.mode === "consent";
        timer = setTimeout(idle, long ? Math.max(idleMs, COUNTER_LONG_IDLE_MS) : idleMs);
      }
    },
    clear(next?: CounterClinic) {
      if (next) clinic = next;
      idle();
    },
    /** Updates the clinic for the idle screen; redraws only if idle now. */
    setClinic(next: CounterClinic) {
      clinic = next;
      if (idleNow) onChange(idlePayload(clinic));
    },
    dispose: stop,
  };
}
