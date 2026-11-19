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
export function clinicDate(instant: Date = new Date()): string {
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

/** Bookable HH:MM start times on any day: 15-minute steps inside the opening sessions. */
export function slotTimes(): string[] {
  const out: string[] = [];
  for (const s of SESSIONS) {
    for (let t = s.start; t + SLOT_MINUTES <= s.end; t += SLOT_MINUTES) {
      out.push(`${pad(Math.floor(t / 60))}:${pad(t % 60)}`);
    }
  }
  return out;
}

/** Slots on `date` that have not started yet at `now` (all of them for a future day). */
export function availableSlots(date: string, now: Date = new Date()): string[] {
  const today = clinicDate(now);
  if (date < today) return [];
  if (date > today) return slotTimes();
  const nowMinutes = clinicMinutes(now);
  return slotTimes().filter((t) => {
    const [h, m] = t.split(":").map(Number) as [number, number];
    return h * 60 + m > nowMinutes;
  });
}
