/**
 * Clinic time. Swasthya Clinic runs on Asia/Kolkata, which is UTC+05:30 all year (India has no
 * daylight saving), so a fixed offset is exact. "Today" is the clinic-local calendar day,
 * whatever the device's own time zone is.
 *
 * FHIR instants are stored with the +05:30 offset. Compare instants as Dates, never as strings:
 * the server may echo a different but equal representation.
 */

export const CLINIC_TIME_ZONE = "Asia/Kolkata";
const OFFSET_MINUTES = 330;
const OFFSET = "+05:30";
const MINUTE = 60_000;
const DAY = 24 * 60 * MINUTE;

/** Opening hours for booked appointments: [start, end) in minutes after clinic midnight. */
export const SESSIONS = [
  { label: "Morning", start: 9 * 60, end: 13 * 60 },
  { label: "Evening", start: 17 * 60, end: 20 * 60 },
] as const;
export const SLOT_MINUTES = 15;

const pad = (n: number) => String(n).padStart(2, "0");

/** The instant shifted so its UTC fields read as clinic-local wall time. */
function wall(instant: Date): Date {
  return new Date(instant.getTime() + OFFSET_MINUTES * MINUTE);
}

/** Clinic-local calendar date (YYYY-MM-DD) of an instant. */
export function clinicDate(instant: Date = clinicNow()): string {
  const w = wall(instant);
  return `${w.getUTCFullYear()}-${pad(w.getUTCMonth() + 1)}-${pad(w.getUTCDate())}`;
}

/** Clinic-local wall time (HH:MM, 24 h) of an instant. */
export function clinicClock(instant: Date): string {
  const w = wall(instant);
  return `${pad(w.getUTCHours())}:${pad(w.getUTCMinutes())}`;
}

/** Minutes after clinic-local midnight. */
export function clinicMinutes(instant: Date): number {
  const w = wall(instant);
  return w.getUTCHours() * 60 + w.getUTCMinutes();
}

/** A FHIR instant for a clinic-local date and HH:MM, e.g. 2026-11-19T09:15:00+05:30. */
export function clinicInstant(date: string, time: string): string {
  return `${date}T${time}:00${OFFSET}`;
}

/** The instant as a FHIR instant string with the clinic offset, to the second. */
export function toClinicIso(instant: Date): string {
  const w = wall(instant);
  return (
    `${w.getUTCFullYear()}-${pad(w.getUTCMonth() + 1)}-${pad(w.getUTCDate())}` +
    `T${pad(w.getUTCHours())}:${pad(w.getUTCMinutes())}:${pad(w.getUTCSeconds())}${OFFSET}`
  );
}

/** Adds whole days to a YYYY-MM-DD date. */
export function addDays(date: string, days: number): string {
  const [y, m, d] = date.split("-").map(Number) as [number, number, number];
  const next = new Date(Date.UTC(y, m - 1, d) + days * DAY);
  return `${next.getUTCFullYear()}-${pad(next.getUTCMonth() + 1)}-${pad(next.getUTCDate())}`;
}

/** The clinic-local day as a half-open instant range [start, end), for date searches. */
export function clinicDayBounds(date: string): { start: string; end: string } {
  return { start: clinicInstant(date, "00:00"), end: clinicInstant(addDays(date, 1), "00:00") };
}

/** Parses a FHIR dateTime/instant; null when missing or invalid. */
export function parseInstant(value: string | undefined | null): Date | null {
  if (!value) return null;
  const d = new Date(value);
  return Number.isNaN(d.getTime()) ? null : d;
}

/** Whole minutes from `from` to `to` (never negative). */
export function minutesBetween(from: Date, to: Date): number {
  return Math.max(0, Math.floor((to.getTime() - from.getTime()) / MINUTE));
}

/** "9:05 am" style clinic-local time. */
export function formatClinicTime(instant: Date | null): string {
  if (!instant) return "—";
  const w = wall(instant);
  const h = w.getUTCHours();
  const suffix = h < 12 ? "am" : "pm";
  return `${h % 12 === 0 ? 12 : h % 12}:${pad(w.getUTCMinutes())} ${suffix}`;
}

/** "45 min" or "1 h 05 min". */
export function formatDuration(minutes: number | null): string {
  if (minutes === null) return "—";
  if (minutes < 60) return `${minutes} min`;
  return `${Math.floor(minutes / 60)} h ${pad(minutes % 60)} min`;
}

const WEEKDAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
const MONTHS = [
  "January",
  "February",
  "March",
  "April",
  "May",
  "June",
  "July",
  "August",
  "September",
  "October",
  "November",
  "December",
];

/** "Thursday, 19 November" for a YYYY-MM-DD date. */
export function formatClinicDay(date: string): string {
  const [y, m, d] = date.split("-").map(Number) as [number, number, number];
  const weekday = WEEKDAYS[new Date(Date.UTC(y, m - 1, d)).getUTCDay()];
  return `${weekday}, ${d} ${MONTHS[m - 1]}`;
}

// ---------------------------------------------------------------------------------------------
// Opening hours (spec 07 D2). The clinic's hours live on its Location (hoursOfOperation, read in
// clinic-settings.ts); SESSIONS above is only the fallback when the Location has none.

export const WEEKDAYS_FHIR = ["mon", "tue", "wed", "thu", "fri", "sat", "sun"] as const;
export type Weekday = (typeof WEEKDAYS_FHIR)[number];

/** One opening session, clinic-local "HH:MM" [start, end). */
export interface Session {
  start: string;
  end: string;
}

/** The clinic's week: each weekday's sessions in order; none = closed. */
export type OpeningHours = Record<Weekday, Session[]>;

/** "HH:MM" → minutes after midnight; NaN when malformed. */
export function hhmmMinutes(hhmm: string): number {
  const m = /^(\d{2}):(\d{2})(?::\d{2})?$/.exec(hhmm);
  if (!m) return NaN;
  const h = Number(m[1]);
  const min = Number(m[2]);
  return h < 24 && min < 60 ? h * 60 + min : NaN;
}

/** The FHIR weekday code of a YYYY-MM-DD date. */
export function weekdayOf(date: string): Weekday {
  const [y, m, d] = date.split("-").map(Number) as [number, number, number];
  // getUTCDay: 0 = Sunday.
  return WEEKDAYS_FHIR[(new Date(Date.UTC(y, m - 1, d)).getUTCDay() + 6) % 7]!;
}

/** The sessions on `date` as minute ranges: the clinic's hours, or SESSIONS when it has none. */
function sessionsOn(date: string, hours: OpeningHours | null | undefined) {
  if (!hours) return SESSIONS.map((s) => ({ start: s.start, end: s.end }));
  return hours[weekdayOf(date)]
    .map((s) => ({ start: hhmmMinutes(s.start), end: hhmmMinutes(s.end) }))
    .filter((s) => s.start < s.end);
}

/** True when the clinic has at least one session on `date`. */
export function isOpenOn(date: string, hours: OpeningHours | null | undefined): boolean {
  return sessionsOn(date, hours).length > 0;
}

/**
 * Bookable HH:MM start times on `date`: 15-minute steps inside that day's sessions (none on a
 * closed day). Without hours (or without a date) the fallback SESSIONS apply.
 */
export function slotTimes(date?: string, hours?: OpeningHours | null): string[] {
  const sessions = date
    ? sessionsOn(date, hours)
    : SESSIONS.map((s) => ({ start: s.start, end: s.end }));
  const out: string[] = [];
  for (const s of sessions) {
    for (let t = s.start; t + SLOT_MINUTES <= s.end; t += SLOT_MINUTES) {
      out.push(`${pad(Math.floor(t / 60))}:${pad(t % 60)}`);
    }
  }
  return out;
}

/** Slots on `date` that have not started yet at `now` (all of that day's for a future day). */
export function availableSlots(
  date: string,
  hours: OpeningHours | null | undefined,
  now: Date = clinicNow(),
): string[] {
  const today = clinicDate(now);
  if (date < today) return [];
  const all = slotTimes(date, hours);
  if (date > today) return all;
  const nowMinutes = clinicMinutes(now);
  return all.filter((t) => hhmmMinutes(t) > nowMinutes);
}

// ---------------------------------------------------------------------------------------------
// The demo clinic clock (spec 12 0.1, D-048). With DEMO_CLOCK_START set (e.g. "11:00"), a
// session's clinic clock starts at that clinic time on the clinic date of sign-in and runs at
// real speed. The anchor travels in the signed session; unset, the clinic clock is real time.

/** A session's clock anchor: the real instant of sign-in and the clinic instant it maps to. */
export interface ClockAnchor {
  /** Real sign-in, ms since the epoch. */
  at: number;
  /** The clinic time at that moment, ms since the epoch. */
  start: number;
}

/** DEMO_CLOCK_START as "HH:MM", or null when unset or not a valid clinic time. */
export function parseDemoClockStart(value: string | undefined | null): string | null {
  const text = value?.trim() ?? "";
  if (!text) return null;
  const minutes = hhmmMinutes(text.length === 4 ? `0${text}` : text);
  if (Number.isNaN(minutes)) return null;
  return `${pad(Math.floor(minutes / 60))}:${pad(minutes % 60)}`;
}

/** The anchor for a sign-in at real `now`: `start` (HH:MM) on the clinic date of `now`. */
export function demoClockAnchor(start: string, now: Date): ClockAnchor {
  return {
    at: now.getTime(),
    start: new Date(clinicInstant(clinicDate(now), start)).getTime(),
  };
}

/**
 * The anchor a sign-in at real `now` reuses: the browser's earlier one when it is for today's
 * clinic date (its clock keeps running across sign-out and sign-in), else null (start afresh).
 */
export function reusableClockAnchor(
  previous: ClockAnchor | null | undefined,
  now: Date,
): ClockAnchor | null {
  if (!previous) return null;
  return clinicDate(new Date(previous.start)) === clinicDate(now) ? previous : null;
}

/** The clinic time for an anchor at real `real` (real time itself without an anchor). */
export function clinicNowFrom(anchor: ClockAnchor | null | undefined, real: Date = new Date()) {
  return anchor ? new Date(real.getTime() + anchor.start - anchor.at) : real;
}

/** A valid anchor from untrusted JSON, or null. */
export function readClockAnchor(value: unknown): ClockAnchor | null {
  const v = value as Partial<ClockAnchor> | null;
  if (!v || typeof v !== "object") return null;
  if (!Number.isFinite(v.at) || !Number.isFinite(v.start)) return null;
  return { at: v.at!, start: v.start! };
}

// The browser's clock: set from GET /api/session (and on sign-in). Never set on the server, which
// computes clinic time from the request's session (clinicNowFrom).
let browserAnchor: ClockAnchor | null = null;
const listeners = new Set<() => void>();

/** Sets (or clears) this browser's clinic clock; no-op on the server. */
export function setClinicClock(anchor: ClockAnchor | null): void {
  if (typeof window === "undefined") return;
  const same =
    anchor === browserAnchor ||
    (anchor &&
      browserAnchor &&
      anchor.at === browserAnchor.at &&
      anchor.start === browserAnchor.start);
  if (same) return;
  browserAnchor = anchor;
  for (const listener of listeners) listener();
}

/** Called whenever the browser's clinic clock is set or cleared; returns the unsubscribe. */
export function subscribeClinicClock(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

/** True when this browser runs on a demo clock. */
export function isDemoClock(): boolean {
  return browserAnchor !== null;
}

/** "Now in the clinic": the demo clock when the session has one, real time otherwise. */
export function clinicNow(): Date {
  return clinicNowFrom(browserAnchor);
}
