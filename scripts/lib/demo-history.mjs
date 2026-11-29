// A believable past for the practice dashboard (spec 09 A): the plan of 60 clinic days of
// finished visits, the FHIR resources for it, and what `--clear` deletes. Pure and seeded
// (the same `today` and seed give the same history); seed-demo-history.mjs does the I/O.
//
// Every resource carries meta.tag https://phoenix-clinic.lovable.app/tag|demo-history (never
// `demo` or `demo-cast`), so clearing a demo day can't touch history and clearing history can't
// touch a demo day or the cast.

import { randomUUID } from "node:crypto";
import { demoEmail, nameDealer } from "./demo-names.mjs";
import { INVOICE_ENCOUNTER_URL } from "./demo-day-clear.mjs";
import {
  MRN_SYSTEM,
  demoMobile,
  demoTelecom,
  displayName,
  historyHasMobile,
  vitalSignObservations,
} from "./demo-cast.mjs";
import { TAG_SYSTEM, TOKEN_SYSTEM } from "./fhir.mjs";

export const HISTORY_TAG = {
  system: TAG_SYSTEM,
  code: "demo-history",
  display: "Phoenix demo history",
};
export const BIRTHDATE_ESTIMATED_URL =
  "https://phoenix-clinic.lovable.app/StructureDefinition/birthdate-estimated";
const SNOMED = "http://snomed.info/sct";
const APPOINTMENT_TYPE_SYSTEM = "http://terminology.hl7.org/CodeSystem/v2-0276";
const TYPE_DISPLAY = {
  WALKIN: "A previously unscheduled walk-in visit",
  ROUTINE: "Routine appointment - default if not valued",
  FOLLOWUP: "A follow up visit from a previous appointment",
};
const WEEKDAYS = ["sun", "mon", "tue", "wed", "thu", "fri", "sat"];
const SLOT = 15;

export const hasHistoryTag = (r) =>
  r?.meta?.tag?.some((t) => t.system === TAG_SYSTEM && t.code === HISTORY_TAG.code) ?? false;

// ---------------------------------------------------------------------------------------------
// Randomness and dates

/** mulberry32: a small seeded PRNG, so a run is reproducible. */
export function rng(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
const int = (r, lo, hi) => lo + Math.floor(r() * (hi - lo + 1));
const pick = (r, list) => list[Math.floor(r() * list.length)];
function weighted(r, pairs) {
  const total = pairs.reduce((s, [, w]) => s + w, 0);
  let x = r() * total;
  for (const [item, w] of pairs) {
    x -= w;
    if (x < 0) return item;
  }
  return pairs[pairs.length - 1][0];
}

const pad = (n) => String(n).padStart(2, "0");
export function addDays(date, n) {
  const [y, m, d] = date.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, d + n)).toISOString().slice(0, 10);
}
export const weekdayOf = (date) => WEEKDAYS[new Date(`${date}T00:00:00Z`).getUTCDay()];
const daysBetween = (a, b) =>
  Math.round((Date.parse(`${b}T00:00:00Z`) - Date.parse(`${a}T00:00:00Z`)) / 86_400_000);
/** "2026-11-20T10:05:00+05:30" for a clinic date and minutes after midnight. */
export const clinicIso = (date, minutes) =>
  `${date}T${pad(Math.floor(minutes / 60))}:${pad(minutes % 60)}:00+05:30`;
const hhmm = (t) => {
  const [h, m] = t.split(":").map(Number);
  return h * 60 + m;
};

/** The clinic's sessions per weekday (minutes) from Location.hoursOfOperation. */
export function sessionsByWeekday(hoursOfOperation) {
  const week = Object.fromEntries(WEEKDAYS.map((d) => [d, []]));
  for (const e of hoursOfOperation ?? []) {
    const start = hhmm(e.allDay ? "00:00" : (e.openingTime ?? ""));
    const end = hhmm(e.allDay ? "23:59" : (e.closingTime ?? ""));
    if (!(start < end)) continue;
    for (const d of e.daysOfWeek ?? []) week[d]?.push([start, end]);
  }
  for (const d of WEEKDAYS) week[d].sort((a, b) => a[0] - b[0]);
  return week;
}

/** The `count` open clinic days before `today` (never today), oldest first. */
export function clinicDays(today, sessions, count = 60) {
  const days = [];
  for (let d = addDays(today, -1); days.length < count; d = addDays(d, -1)) {
    if (sessions[weekdayOf(d)]?.length) days.unshift(d);
    if (daysBetween(d, today) > count * 3) break;
  }
  return days;
}

// ---------------------------------------------------------------------------------------------
// The people

const PLACES = [
  ["Lawspet", "605008"],
  ["Muthialpet", "605003"],
  ["Mudaliarpet", "605004"],
  ["Reddiarpalayam", "605010"],
  ["Ariyankuppam", "605007"],
  ["White Town", "605001"],
  ["Saram", "605013"],
  ["Villianur", "605110"],
  ["Kalapet", "605014"],
  ["Ozhukarai", "605010"],
  ["Nellithope", "605005"],
  ["Kosapalayam", "605013"],
  ["Uppalam", "605001"],
  ["Thattanchavady", "605009"],
  ["Murungapakkam", "605004"],
  ["Kottakuppam", "605104"],
];

/**
 * A Swasthya patient. The name comes from the dealer (lib/demo-names.mjs, spec 12 A3): Tamil with
 * initials; Kerala Hindu, Christian and Muslim; Pondicherry Tamil Christian, French-Tamil and
 * Muslim — each with its own surnames, dealt in MRN order.
 */
function makePerson(r, mrn, names) {
  const gender = r() < 0.52 ? "female" : "male";
  const { initials, given, family, text } = names.next(mrn, gender);
  // Ages 1–85, adults most often (an OPD in Pondicherry).
  const band = weighted(r, [
    [[1, 12], 14],
    [[13, 25], 15],
    [[26, 45], 28],
    [[46, 65], 30],
    [[66, 85], 13],
  ]);
  const age = int(r, band[0], band[1]);
  const [place, pin] = pick(r, PLACES);
  const email = age >= 18 && r() < 0.06 ? demoEmail({ given, family }, mrn) : null;
  return {
    gender,
    initials,
    given,
    family,
    text,
    age,
    estimated: age >= 50 ? r() < 0.25 : r() < 0.04,
    address: `${place}, Puducherry ${pin}`,
    email,
  };
}

// ---------------------------------------------------------------------------------------------
// Diagnoses (SNOMED CT, all checked active on tx.fhir.org, codes as in finish-visit.ts)

/** [code, label, SNOMED display, complaint, weight, monsoon factor, suspected] */
const ACUTE = [
  ["34014006", "Viral fever", "Viral disease", "Fever with body ache", 14, 2.2],
  [
    "54150009",
    "Upper respiratory tract infection",
    "Upper respiratory infection",
    "Cold and cough",
    12,
    1.5,
  ],
  ["195662009", "Acute viral pharyngitis", "Acute viral pharyngitis", "Sore throat", 5, 1.2],
  ["10509002", "Acute bronchitis", "Acute bronchitis", "Cough with phlegm", 4, 1.3],
  ["25374005", "Acute gastroenteritis", "Gastroenteritis", "Loose stools and vomiting", 8, 1.4],
  ["38362002", "Dengue fever", "Dengue", "High fever and body pain", 0.5, 7, true],
  ["4834000", "Typhoid fever", "Typhoid fever", "Fever for a week", 1, 1.2, true],
  [
    "68566005",
    "Urinary tract infection",
    "Urinary tract infectious disease",
    "Burning while passing urine",
    5,
    1,
  ],
  ["61582004", "Allergic rhinitis", "Allergic rhinitis", "Sneezing and running nose", 4, 1.2],
  ["4556007", "Gastritis", "Gastritis", "Burning in the stomach", 7, 1],
  [
    "235595009",
    "Gastro-oesophageal reflux disease",
    "Gastroesophageal reflux disease",
    "Acidity after food",
    3,
    1,
  ],
  ["9826008", "Conjunctivitis", "Conjunctivitis", "Red, watering eyes", 2.5, 1.6],
  ["47382004", "Fungal skin infection", "Dermatophytosis", "Itchy rash", 4, 1.4],
  [
    "128869009",
    "Scabies",
    "Infestation by Sarcoptes scabiei var hominis",
    "Itching at night",
    1.5,
    1,
  ],
  ["279039007", "Low back pain", "Low back pain", "Back pain", 5, 1],
  ["37796009", "Migraine", "Migraine", "Headache", 2.5, 1],
  ["404640003", "Dizziness", "Dizziness", "Giddiness", 2, 1],
].map(([code, label, display, complaint, weight, monsoon, suspected]) => ({
  code,
  label,
  display,
  complaint,
  weight,
  monsoon,
  suspected: Boolean(suspected),
  chronic: false,
}));

/** [code, label, display, review reason, weight by age band] */
const CHRONIC = [
  [
    "59621000",
    "Hypertension",
    "Essential hypertension",
    "BP review",
    (a) => (a >= 40 ? 10 : a >= 30 ? 2 : 0),
  ],
  [
    "44054006",
    "Type 2 diabetes mellitus",
    "Type 2 diabetes mellitus",
    "Sugar review",
    (a) => (a >= 40 ? 9 : a >= 28 ? 2 : 0),
  ],
  ["55822004", "Hyperlipidaemia", "Hyperlipidemia", "Lipid review", (a) => (a >= 40 ? 4 : 0)],
  ["40930008", "Hypothyroidism", "Hypothyroidism", "Thyroid review", (a) => (a >= 20 ? 3 : 0)],
  ["195967001", "Asthma", "Asthma", "Asthma review", (a) => (a < 40 ? 3 : 1)],
  [
    "13645005",
    "Chronic obstructive pulmonary disease",
    "Chronic obstructive pulmonary disease",
    "COPD review",
    (a) => (a >= 50 ? 2 : 0),
  ],
  [
    "239873007",
    "Osteoarthritis of knee",
    "Osteoarthritis of knee",
    "Knee pain review",
    (a) => (a >= 50 ? 4 : 0),
  ],
  [
    "87522002",
    "Iron deficiency anaemia",
    "Iron deficiency anemia",
    "Hb review",
    (a) => (a >= 13 && a < 50 ? 3 : 0.5),
  ],
  [
    "197480006",
    "Anxiety disorder",
    "Anxiety disorder",
    "Review",
    (a) => (a >= 18 && a < 60 ? 1.5 : 0),
  ],
  [
    "34713006",
    "Vitamin D deficiency",
    "Vitamin D deficiency",
    "Review",
    (a) => (a >= 18 ? 1.5 : 0),
  ],
].map(([code, label, display, review, weightFor]) => ({
  code,
  label,
  display,
  review,
  weightFor,
  complaint: review,
  suspected: false,
  chronic: true,
}));

export const DIAGNOSES = [...ACUTE, ...CHRONIC];
const byCode = new Map(DIAGNOSES.map((d) => [d.code, d]));

function chronicFor(r, age) {
  const chance = age >= 60 ? 0.75 : age >= 40 ? 0.6 : age >= 18 ? 0.22 : 0.08;
  if (r() >= chance) return [];
  const pairs = CHRONIC.map((c) => [c, c.weightFor(age)]).filter(([, w]) => w > 0);
  const first = weighted(r, pairs);
  const out = [first.code];
  if (age >= 40 && r() < 0.45) {
    const rest = pairs.filter(([c]) => c !== first);
    if (rest.length) out.push(weighted(r, rest).code);
  }
  return out;
}

function acuteFor(r, monsoon, age) {
  return weighted(
    r,
    ACUTE.map((d) => [
      d,
      d.weight *
        (monsoon ? d.monsoon : 1) *
        (age < 13 && ["279039007", "235595009", "404640003"].includes(d.code) ? 0.1 : 1),
    ]),
  );
}

/** A visit's diagnoses and reason: a review of what brought them back, a chronic problem, or acute. */
function diagnose(r, v, { age, chronic, monsoon }) {
  if (v.review?.length) {
    v.codes = v.cast ? [] : v.review.slice(0, 2); // the cast's problems are already on record
    v.reason = byCode.get(v.review[0])?.review ?? "Review";
    v.chronicReview = !v.cast;
  } else if (chronic.length && r() < 0.62) {
    v.codes = chronic.slice(0, r() < 0.5 ? 2 : 1);
    v.reason = byCode.get(v.codes[0]).review;
    v.chronicReview = true;
  } else {
    const a = acuteFor(r, monsoon, age);
    v.codes = [a.code];
    if (r() < 0.2) {
      const b = acuteFor(r, monsoon, age);
      if (b.code !== a.code) v.codes.push(b.code);
    } else if (chronic.length && r() < 0.3) v.codes.push(chronic[0]);
    v.reason = a.complaint;
  }
}

/** The day's payment, as the desk records it in the history. */
const paymentFor = (r) =>
  r() < 0.1 ? { amount: 0, method: null } : { amount: null, method: r() < 0.4 ? "cash" : "upi" };

// ---------------------------------------------------------------------------------------------
// The plan

const BASE_VISITS = { mon: 33, tue: 26, wed: 25, thu: 25, fri: 26, sat: 28 };
const MORNING_SHARE = { sat: 0.64 };
const FOLLOW_UP_OPTIONS = [
  { label: "1 week", days: 7, window: 2, w: 15 },
  { label: "2 weeks", days: 14, window: 2, w: 35 },
  { label: "1 month", days: 30, window: 2, w: 50 },
];

/**
 * Plans the history. `cast` is [{ mrn, patient (server Patient), entry (demo-patients.json),
 * todays (todaysVitals) }] for the cast members who get past visits. Returns
 * { days, patients, visits, proposals } — plain data, no FHIR yet.
 */
export function planHistory({
  today,
  sessions,
  cast = [],
  seed = 20261121,
  newShare = 0.24,
  firstMrn = 111,
}) {
  const r = rng(seed);
  const days = clinicDays(today, sessions);
  const dayIndex = new Map(days.map((d, i) => [d, i]));
  const patients = [];
  const visits = [];
  const proposals = [];
  const keptOn = new Map(); // date → proposals kept that day
  const noshowOn = new Map(); // date → proposals missed that day
  let mrn = firstMrn;
  // The cast's names are never dealt again (no exact duplicate full names).
  const names = nameDealer(cast.map((c) => c.entry?.name?.text).filter(Boolean));

  const newPatient = (date) => {
    const n = patients.length + 1;
    const mrnText = `SWC-${String(mrn++).padStart(4, "0")}`;
    const person = makePerson(r, mrnText, names);
    const p = {
      key: `p${n}`,
      mrn: mrnText,
      ...person,
      birthDate: person.estimated
        ? String(Number(today.slice(0, 4)) - person.age)
        : addDays(today, -(person.age * 365 + int(r, 0, 364))),
      chronic: chronicFor(r, person.age),
      firstDay: date,
      lastDay: null,
      busyUntil: null,
    };
    patients.push(p);
    return p;
  };

  const castPatients = cast.map((c, i) => ({
    key: `c${i + 1}`,
    mrn: c.mrn,
    cast: c,
    chronic: c.entry.conditions.filter((x) => x.status === "active").map((x) => x.code),
    age: Number(today.slice(0, 4)) - Number(c.entry.birthDate.slice(0, 4)),
    lastDay: null,
  }));
  // Cast visits: 1–2 each, on random clinic days, booked, in the second half of the window.
  const castVisitsOn = new Map();
  for (const cp of castPatients) {
    const count = int(r, 1, 2);
    const chosen = new Set();
    while (chosen.size < count)
      chosen.add(days[int(r, Math.floor(days.length * 0.3), days.length - 3)]);
    for (const d of chosen) castVisitsOn.set(d, [...(castVisitsOn.get(d) ?? []), cp]);
  }

  for (const [i, date] of days.entries()) {
    const wd = weekdayOf(date);
    const monsoon = daysBetween(date, today) <= 21;
    const noise = int(r, -3, 3);
    const target = Math.max(
      20,
      Math.min(40, Math.round((BASE_VISITS[wd] ?? 24) * (monsoon ? 1.15 : 1)) + noise),
    );
    const todays = [];
    const busy = new Set();

    const visit = (patient, type, extra = {}) => {
      busy.add(patient.key);
      const v = {
        key: `v${visits.length + todays.length + 1}`,
        date,
        patientKey: patient.key,
        type,
        status: "fulfilled",
        monsoon,
        ...extra,
      };
      todays.push(v);
      return v;
    };

    for (const prop of keptOn.get(date) ?? []) {
      const patient = patients.find((p) => p.key === prop.patientKey);
      visit(patient, "FOLLOWUP", { proposalKey: prop.key, review: prop.codes });
    }
    for (const cp of castVisitsOn.get(date) ?? []) {
      if (todays.length >= 40) break;
      visit(cp, "ROUTINE", { cast: cp.cast, review: cp.chronic });
    }

    // Early in the window nobody has been seen before, so everyone is new; then ~newShare.
    const ramp = Math.max(newShare, 1 - i / 7);
    while (todays.length < target) {
      const eligible = patients.filter(
        (p) =>
          !busy.has(p.key) &&
          p.lastDay &&
          daysBetween(p.lastDay, date) >= 3 &&
          !(p.busyUntil && p.busyUntil >= date),
      );
      let patient;
      if (r() < ramp || eligible.length === 0) patient = newPatient(date);
      else {
        patient = weighted(
          r,
          eligible.map((p) => [
            p,
            p.chronic.length ? (daysBetween(p.lastDay, date) >= 20 ? 4 : 1.2) : 0.5,
          ]),
        );
      }
      const walkIn = r() < 0.62;
      visit(patient, walkIn ? "WALKIN" : "ROUTINE");
    }

    // No-shows: ~8% of booked appointments (returning patients only, so "new" stays a first visit).
    const booked = todays.filter((v) => v.type !== "WALKIN").length;
    const missed = [];
    for (let k = 0; k < booked; k++) {
      if (r() >= 0.08 / 0.92) continue;
      const pool = patients.filter((p) => !busy.has(p.key) && p.lastDay && p.lastDay < date);
      if (!pool.length) continue;
      const p = pick(r, pool);
      busy.add(p.key);
      missed.push({
        key: `v${visits.length + todays.length + missed.length + 1}`,
        date,
        patientKey: p.key,
        type: "ROUTINE",
        status: "noshow",
      });
    }

    // Diagnoses, then times (a one-doctor queue per session), then follow-ups and payment.
    for (const v of todays) {
      const patient = v.cast ? null : patients.find((p) => p.key === v.patientKey);
      const age = v.cast ? castPatients.find((c) => c.key === v.patientKey).age : patient.age;
      const chronic = v.cast
        ? castPatients.find((c) => c.key === v.patientKey).chronic
        : patient.chronic;
      diagnose(r, v, { age, chronic, monsoon });
    }
    scheduleDay(r, date, sessions[wd], todays, missed, MORNING_SHARE[wd] ?? 0.42);

    for (const v of todays) {
      v.payment = paymentFor(r);
      const patient =
        patients.find((p) => p.key === v.patientKey) ??
        castPatients.find((c) => c.key === v.patientKey);
      patient.lastDay = date;
      if (!v.chronicReview || r() >= 0.4) continue;
      const option = weighted(
        r,
        FOLLOW_UP_OPTIONS.map((o) => [o, o.w]),
      );
      const start = addDays(date, option.days - option.window);
      const end = addDays(date, option.days + option.window);
      const prop = {
        key: `f${proposals.length + 1}`,
        sourceKey: v.key,
        patientKey: v.patientKey,
        date,
        createdMin: v.finished,
        option,
        start,
        end,
        reason: byCode.get(v.codes[0]).review,
        codes: v.codes,
        outcome: "proposed",
      };
      const open = days.filter((d) => d >= start && d <= end && d < today);
      const x = r();
      if (end < today) {
        if (x < 0.65 && open.length) prop.outcome = "kept";
        else if (x < 0.8 && open.length) prop.outcome = "noshow";
      } else if (open.length && x < 0.5) prop.outcome = "kept";
      else if (r() >= 0.3) {
        // Most follow-ups would be booked at checkout for a date after today, and history never
        // writes a future appointment: leave those out, keep the unbooked share as proposed.
        continue;
      }
      if (prop.outcome !== "proposed") {
        prop.on = pick(r, open);
        const into = prop.outcome === "kept" ? keptOn : noshowOn;
        into.set(prop.on, [...(into.get(prop.on) ?? []), prop]);
        patient.busyUntil = end;
      }
      proposals.push(prop);
      v.proposalOut = prop.key;
    }

    // Follow-ups missed today: a booked slot nobody came to (no token: tokens come at check-in).
    for (const prop of noshowOn.get(date) ?? []) {
      const [s, e] = pick(r, sessions[wd]);
      prop.startMin = s + SLOT * int(r, 0, Math.floor((e - s) / SLOT) - 1);
    }
    visits.push(...todays, ...missed);
    if (!dayIndex.has(date)) throw new Error(`not a clinic day: ${date}`);
  }

  // Tokens per day, in start order (walk-ins at arrival), for every visit with a start.
  const byDay = new Map();
  for (const v of visits) byDay.set(v.date, [...(byDay.get(v.date) ?? []), v]);
  for (const list of byDay.values()) {
    list.sort((a, b) => a.startMin - b.startMin);
    list.forEach((v, n) => (v.tokenNo = n + 1));
  }
  return { days, patients, castPatients, visits, proposals };
}

// ---------------------------------------------------------------------------------------------
// Filling days after the history (spec 12 C-1)

/** A Sunday morning (open since spec 12) is a short session. */
const SUNDAY_VISITS = 15;

/** The day's history-like volume: the history's own formula, with the monsoon uplift. */
export function fillTarget(date, r) {
  const wd = weekdayOf(date);
  const base = wd === "sun" ? SUNDAY_VISITS : Math.round((BASE_VISITS[wd] ?? 24) * 1.15);
  return Math.max(wd === "sun" ? 10 : 20, Math.min(40, base + int(r, -3, 3)));
}

/** A small string hash, so each date draws its own stream. */
function hashSeed(text) {
  let h = 2166136261;
  for (const c of text) h = Math.imul(h ^ c.charCodeAt(0), 16777619);
  return h >>> 0;
}

/**
 * Plans the visits that top closed clinic days up to a history-like volume (spec 12 C-1): for each
 * date, a stream seeded by the date, a target from the history's formula, minus the visits the day
 * already has (demo days, the app). Returning patients come from `existing` (history patients:
 * { key, id, text, gender, age, chronic: codes, lastDay }); new ones get the MRNs in `newMrns`
 * (from the counter — never reused), in order, and names from `names` (a dealer that knows every
 * name already registered). No follow-ups are proposed (nothing would ever keep them).
 * Returns { patients (new), castPatients (the existing, by reference), visits, proposals: [] }
 * for historyEntries, and per date { target, already, added }.
 */
export function planFill({
  dates,
  sessions,
  today,
  existing,
  already,
  busyOn = {},
  newMrns,
  names,
  newShare = 0.24,
}) {
  const patients = [];
  const visits = [];
  const perDay = [];
  const pool = existing.map((p) => ({ ...p, cast: { patient: { id: p.id, name: p.name } } }));
  let nextMrn = 0;
  for (const date of [...dates].sort()) {
    if (date >= today) throw new Error(`${date} isn't a closed day`);
    const wd = weekdayOf(date);
    if (!sessions[wd]?.length) continue;
    const r = rng(hashSeed(`swasthya-fill|${date}`));
    const target = fillTarget(date, r);
    const have = already[date] ?? 0;
    const need = target - have;
    if (need <= 0) {
      perDay.push({ date, target, already: have, added: 0 });
      continue;
    }
    const todays = [];
    // Patients who already have a visit that day (an earlier top-up, the demo, a judge).
    const busy = new Set(busyOn[date] ?? []);
    const visit = (patient, type) => {
      busy.add(patient.key);
      const v = {
        key: `v-${date}-${todays.length + 1}`,
        date,
        patientKey: patient.key,
        type,
        status: "fulfilled",
        monsoon: true,
      };
      todays.push(v);
      return v;
    };
    while (todays.length < need) {
      const eligible = [...pool, ...patients].filter(
        (p) => !busy.has(p.key) && p.lastDay && daysBetween(p.lastDay, date) >= 3,
      );
      let patient;
      if (r() < newShare || eligible.length === 0) {
        const mrn = newMrns[nextMrn++];
        if (!mrn) throw new Error("not enough new MRNs for the fill");
        const person = makePerson(r, mrn, names);
        patient = {
          key: `n-${mrn}`,
          mrn,
          ...person,
          birthDate: person.estimated
            ? String(Number(date.slice(0, 4)) - person.age)
            : addDays(date, -(person.age * 365 + int(r, 0, 364))),
          chronic: chronicFor(r, person.age),
          firstDay: date,
          lastDay: null,
        };
        patients.push(patient);
      } else {
        patient = weighted(
          r,
          eligible.map((p) => [
            p,
            p.chronic.length ? (daysBetween(p.lastDay, date) >= 20 ? 4 : 1.2) : 0.5,
          ]),
        );
      }
      visit(patient, r() < 0.62 ? "WALKIN" : "ROUTINE");
    }
    // ~8% of booked appointments are missed: a steady count (a few days' top-up is too short
    // for coin flips to average out), only who misses is drawn.
    const booked = todays.filter((v) => v.type !== "WALKIN").length;
    const missed = [];
    const toMiss = Math.max(0, Math.round(booked * (0.08 / 0.92) + (r() - 0.5)));
    for (let k = 0; k < toMiss; k++) {
      const candidates = pool.filter((p) => !busy.has(p.key) && p.lastDay && p.lastDay < date);
      if (!candidates.length) continue;
      const p = pick(r, candidates);
      busy.add(p.key);
      missed.push({
        key: `v-${date}-m${missed.length + 1}`,
        date,
        patientKey: p.key,
        type: "ROUTINE",
        status: "noshow",
      });
    }
    const all = [...pool, ...patients];
    for (const v of todays) {
      const p = all.find((x) => x.key === v.patientKey);
      diagnose(r, v, { age: p.age, chronic: p.chronic, monsoon: true });
    }
    scheduleDay(r, date, sessions[wd], todays, missed, MORNING_SHARE[wd] ?? 0.42);
    for (const v of todays) {
      v.payment = paymentFor(r);
      all.find((x) => x.key === v.patientKey).lastDay = date;
    }
    const day = [...todays, ...missed].sort((a, b) => a.startMin - b.startMin);
    day.forEach((v, n) => (v.tokenNo = n + 1));
    visits.push(...day);
    perDay.push({ date, target, already: have, added: todays.length, noShows: missed.length });
  }
  // Existing patients travel as "cast" for historyEntries: referenced by id, never re-created.
  return {
    plan: { patients, castPatients: pool, visits, proposals: [] },
    perDay,
    newPatients: patients.length,
  };
}

/** Arrival, booked slot, triage, call-in and finish times for a day: one doctor per session. */
function scheduleDay(r, date, daySessions, todays, missed, morningShare) {
  const morning = daySessions[0];
  const evening = daySessions[daySessions.length - 1];
  const inMorning = (v) => (v.sessionPick ??= daySessions.length === 1 || r() < morningShare);
  for (const session of daySessions.length > 1 ? [morning, evening] : [morning]) {
    const list = todays.filter((v) => (session === morning ? inMorning(v) : !inMorning(v)));
    const [s, e] = session;
    for (const v of list) {
      // Arrivals peak mid-session.
      // A quarter arrive at any time of the session (up to 20 minutes before closing).
      const u = r() < 0.25 ? r() : (r() + r()) / 2;
      const peak = Math.max(0, Math.min(1, u));
      const arrive = Math.round(s - 5 + peak * (e - s - 15));
      if (v.type === "WALKIN") {
        v.arrived = arrive;
        v.startMin = arrive;
      } else {
        v.startMin = Math.max(s, Math.min(e - SLOT, Math.round(arrive / SLOT) * SLOT));
        v.arrived = Math.max(s - 10, v.startMin + int(r, -10, 12));
      }
    }
    list.sort((a, b) => a.arrived - b.arrived);
    const spacing = (e - s) / Math.max(1, list.length);
    let free = s;
    for (const v of list) {
      v.triaged = v.arrived + int(r, 2, 8);
      // Busy sessions get shorter consults (a doctor speeds up when the room is full).
      const mean = Math.max(5, Math.min(11, spacing * 0.6));
      const consult = Math.max(
        4,
        Math.min(15, Math.round(mean + (r() - 0.5) * 6 + (v.chronicReview ? 2 : 0))),
      );
      let call = Math.max(v.triaged + 1, free);
      const wait = call - v.arrived;
      if (wait < 5) call = v.arrived + int(r, 5, 9);
      if (wait > 60) call = v.arrived + int(r, 50, 60);
      v.calledIn = call;
      v.finished = call + consult;
      free = Math.max(free, v.finished + int(r, 0, 1));
    }
  }
  for (const v of missed) {
    const [s, e] = r() < morningShare ? morning : evening;
    v.startMin = s + SLOT * int(r, 0, Math.floor((e - s) / SLOT) - 1);
  }
}

// ---------------------------------------------------------------------------------------------
// FHIR resources

const meta = { tag: [HISTORY_TAG] };

/**
 * The plan as FHIR, in commit units: patients first, then each day's visits. Each entry is
 * { key, resourceType, build(ref) }: `ref(key)` returns the Reference of another entry (committed
 * or in the same transaction). Units never split a visit across transactions.
 */
export function historyEntries(plan, refs) {
  const { patients, castPatients, visits, proposals } = plan;
  const { clinic, frontDesk, fee } = refs;
  const patientOf = new Map([...patients, ...castPatients].map((p) => [p.key, p]));
  const proposalOf = new Map(proposals.map((p) => [p.key, p]));
  const display = (p) => (p.cast ? displayName(p.cast.patient) : p.text);
  const patientRef = (ref, p) =>
    p.cast
      ? { reference: `Patient/${p.cast.patient.id}`, display: display(p) }
      : { ...ref(p.key), display: display(p) };

  const patientUnits = patients.map((p) => [
    {
      key: p.key,
      resourceType: "Patient",
      build: () => {
        const name = {
          use: "official",
          text: p.text,
          given: p.given,
          ...(p.family ? { family: p.family } : {}),
        };
        return {
          resourceType: "Patient",
          meta,
          identifier: [{ system: MRN_SYSTEM, value: p.mrn }],
          active: true,
          name: [name],
          gender: p.gender,
          birthDate: p.birthDate,
          ...(p.estimated
            ? { _birthDate: { extension: [{ url: BIRTHDATE_ESTIMATED_URL, valueBoolean: true }] } }
            : {}),
          address: [{ text: p.address, city: "Puducherry", state: "Puducherry", country: "IN" }],
          // About half have a mobile, in the 5-series that reaches no real person (demoMobile).
          ...demoTelecom(historyHasMobile(p.mrn) ? demoMobile(p.mrn) : null, p.email),
          generalPractitioner: [clinic.doctor],
          managingOrganization: clinic.organization,
        };
      },
    },
  ]);

  const typeCoding = (code) => ({
    coding: [{ system: APPOINTMENT_TYPE_SYSTEM, code, display: TYPE_DISPLAY[code] }],
  });
  const proposalFields = (prop, ref) => ({
    requestedPeriod: [{ start: prop.start, end: prop.end }],
    description: `Follow-up in about ${prop.option.label}`,
    supportingInformation: [ref(`${prop.sourceKey}:enc`)],
    created: clinicIso(prop.date, prop.createdMin),
  });

  const visitUnit = (v) => {
    const p = patientOf.get(v.patientKey);
    const prop = v.proposalKey ? proposalOf.get(v.proposalKey) : null;
    const out = [];
    out.push({
      key: `${v.key}:appt`,
      resourceType: "Appointment",
      build: (ref) => ({
        resourceType: "Appointment",
        meta,
        ...(v.type === "FOLLOWUP" && v.status === "noshow"
          ? {}
          : { identifier: [{ system: TOKEN_SYSTEM, value: `${v.date}/${v.token}` }] }),
        status: v.status,
        appointmentType: typeCoding(v.type),
        reasonCode: [{ text: prop ? prop.reason : v.reason }],
        ...(prop ? proposalFields(prop, ref) : {}),
        start: clinicIso(v.date, v.startMin),
        end: clinicIso(v.date, v.startMin + SLOT),
        minutesDuration: SLOT,
        ...(prop
          ? {}
          : {
              created: clinicIso(
                v.type === "WALKIN" ? v.date : addDays(v.date, -2),
                v.type === "WALKIN" ? v.arrived : 11 * 60,
              ),
            }),
        participant: [
          { actor: patientRef(ref, p), required: "required", status: "accepted" },
          { actor: clinic.doctor, required: "required", status: "accepted" },
          { actor: clinic.location, required: "required", status: "accepted" },
        ],
      }),
    });
    if (v.status !== "fulfilled") return out;
    const at = (m) => clinicIso(v.date, m);
    out.push({
      key: `${v.key}:enc`,
      resourceType: "Encounter",
      build: (ref) => ({
        resourceType: "Encounter",
        meta,
        status: "finished",
        statusHistory: [
          { status: "arrived", period: { start: at(v.arrived), end: at(v.triaged) } },
          { status: "triaged", period: { start: at(v.triaged), end: at(v.calledIn) } },
          { status: "in-progress", period: { start: at(v.calledIn), end: at(v.finished) } },
          { status: "finished", period: { start: at(v.finished) } },
        ],
        class: {
          system: "http://terminology.hl7.org/CodeSystem/v3-ActCode",
          code: "AMB",
          display: "ambulatory",
        },
        subject: patientRef(ref, p),
        appointment: [ref(`${v.key}:appt`)],
        participant: [{ individual: clinic.doctor }],
        serviceProvider: clinic.organization,
        location: [{ location: clinic.location }],
        period: { start: at(v.arrived), end: at(v.finished) },
      }),
    });
    for (const [n, code] of (v.codes ?? []).entries()) {
      const d = byCode.get(code);
      out.push({
        key: `${v.key}:cond${n}`,
        resourceType: "Condition",
        build: (ref) => ({
          resourceType: "Condition",
          meta,
          clinicalStatus: {
            coding: [
              {
                system: "http://terminology.hl7.org/CodeSystem/condition-clinical",
                code: "active",
              },
            ],
          },
          verificationStatus: {
            coding: [
              {
                system: "http://terminology.hl7.org/CodeSystem/condition-ver-status",
                code: d.suspected ? "provisional" : "confirmed",
              },
            ],
          },
          category: [
            {
              coding: [
                {
                  system: "http://terminology.hl7.org/CodeSystem/condition-category",
                  code: "encounter-diagnosis",
                  display: "Encounter Diagnosis",
                },
              ],
            },
          ],
          code: { coding: [{ system: SNOMED, code: d.code, display: d.display }], text: d.label },
          subject: patientRef(ref, p),
          encounter: ref(`${v.key}:enc`),
          onsetDateTime: v.date,
          recordedDate: at(v.finished),
          recorder: clinic.doctor,
        }),
      });
    }
    if (v.cast) {
      const vitals = castVitals(v, p);
      const set = vitalSignObservations({
        v: vitals,
        heightCm: v.cast.entry.heightCm,
        when: at(v.triaged - 1),
        subject: { reference: `Patient/${v.cast.patient.id}`, display: display(p) },
        encounter: { reference: "PLACEHOLDER" },
        meta,
      });
      set.forEach((o, n) =>
        out.push({
          key: `${v.key}:obs${n}`,
          resourceType: "Observation",
          build: (ref) => ({ ...o, encounter: ref(`${v.key}:enc`) }),
        }),
      );
    }
    out.push({
      key: `${v.key}:inv`,
      resourceType: "Invoice",
      build: (ref) => {
        const amount = v.payment.amount === 0 ? 0 : fee;
        const money = { value: amount, currency: "INR" };
        return {
          resourceType: "Invoice",
          meta,
          extension: [{ url: INVOICE_ENCOUNTER_URL, valueReference: ref(`${v.key}:enc`) }],
          status: "balanced",
          subject: patientRef(ref, p),
          date: at(v.finished + 3),
          participant: [{ role: { text: "Front desk" }, actor: frontDesk }],
          issuer: clinic.organization,
          lineItem: [
            {
              sequence: 1,
              chargeItemCodeableConcept: { text: "Consultation" },
              priceComponent: [{ type: "base", amount: money }],
            },
          ],
          totalGross: money,
          note: [
            {
              text:
                amount === 0 ? "Waived" : `Paid by ${v.payment.method === "cash" ? "Cash" : "UPI"}`,
            },
          ],
        };
      },
    });
    // The follow-up the doctor asked for at this visit, when it was never booked or was missed.
    const outProp = v.proposalOut ? proposalOf.get(v.proposalOut) : null;
    if (outProp && outProp.outcome !== "kept") {
      out.push({
        key: `${outProp.key}:appt`,
        resourceType: "Appointment",
        build: (ref) => ({
          resourceType: "Appointment",
          meta,
          status: outProp.outcome === "noshow" ? "noshow" : "proposed",
          appointmentType: typeCoding("FOLLOWUP"),
          reasonCode: [{ text: outProp.reason }],
          ...proposalFields(outProp, ref),
          ...(outProp.outcome === "noshow"
            ? {
                start: clinicIso(outProp.on, outProp.startMin),
                end: clinicIso(outProp.on, outProp.startMin + SLOT),
                minutesDuration: SLOT,
              }
            : {}),
          participant: [
            {
              actor: patientRef(ref, p),
              required: "required",
              status: outProp.outcome === "noshow" ? "accepted" : "needs-action",
            },
            {
              actor: clinic.doctor,
              required: "required",
              status: outProp.outcome === "noshow" ? "accepted" : "needs-action",
            },
            ...(outProp.outcome === "noshow"
              ? [{ actor: clinic.location, required: "required", status: "accepted" }]
              : []),
          ],
        }),
      });
    }
    return out;
  };

  // Tokens continue after any Phoenix appointments already on that day.
  for (const v of visits) v.token = v.tokenNo + (refs.tokenOffset?.[v.date] ?? 0);
  const ordered = [...visits].sort((a, b) =>
    a.date === b.date ? a.startMin - b.startMin : a.date < b.date ? -1 : 1,
  );
  return { patientUnits, visitUnits: ordered.map(visitUnit) };
}

/** The cast's vitals on a history visit: between their last authored set and today's. */
function castVitals(v, p) {
  const entry = p.cast.entry;
  const last = [...entry.vitals].sort((a, b) => a.date.localeCompare(b.date)).pop();
  const todays = p.cast.todays ?? last;
  const f = Math.max(
    0,
    Math.min(1, daysBetween(last.date, v.date) / Math.max(1, daysBetween(last.date, p.cast.today))),
  );
  const mix = (k, digits = 0) => {
    const x = last[k] + (todays[k] - last[k]) * f;
    const m = 10 ** digits;
    return Math.round(x * m) / m;
  };
  // Today's acute readings (fever, fast pulse) are today's; history follows the chronic trend.
  return {
    sys: mix("sys"),
    dia: mix("dia"),
    hr: last.hr,
    temp: last.temp,
    rr: last.rr,
    spo2: mix("spo2"),
    wt: mix("wt", 1),
  };
}

/** Commit units of at most `max` entries, never splitting a unit. */
/**
 * Writes the units as transactions of at most 100 entries: patients, then visits in date order.
 * A reference is the committed id, or the urn:uuid of an entry in the same transaction. `call`
 * is fhir() (or a counting wrapper). Returns the number of resources written.
 */
export async function commitUnits({ patientUnits, visitUnits, call, onProgress = () => {} }) {
  const committed = new Map();
  const urns = new Map();
  const urn = (key) => {
    if (!urns.has(key)) urns.set(key, `urn:uuid:${randomUUID()}`);
    return urns.get(key);
  };
  const total = [...patientUnits, ...visitUnits].reduce((s, u) => s + u.length, 0);
  let written = 0;
  for (const chunk of [...chunkUnits(patientUnits, 100), ...chunkUnits(visitUnits, 100)]) {
    const inChunk = new Set(chunk.map((e) => e.key));
    const ref = (key) => {
      if (committed.has(key)) return { reference: committed.get(key) };
      if (inChunk.has(key)) return { reference: urn(key) };
      throw new Error(`reference to ${key} before it was written`);
    };
    const bundle = {
      resourceType: "Bundle",
      type: "transaction",
      entry: chunk.map((e) => ({
        fullUrl: urn(e.key),
        resource: e.build(ref),
        request: { method: "POST", url: e.resourceType },
      })),
    };
    const { body } = await call("POST", "", { body: bundle });
    body.entry.forEach((res, n) => {
      const loc = res.response?.location ?? "";
      const [type, id] = loc.replace(/^.*?\b([A-Z][A-Za-z]+\/[^/]+)\/_history.*$/, "$1").split("/");
      if (!type || !id) throw new Error(`no location for ${chunk[n].key}`);
      committed.set(chunk[n].key, `${type}/${id}`);
    });
    written += chunk.length;
    onProgress(written, total);
  }
  return written;
}

/** The SNOMED codes of the chronic problems the history plans (to read them back off a patient). */
export const CHRONIC_CODES = new Set(CHRONIC.map((c) => c.code));

export function chunkUnits(units, max = 100) {
  const chunks = [];
  let cur = [];
  for (const unit of units) {
    if (cur.length && cur.length + unit.length > max) {
      chunks.push(cur);
      cur = [];
    }
    cur.push(...unit);
  }
  if (cur.length) chunks.push(cur);
  return chunks;
}

// ---------------------------------------------------------------------------------------------
// Clearing

export const CLEAR_TYPES = [
  "Invoice",
  "Observation",
  "Condition",
  "Encounter",
  "Appointment",
  "Patient",
];

const patientKeyOf = (r) => {
  if (r.resourceType === "Patient") return `Patient/${r.id}`;
  if (r.resourceType === "Appointment") {
    return (
      r.participant?.map((x) => x.actor?.reference).find((x) => x?.startsWith("Patient/")) ?? "none"
    );
  }
  return r.subject?.reference ?? "none";
};

/** Every "Type/id" a resource points at. */
function referencesOf(r) {
  const out = new Set();
  JSON.stringify(r, (k, v) => {
    if (k === "reference" && typeof v === "string") out.add(v);
    return v;
  });
  return out;
}

/**
 * One patient's resources in an order the server accepts one by one: each goes only after
 * everything in the group that points at it (a follow-up visit's Encounter → its Appointment →
 * the earlier Encounter → that visit's Appointment → the Patient). HAPI refuses to delete such a
 * chain inside one transaction (409), so --clear deletes in this order instead.
 */
export function deleteOrder(group) {
  const rank = (r) => CLEAR_TYPES.indexOf(r.resourceType);
  let left = [...group].sort((a, b) => rank(a) - rank(b));
  const out = [];
  while (left.length) {
    const pointedAt = new Set(left.flatMap((r) => [...referencesOf(r)]));
    const free = left.filter((r) => !pointedAt.has(`${r.resourceType}/${r.id}`));
    if (!free.length) return [...out, ...left]; // a cycle: let the server say no
    out.push(...free);
    left = left.filter((r) => !free.includes(r));
  }
  return out;
}

/**
 * What `--clear` deletes: every resource tagged demo-history, grouped by patient so a patient's
 * Appointments, Encounters and follow-ups (which point at each other) go in one transaction.
 * Refuses — problems not empty, nothing to delete — if anything lacks the tag or is a cast or
 * otherwise tagged demo resource.
 */
export async function planHistoryClear(search) {
  const tag = encodeURIComponent(`${HISTORY_TAG.system}|${HISTORY_TAG.code}`);
  const found = [];
  for (const type of CLEAR_TYPES) found.push(...(await search(`${type}?_tag=${tag}&_count=500`)));
  const problems = [];
  for (const r of found) {
    if (!hasHistoryTag(r)) problems.push(`${r.resourceType}/${r.id} has no demo-history tag`);
    const other = r.meta?.tag?.find((t) => t.system === TAG_SYSTEM && t.code !== HISTORY_TAG.code);
    if (other) problems.push(`${r.resourceType}/${r.id} is also tagged ${other.code}`);
  }
  const groups = new Map();
  for (const r of found) {
    const k = patientKeyOf(r);
    groups.set(k, [...(groups.get(k) ?? []), r]);
  }
  const units = [...groups.values()].map(deleteOrder);
  const dates = found
    .map((r) =>
      r.resourceType === "Appointment"
        ? r.start
        : r.resourceType === "Encounter"
          ? r.period?.start
          : null,
    )
    .filter(Boolean)
    .map((d) => d.slice(0, 10))
    .sort();
  const counts = Object.fromEntries(
    CLEAR_TYPES.map((t) => [t, found.filter((r) => r.resourceType === t).length]),
  );
  return {
    problems,
    units,
    counts,
    total: found.length,
    from: dates[0] ?? null,
    to: dates[dates.length - 1] ?? null,
  };
}
