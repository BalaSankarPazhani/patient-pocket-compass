/**
 * The practice dashboard's numbers (spec 09 B–D): pure functions over the slim search results
 * practice-queries.ts fetches. Everything is counted in the browser from the operational FHIR
 * server (D-036). Tested beside this file; components only render what these return.
 */
import { isDeclined } from "./checkout";
import type { PaymentMode } from "./clinic-settings";
import {
  SESSIONS,
  WEEKDAYS_FHIR,
  addDays,
  clinicDate,
  clinicDayBounds,
  clinicMinutes,
  hhmmMinutes,
  parseInstant,
  type OpeningHours,
} from "./clinic-time";

// ---------------------------------------------------------------------------------------------
// Ranges

export type RangeKey = "7" | "30" | "90";

export const RANGES: { key: RangeKey; label: string; days: number }[] = [
  { key: "7", label: "Last 7 days", days: 7 },
  { key: "30", label: "Last 30 days", days: 30 },
  { key: "90", label: "Last 90 days", days: 90 },
];

/** Clinic dates [start, end): `end` is the day after the last one. */
export interface Period {
  start: string;
  end: string;
}

export interface PracticeRange {
  key: RangeKey;
  days: number;
  current: Period;
  previous: Period;
}

/**
 * The last `days` complete days before `today` (today is still happening: the queue shows it)
 * and the period of the same length before them.
 */
export function practiceRange(key: RangeKey, today: string): PracticeRange {
  const days = RANGES.find((r) => r.key === key)?.days ?? 30;
  const start = addDays(today, -days);
  return {
    key,
    days,
    current: { start, end: today },
    previous: { start: addDays(start, -days), end: start },
  };
}

/** The period's bounds as clinic-time instants, for FHIR date searches. */
export function periodInstants(p: Period): { start: string; end: string } {
  return { start: clinicDayBounds(p.start).start, end: clinicDayBounds(p.end).start };
}

const inPeriod = (date: string, p: Period) => date >= p.start && date < p.end;

// ---------------------------------------------------------------------------------------------
// Visits

interface StatusEntry {
  status?: string;
  period?: { start?: string; end?: string };
}

export interface PracticeEncounter {
  resourceType?: string;
  id?: string;
  status?: string;
  statusHistory?: StatusEntry[];
  subject?: { reference?: string };
}

export interface PracticeVisit {
  /** Clinic date of arrival. */
  date: string;
  patientId: string | null;
  arrived: Date;
  /** First time the doctor called the patient in; null if never. */
  calledIn: Date | null;
  /** Minutes in the consulting room (every in-progress stretch), once finished; else null. */
  consult: number | null;
}

const MINUTE = 60_000;

/**
 * One row per visit from its Encounter's statusHistory. Cancelled visits are left out, and so
 * are Encounters with no arrival time (nothing to date them by).
 */
export function toPracticeVisits(encounters: PracticeEncounter[]): PracticeVisit[] {
  const out: PracticeVisit[] = [];
  for (const e of encounters) {
    if (e.status === "cancelled" || e.status === "entered-in-error") continue;
    const history = e.statusHistory ?? [];
    const arrivedEntry = history.find((h) => h.status === "arrived") ?? history[0];
    const arrived = parseInstant(arrivedEntry?.period?.start);
    if (!arrived) continue;
    const calledIn = parseInstant(
      history.find((h) => h.status === "in-progress")?.period?.start ?? null,
    );
    let consult: number | null = null;
    if (e.status === "finished" && calledIn) {
      let total = 0;
      let complete = true;
      for (const h of history.filter((x) => x.status === "in-progress")) {
        const s = parseInstant(h.period?.start);
        const end = parseInstant(h.period?.end);
        if (!s || !end) complete = false;
        else total += Math.max(0, (end.getTime() - s.getTime()) / MINUTE);
      }
      consult = complete ? Math.round(total) : null;
    }
    const ref = e.subject?.reference ?? "";
    out.push({
      date: clinicDate(arrived),
      patientId: ref.startsWith("Patient/") ? ref.slice(8) : null,
      arrived,
      calledIn,
      consult,
    });
  }
  return out.sort((a, b) => a.arrived.getTime() - b.arrived.getTime());
}

/** Minutes from arrival to being called in (never negative); null when not called in. */
export const waitOf = (v: PracticeVisit) =>
  v.calledIn
    ? Math.max(0, Math.round((v.calledIn.getTime() - v.arrived.getTime()) / MINUTE))
    : null;

/** The `q` quantile (0–1) of numbers, nearest rank; null for none. */
export function quantile(values: number[], q: number): number | null {
  if (!values.length) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const rank = Math.min(sorted.length - 1, Math.max(0, Math.ceil(q * sorted.length) - 1));
  return sorted[rank]!;
}
export const median = (values: number[]) => quantile(values, 0.5);

const numbers = (xs: (number | null)[]) => xs.filter((x): x is number => x !== null);

/**
 * Marks each visit new or returning. A patient is new at their first visit if they had no
 * Appointment before the periods (`seenBefore`) — the previous period's visits come first, so a
 * patient first seen there is returning in the current one.
 */
export function markNew(
  visits: PracticeVisit[],
  seenBefore: Set<string>,
): (PracticeVisit & { isNew: boolean })[] {
  const seen = new Set(seenBefore);
  return [...visits]
    .sort((a, b) => a.arrived.getTime() - b.arrived.getTime())
    .map((v) => {
      const isNew = v.patientId !== null && !seen.has(v.patientId);
      if (v.patientId) seen.add(v.patientId);
      return { ...v, isNew };
    });
}

// ---------------------------------------------------------------------------------------------
// Follow-ups

export interface PracticeAppointment {
  resourceType?: string;
  id?: string;
  status?: string;
  start?: string;
  requestedPeriod?: { start?: string; end?: string }[];
  reasonCode?: { text?: string }[];
  participant?: { actor?: { reference?: string; display?: string } }[];
  cancelationReason?: { text?: string };
}

export type FollowUpOutcome = "kept" | "missed" | "overdue" | "declined" | "due";

export interface FollowUpRow {
  id: string;
  outcome: FollowUpOutcome;
  /** Last day of the window the doctor asked for. */
  due: string;
  reason: string;
  patientId: string | null;
  patientName: string;
}

/**
 * What became of each follow-up: kept (came), missed (booked, didn't come), overdue (window over,
 * never booked), declined (the patient told the desk no, spec 09c B) or still due (window not over
 * yet, or booked for a day still to come). Other cancelled follow-ups are left out.
 */
export function classifyFollowUps(appts: PracticeAppointment[], today: string): FollowUpRow[] {
  const rows: FollowUpRow[] = [];
  for (const a of appts) {
    if (!a.id || a.status === "entered-in-error") continue;
    if (a.status === "cancelled" && !isDeclined(a)) continue;
    const window = a.requestedPeriod?.[0];
    const due = window?.end?.slice(0, 10) ?? window?.start?.slice(0, 10);
    if (!due) continue;
    let outcome: FollowUpOutcome;
    if (isDeclined(a)) outcome = "declined";
    else if (["fulfilled", "arrived", "checked-in"].includes(a.status ?? "")) outcome = "kept";
    else if (a.status === "noshow") outcome = "missed";
    else if (a.status === "booked") {
      const day = a.start ? clinicDate(new Date(a.start)) : null;
      outcome = day && day < today ? "missed" : "due";
    } else outcome = due < today ? "overdue" : "due";
    const patient = a.participant?.find((p) => p.actor?.reference?.startsWith("Patient/"))?.actor;
    rows.push({
      id: a.id,
      outcome,
      due,
      reason: a.reasonCode?.[0]?.text ?? "Follow-up",
      patientId: patient?.reference?.slice(8) ?? null,
      patientName: patient?.display ?? "Patient",
    });
  }
  return rows;
}

export interface FollowUpSummary {
  kept: number;
  missed: number;
  overdue: number;
  declined: number;
  /** Still due today (not limited to the period). */
  due: number;
  /** Kept as a share of the follow-ups whose window ended in the period; null when none did. */
  keptRate: number | null;
  /** Overdue follow-ups of the period, most recently due first: the desk's call list. */
  overdueList: FollowUpRow[];
}

/** Follow-ups whose window ended in the period, plus everything still due. */
export function followUpSummary(rows: FollowUpRow[], period: Period): FollowUpSummary {
  const ended = rows.filter((r) => r.outcome !== "due" && inPeriod(r.due, period));
  const count = (o: FollowUpOutcome) => ended.filter((r) => r.outcome === o).length;
  const closed = count("kept") + count("missed") + count("overdue") + count("declined");
  return {
    kept: count("kept"),
    missed: count("missed"),
    overdue: count("overdue"),
    declined: count("declined"),
    due: rows.filter((r) => r.outcome === "due").length,
    keptRate: closed ? count("kept") / closed : null,
    overdueList: ended
      .filter((r) => r.outcome === "overdue")
      .sort((a, b) => b.due.localeCompare(a.due)),
  };
}

// ---------------------------------------------------------------------------------------------
// Headline tiles

export interface NoShowCounts {
  /** Booked appointments whose day came (fulfilled, no-show or arrived). */
  booked: number;
  noShows: number;
}

export interface PeriodSummary {
  visits: number;
  newPatients: number;
  /** New patients as a share of visits. */
  newShare: number | null;
  medianWait: number | null;
  /** Visits with both an arrival and a call-in time. */
  waitBase: number;
  medianConsult: number | null;
  consultBase: number;
  noShowRate: number | null;
  noShowBase: number;
  followUpsKept: number | null;
  followUpBase: number;
}

export function summarise(
  visits: (PracticeVisit & { isNew: boolean })[],
  noShows: NoShowCounts | null,
  followUps: FollowUpSummary | null,
): PeriodSummary {
  const waits = numbers(visits.map(waitOf));
  const consults = numbers(visits.map((v) => v.consult));
  const newPatients = visits.filter((v) => v.isNew).length;
  return {
    visits: visits.length,
    newPatients,
    newShare: visits.length ? newPatients / visits.length : null,
    medianWait: median(waits),
    waitBase: waits.length,
    medianConsult: median(consults),
    consultBase: consults.length,
    noShowRate: noShows && noShows.booked ? noShows.noShows / noShows.booked : null,
    noShowBase: noShows?.booked ?? 0,
    followUpsKept: followUps?.keptRate ?? null,
    followUpBase: followUps
      ? followUps.kept + followUps.missed + followUps.overdue + followUps.declined
      : 0,
  };
}

export interface Change {
  /** "▲ 12%" / "▼ 3 min" / "no change". */
  text: string;
  /** True if the change is good news, false if bad, null when there is nothing to compare. */
  better: boolean | null;
  direction: "up" | "down" | "same" | null;
}

/**
 * A tile's change on the previous period. `kind` says how to express it: relative % for counts,
 * minutes for durations, percentage points for rates. `goodWhen` decides the colour: more visits
 * is good, a longer wait is bad, a longer consult is neither.
 */
export function compare(
  current: number | null,
  previous: number | null,
  kind: "count" | "minutes" | "rate",
  goodWhen: "higher" | "lower" | "neither",
): Change {
  if (current === null || previous === null || (kind === "count" && previous === 0)) {
    return { text: "no earlier data", better: null, direction: null };
  }
  const diff = current - previous;
  const size =
    kind === "count"
      ? Math.round((Math.abs(diff) / previous) * 100)
      : kind === "rate"
        ? Math.round(Math.abs(diff) * 100)
        : Math.round(Math.abs(diff));
  if (size === 0) return { text: "no change", better: null, direction: "same" };
  const unit = kind === "count" ? "%" : kind === "rate" ? " pts" : " min";
  const direction = diff > 0 ? "up" : "down";
  return {
    text: `${direction === "up" ? "▲" : "▼"} ${size}${unit}`,
    better: goodWhen === "neither" ? null : (direction === "up") === (goodWhen === "higher"),
    direction,
  };
}

// ---------------------------------------------------------------------------------------------
// Charts

const WEEKDAY_NAMES = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
const WEEKDAY_PLURAL = [
  "Sundays",
  "Mondays",
  "Tuesdays",
  "Wednesdays",
  "Thursdays",
  "Fridays",
  "Saturdays",
];
/** 0 = Sunday … 6 = Saturday, for a clinic date. */
export const weekdayIndex = (date: string) => new Date(`${date}T00:00:00Z`).getUTCDay();

export interface DayRow {
  date: string;
  /** "Mon 16 Nov" */
  label: string;
  weekend: boolean;
  newVisits: number;
  returning: number;
  total: number;
  medianWait: number | null;
  p90Wait: number | null;
}

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
export function dayLabel(date: string): string {
  const [, m, d] = date.split("-").map(Number);
  return `${WEEKDAY_NAMES[weekdayIndex(date)]} ${d} ${MONTHS[m! - 1]}`;
}

/** One row per clinic day of the period that had visits (closed days are absent). */
export function dailyRows(
  visits: (PracticeVisit & { isNew: boolean })[],
  period: Period,
): DayRow[] {
  const byDay = new Map<string, (PracticeVisit & { isNew: boolean })[]>();
  for (const v of visits) {
    if (!inPeriod(v.date, period)) continue;
    byDay.set(v.date, [...(byDay.get(v.date) ?? []), v]);
  }
  return [...byDay.entries()]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([date, vs]) => {
      const waits = numbers(vs.map(waitOf));
      const wd = weekdayIndex(date);
      const newVisits = vs.filter((v) => v.isNew).length;
      return {
        date,
        label: dayLabel(date),
        weekend: wd === 0 || wd === 6,
        newVisits,
        returning: vs.length - newVisits,
        total: vs.length,
        medianWait: median(waits),
        p90Wait: quantile(waits, 0.9),
      };
    });
}

/** "Mondays are 38% busier than the average day", from the clinic days' totals. */
export function busiestDayTakeaway(rows: DayRow[]): string | null {
  if (rows.length < 3) return null;
  const average = rows.reduce((s, r) => s + r.total, 0) / rows.length;
  const byWeekday = new Map<number, number[]>();
  for (const r of rows) {
    const wd = weekdayIndex(r.date);
    byWeekday.set(wd, [...(byWeekday.get(wd) ?? []), r.total]);
  }
  let best: [number, number] | null = null;
  for (const [wd, totals] of byWeekday) {
    const avg = totals.reduce((s, x) => s + x, 0) / totals.length;
    if (!best || avg > best[1]) best = [wd, avg];
  }
  if (!best || average === 0) return null;
  const pct = Math.round((best[1] / average - 1) * 100);
  if (pct < 5) return `Visits are spread evenly across the week (${Math.round(average)} a day).`;
  return `${WEEKDAY_PLURAL[best[0]]} are ${pct}% busier than the average day (${Math.round(average)} visits).`;
}

export interface HeatCell {
  weekday: number;
  hour: number;
  /** Average arrivals in that hour on that weekday's clinic days. */
  average: number;
  total: number;
}

/**
 * Arrivals by weekday × hour, averaged over each weekday's clinic days. Only open hours appear:
 * `openHours(weekday)` lists the hours the clinic is open on that day.
 */
export function arrivalHeatmap(
  visits: PracticeVisit[],
  period: Period,
  openHours: (weekday: number) => number[],
): { weekdays: number[]; hours: number[]; cells: HeatCell[] } {
  const inRange = visits.filter((v) => inPeriod(v.date, period));
  const daysPerWeekday = new Map<number, Set<string>>();
  const counts = new Map<string, number>();
  for (const v of inRange) {
    const wd = weekdayIndex(v.date);
    if (!daysPerWeekday.has(wd)) daysPerWeekday.set(wd, new Set());
    daysPerWeekday.get(wd)!.add(v.date);
    // Someone at the door before opening counts in the first open hour (and so on).
    const open = openHours(wd);
    const raw = Math.floor(clinicMinutes(v.arrived) / 60);
    const hour = open.length
      ? open.reduce((best, h) => (Math.abs(h - raw) < Math.abs(best - raw) ? h : best), open[0]!)
      : raw;
    counts.set(`${wd}-${hour}`, (counts.get(`${wd}-${hour}`) ?? 0) + 1);
  }
  const weekdays = [1, 2, 3, 4, 5, 6, 0].filter((wd) => openHours(wd).length > 0);
  const hours = [...new Set(weekdays.flatMap(openHours))].sort((a, b) => a - b);
  const cells: HeatCell[] = [];
  for (const wd of weekdays) {
    const open = new Set(openHours(wd));
    const days = daysPerWeekday.get(wd)?.size ?? 0;
    for (const hour of hours) {
      if (!open.has(hour)) continue;
      const total = counts.get(`${wd}-${hour}`) ?? 0;
      cells.push({ weekday: wd, hour, total, average: days ? total / days : 0 });
    }
  }
  return { weekdays, hours, cells };
}

/**
 * The hours (0–23) the clinic is open on a weekday (0 = Sunday), from its opening hours: 09:00–13:00
 * gives 9, 10, 11, 12. Without hours, the fallback sessions apply every day but Sunday.
 */
export function openHoursFrom(hours: OpeningHours | null): (weekday: number) => number[] {
  return (weekday) => {
    const sessions = hours
      ? hours[WEEKDAYS_FHIR[(weekday + 6) % 7]!].map((s) => ({
          start: hhmmMinutes(s.start),
          end: hhmmMinutes(s.end),
        }))
      : weekday === 0
        ? []
        : SESSIONS.map((s) => ({ start: s.start, end: s.end }));
    const out = new Set<number>();
    for (const { start, end } of sessions) {
      for (let h = Math.floor(start / 60); h * 60 < end; h++) out.add(h);
    }
    return [...out].sort((a, b) => a - b);
  };
}

/** "9 am", "6 pm" */
export function hourLabel(hour: number): string {
  const h = hour % 12 === 0 ? 12 : hour % 12;
  return `${h} ${hour < 12 ? "am" : "pm"}`;
}

export function busiestHourTakeaway(cells: HeatCell[]): string | null {
  const best = [...cells].sort((a, b) => b.average - a.average)[0];
  if (!best || best.average === 0) return null;
  return (
    `Busiest hour: ${WEEKDAY_PLURAL[best.weekday]} ${hourLabel(best.hour)}–${hourLabel(best.hour + 1)}, ` +
    `about ${Math.round(best.average)} arrivals.`
  );
}

export function waitTakeaway(rows: DayRow[], limit = 30): string | null {
  const withWait = rows.filter((r) => r.p90Wait !== null);
  if (!withWait.length) return null;
  const over = withWait.filter((r) => r.p90Wait! > limit).length;
  if (over === 0) return `On every clinic day, 9 in 10 patients were seen within ${limit} minutes.`;
  return `On ${over} of ${withWait.length} clinic days, 1 patient in 10 waited more than ${limit} minutes.`;
}

// ---------------------------------------------------------------------------------------------
// Diagnoses

export interface PracticeCondition {
  resourceType?: string;
  code?: { coding?: { system?: string; code?: string; display?: string }[]; text?: string };
  recordedDate?: string;
}

export interface DiagnosisRow {
  key: string;
  label: string;
  count: number;
  previous: number;
  change: Change;
}

const SNOMED = "http://snomed.info/sct";

/** The diagnosis a Condition names: its SNOMED code when it has one, else its text. */
function diagnosisOf(c: PracticeCondition): { key: string; label: string } | null {
  const coding = c.code?.coding?.find((x) => x.system === SNOMED && x.code);
  const label = c.code?.text?.trim() || coding?.display?.trim();
  if (coding?.code) return { key: `sct:${coding.code}`, label: label || coding.code };
  if (label) return { key: `text:${label.toLowerCase()}`, label };
  return null;
}

/** The `n` diagnoses made most in the current period, with the previous period's count. */
export function topDiagnoses(
  conditions: PracticeCondition[],
  range: Pick<PracticeRange, "current" | "previous">,
  n = 10,
): { rows: DiagnosisRow[]; total: number; previousTotal: number } {
  const tally = (p: Period) => {
    const counts = new Map<string, { label: string; count: number }>();
    let total = 0;
    for (const c of conditions) {
      const when = parseInstant(c.recordedDate);
      if (!when || !inPeriod(clinicDate(when), p)) continue;
      const d = diagnosisOf(c);
      if (!d) continue;
      total += 1;
      const row = counts.get(d.key) ?? { label: d.label, count: 0 };
      row.count += 1;
      counts.set(d.key, row);
    }
    return { counts, total };
  };
  const now = tally(range.current);
  const before = tally(range.previous);
  const rows = [...now.counts.entries()]
    .sort((a, b) => b[1].count - a[1].count || a[1].label.localeCompare(b[1].label))
    .slice(0, n)
    .map(([key, { label, count }]) => {
      const previous = before.counts.get(key)?.count ?? 0;
      return {
        key,
        label,
        count,
        previous,
        change: before.total
          ? compare(count, previous, "count", "higher")
          : compare(null, null, "count", "higher"),
      };
    });
  return { rows, total: now.total, previousTotal: before.total };
}

export function diagnosisTakeaway(rows: DiagnosisRow[], days: number): string | null {
  if (!rows.length) return null;
  const rising = rows
    .filter((r) => r.previous >= 5 && r.count > r.previous)
    .sort((a, b) => b.count / b.previous - a.count / a.previous)[0];
  if (rising) {
    const pct = Math.round((rising.count / rising.previous - 1) * 100);
    if (pct >= 20) return `${rising.label} is up ${pct}% on the previous ${days} days.`;
  }
  return `${rows[0]!.label} was the most common diagnosis (${rows[0]!.count}).`;
}

// ---------------------------------------------------------------------------------------------
// Money (spec 09 D): only what the clinic's payment setting records

export interface PracticeInvoice {
  resourceType?: string;
  date?: string;
  totalGross?: { value?: number; currency?: string };
  note?: { text?: string }[];
}

export interface MoneyDay {
  date: string;
  label: string;
  /** Rupees collected (amounts mode). */
  collected: number;
  /** Visits marked paid. */
  paid: number;
  /** Visits with no payment record (paid-flag mode). */
  unpaid: number;
}

export interface MoneySummary {
  mode: Exclude<PaymentMode, "off">;
  paidVisits: number;
  paidShare: number | null;
  total: number;
  averagePerVisit: number | null;
  cash: number;
  upi: number;
  waived: number;
  days: MoneyDay[];
  /** First day with an amount, when the period also has payments recorded without one. */
  amountsFrom: string | null;
}

/** "Paid by Cash" / "Paid by UPI" in the Invoice note (checkout.ts writes it). */
function methodOf(inv: PracticeInvoice): "cash" | "upi" | null {
  const text = inv.note?.map((n) => n.text ?? "").join(" ") ?? "";
  if (/\bUPI\b/i.test(text)) return "upi";
  if (/\bcash\b/i.test(text)) return "cash";
  return null;
}

export function moneySummary(
  invoices: PracticeInvoice[],
  visitDays: DayRow[],
  period: Period,
  mode: Exclude<PaymentMode, "off">,
): MoneySummary {
  const dated = invoices
    .map((inv) => ({ inv, when: parseInstant(inv.date) }))
    .filter((x): x is { inv: PracticeInvoice; when: Date } => x.when !== null)
    .map(({ inv, when }) => ({ inv, date: clinicDate(when) }))
    .filter((x) => inPeriod(x.date, period));
  const amountOf = (inv: PracticeInvoice) =>
    typeof inv.totalGross?.value === "number" &&
    (!inv.totalGross.currency || inv.totalGross.currency === "INR")
      ? inv.totalGross.value
      : null;
  const visits = visitDays.reduce((s, d) => s + d.total, 0);
  const byDay = new Map<string, { collected: number; paid: number }>();
  for (const { inv, date } of dated) {
    const row = byDay.get(date) ?? { collected: 0, paid: 0 };
    row.paid += 1;
    row.collected += mode === "amounts" ? (amountOf(inv) ?? 0) : 0;
    byDay.set(date, row);
  }
  const dates = [...new Set([...visitDays.map((d) => d.date), ...byDay.keys()])].sort();
  const days = dates.map((date) => {
    const row = byDay.get(date) ?? { collected: 0, paid: 0 };
    const total = visitDays.find((d) => d.date === date)?.total ?? 0;
    return {
      date,
      label: dayLabel(date),
      collected: row.collected,
      paid: row.paid,
      unpaid: Math.max(0, total - row.paid),
    };
  });
  let total = 0;
  let cash = 0;
  let upi = 0;
  let waived = 0;
  let amountsFrom: string | null = null;
  let withoutAmount = 0;
  if (mode === "amounts") {
    for (const { inv, date } of [...dated].sort((a, b) => a.date.localeCompare(b.date))) {
      const amount = amountOf(inv);
      if (amount === null) {
        withoutAmount += 1;
        continue;
      }
      if (!amountsFrom || date < amountsFrom) amountsFrom = date;
      total += amount;
      if (amount === 0) waived += 1;
      else if (methodOf(inv) === "cash") cash += amount;
      else if (methodOf(inv) === "upi") upi += amount;
    }
  }
  return {
    mode,
    paidVisits: dated.length,
    paidShare: visits ? Math.min(1, dated.length / visits) : null,
    total,
    averagePerVisit: mode === "amounts" && visits ? total / visits : null,
    cash,
    upi,
    waived,
    days,
    amountsFrom:
      withoutAmount > 0 && amountsFrom && amountsFrom > period.start ? amountsFrom : null,
  };
}

/** "42%" */
export const formatShare = (x: number | null) => (x === null ? "—" : `${Math.round(x * 100)}%`);

/** "1,240" in Indian digit grouping. */
export const formatCount = (n: number) => n.toLocaleString("en-IN");
