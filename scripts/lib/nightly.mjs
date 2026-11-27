// The nightly job's decisions (spec 12 0.2, D-049 / D-050), as pure functions tested beside this
// file. scripts/nightly.mjs reads the tenant, calls these, and writes what they return. Node
// built-ins only.
import { toClinicIso } from "./consent.mjs";
import { sessionsByWeekday, weekdayOf } from "./demo-history.mjs";

export const ABHA_SYSTEM = "https://phoenix-clinic.lovable.app/id/abha-demo";
export const MRN_SYSTEM = "https://phoenix-clinic.lovable.app/mrn";
export const RECALL_URL = "https://phoenix-clinic.lovable.app/StructureDefinition/recall";
export const INVOICE_ENCOUNTER_URL =
  "https://phoenix-clinic.lovable.app/StructureDefinition/invoice-encounter";
export const PAYMENT_RECORDING_URL =
  "https://phoenix-clinic.lovable.app/StructureDefinition/payment-recording";
export const DEFAULT_FEE_URL = "https://phoenix-clinic.lovable.app/StructureDefinition/default-fee";

/** The seven demo ABHAs the help offers judges (spec 12 0.3). */
export const JUDGE_ABHAS = [
  "jody.monahan@sbx",
  "lindsay.zieme@sbx",
  "shalanda.treutel@sbx",
  "wilfredo.fritsch@sbx",
  "rosario.ortiz@sbx",
  "cristobal.montero@sbx",
  "eunice.fay@sbx",
];

/** Local records that keep their ABHA and link: they are part of the story (spec 12 0.3). */
export const KEEP_LINKED_MRNS = ["SWC-0901", "SWC-0902"];

const MINUTE = 60_000;
const OPEN_ENCOUNTER = ["arrived", "triaged", "in-progress", "onleave"];

const ifMatch = (r) => (r.meta?.versionId ? { ifMatch: `W/"${r.meta.versionId}"` } : {});
const put = (r) => ({
  fullUrl: `${r.resourceType}/${r.id}`,
  resource: r,
  request: { method: "PUT", url: `${r.resourceType}/${r.id}`, ...ifMatch(r) },
});
const minutesOf = (iso) => {
  const d = new Date(iso);
  const w = new Date(d.getTime() + 330 * MINUTE);
  return w.getUTCHours() * 60 + w.getUTCMinutes();
};
const atMinutes = (date, minutes) =>
  new Date(`${date}T00:00:00+05:30`).getTime() + minutes * MINUTE;

/** The clinic's payment setting from its Organization: { mode, fee }. */
export function paymentSettings(organization) {
  const ext = (url) => organization?.extension?.find((e) => e.url === url);
  const code = ext(PAYMENT_RECORDING_URL)?.valueCode;
  const fee = ext(DEFAULT_FEE_URL)?.valueMoney?.value;
  return {
    mode: ["off", "paid-flag", "amounts"].includes(code) ? code : "off",
    fee: typeof fee === "number" && fee > 0 ? fee : null,
  };
}

/** The clinic's sessions on a date, in minutes, from Location.hoursOfOperation. */
export function sessionsOn(date, hoursOfOperation) {
  return sessionsByWeekday(hoursOfOperation)[weekdayOf(date)] ?? [];
}

/**
 * When a left-open visit ends: the close of the session it arrived in (or the next one that day),
 * never before its last recorded step. Past the day's last session: 15 minutes after that step.
 */
export function closingTime(date, arrivedIso, lastStepIso, sessions) {
  const arrived = minutesOf(arrivedIso);
  const last = lastStepIso ? new Date(lastStepIso).getTime() : 0;
  const session = sessions.find(([, end]) => arrived < end);
  let end = session ? atMinutes(date, session[1]) : last + 15 * MINUTE;
  if (end <= last) end = last + MINUTE;
  return new Date(Math.min(end, atMinutes(date, 24 * 60 - 1)));
}

/** The Encounter finished at `at`: the open status closed, `finished` from `at`, period ended. */
export function finishEncounter(encounter, at) {
  const iso = toClinicIso(at);
  const history = (encounter.statusHistory ?? []).map((h) => ({ ...h, period: { ...h.period } }));
  if (history.length === 0) {
    history.push({ status: encounter.status, period: { start: encounter.period?.start ?? iso } });
  }
  const last = history[history.length - 1];
  if (!last.period.end) last.period.end = iso;
  history.push({ status: "finished", period: { start: iso } });
  const extension = encounter.extension?.filter((x) => x.url !== RECALL_URL);
  const next = { ...encounter, status: "finished", statusHistory: history };
  next.period = { ...encounter.period, end: iso };
  if (encounter.extension) {
    if (extension.length) next.extension = extension;
    else delete next.extension;
  }
  return next;
}

/** The checkout Invoice, as src/lib/checkout.ts buildInvoice writes it (the desk pays in cash). */
export function checkoutInvoice({ payment, patient, encounterId, clinic, at }) {
  const amount = payment.mode === "amounts" ? payment.fee : null;
  const money = amount !== null ? { value: amount, currency: "INR" } : null;
  return {
    resourceType: "Invoice",
    extension: [
      { url: INVOICE_ENCOUNTER_URL, valueReference: { reference: `Encounter/${encounterId}` } },
    ],
    status: "balanced",
    subject: patient,
    date: toClinicIso(at),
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
    note: [{ text: money ? "Paid by Cash" : "Paid" }],
  };
}

const lastStepStart = (encounter) =>
  encounter.statusHistory?.[encounter.statusHistory.length - 1]?.period?.start ??
  encounter.period?.start ??
  null;

/**
 * How to close one visit left open on `date` (spec 12 0.2 step 1). Returns null when it is
 * already closed, else { kind, entries } — the transaction entries, each PUT with If-Match:
 * - booked, never arrived → Appointment `noshow`;
 * - arrived and waiting / ready / with the doctor / sent out → Encounter `finished` at the close
 *   of its session, Appointment `fulfilled`;
 * - at checkout (Encounter finished, Appointment arrived) → `fulfilled`, with the Invoice the
 *   desk's checkout writes (none when payments are off; amounts mode uses the default fee);
 * - arrived without a visit record → `fulfilled` (nothing else to close).
 */
export function closeVisit({ date, appointment, encounter, sessions, payment, clinic }) {
  if (appointment.status === "booked") {
    return { kind: "no-show", entries: [put({ ...appointment, status: "noshow" })] };
  }
  if (appointment.status !== "arrived") return null;
  if (!encounter) {
    return { kind: "arrived-no-visit", entries: [put({ ...appointment, status: "fulfilled" })] };
  }
  if (OPEN_ENCOUNTER.includes(encounter.status)) {
    const at = closingTime(
      date,
      encounter.period?.start ?? appointment.start,
      lastStepStart(encounter),
      sessions,
    );
    return {
      kind: "finished",
      entries: [put(finishEncounter(encounter, at)), put({ ...appointment, status: "fulfilled" })],
    };
  }
  if (encounter.status === "finished") {
    const entries = [put({ ...appointment, status: "fulfilled" })];
    if (payment.mode !== "off" && !(payment.mode === "amounts" && payment.fee === null)) {
      const finished = new Date(encounter.period?.end ?? lastStepStart(encounter));
      entries.push({
        fullUrl: "urn:uuid:invoice",
        resource: checkoutInvoice({
          payment,
          patient: encounter.subject,
          encounterId: encounter.id,
          clinic,
          at: new Date(finished.getTime() + 3 * MINUTE),
        }),
        request: { method: "POST", url: "Invoice" },
      });
    }
    return { kind: "checked-out", entries };
  }
  return null;
}

/** The MRN on a Patient, or null. */
export const mrnOf = (patient) =>
  patient?.identifier?.find((i) => i.system === MRN_SYSTEM)?.value ?? null;

/** The demo ABHA on a Patient, or null. */
export const abhaOf = (patient) =>
  patient?.identifier?.find((i) => i.system === ABHA_SYSTEM)?.value ?? null;

/**
 * Frees a judge's patient's demo ABHA (spec 12 0.3, D-050): every Consent `inactive` with its
 * period ending at `now` (unless it already ended), no Patient.link, no ABHA identifier. The
 * patient stays. Returns the transaction entries (If-Match on each), or [] when nothing changes.
 */
export function freeAbhaEntries(patient, consents, now) {
  const nowIso = toClinicIso(now);
  const entries = [];
  for (const c of consents) {
    const end = Date.parse(c.provision?.period?.end ?? "");
    const ended = Number.isFinite(end) && end <= now.getTime();
    if (c.status === "inactive" && (ended || !c.provision?.period)) continue;
    if (["rejected", "entered-in-error"].includes(c.status)) continue;
    const provision = c.provision ?? {};
    entries.push(
      put({
        ...c,
        status: "inactive",
        provision: {
          ...provision,
          period: { ...provision.period, end: ended ? provision.period.end : nowIso },
        },
      }),
    );
  }
  const identifier = (patient.identifier ?? []).filter((i) => i.system !== ABHA_SYSTEM);
  const changed = identifier.length !== (patient.identifier ?? []).length || patient.link?.length;
  if (changed) {
    const next = { ...patient, identifier };
    delete next.link;
    if (!identifier.length) delete next.identifier;
    entries.push(put(next));
  }
  return entries;
}

/** JSON with keys sorted, `meta` and `text` dropped: compares server and seeded copies. */
export function canonical(value) {
  if (Array.isArray(value)) return value.map(canonical);
  if (value && typeof value === "object") {
    return Object.fromEntries(
      Object.keys(value)
        .filter((k) => k !== "meta" && k !== "text")
        .sort()
        .map((k) => [k, canonical(value[k])]),
    );
  }
  return value;
}
const same = (a, b) => JSON.stringify(canonical(a)) === JSON.stringify(canonical(b));

/** The story fields the nightly restores (spec 12 0.2 step 3). */
export const STORY_FIELDS = [
  "name",
  "gender",
  "birthDate",
  "_birthDate",
  "mobile",
  "address",
  "photo",
];

const phones = (p) => (p.telecom ?? []).filter((t) => t.system === "phone");

/**
 * The current Patient with each story field put back to the seeded one where a judge changed it,
 * compared field by field. The mobile is the phone entries of telecom (an email stays). With
 * `extra` fields (e.g. identifier, link for the linked cast) those are restored too.
 * Returns { changed: string[], next } — `next` is null when nothing differs.
 */
export function restorePatient(current, seeded, extra = []) {
  const changed = [];
  const next = { ...current };
  for (const field of [...STORY_FIELDS, ...extra]) {
    if (field === "mobile") {
      if (!same(phones(current), phones(seeded))) {
        changed.push("mobile");
        const telecom = [
          ...phones(seeded),
          ...(current.telecom ?? []).filter((t) => t.system !== "phone"),
        ];
        if (telecom.length) next.telecom = telecom;
        else delete next.telecom;
      }
      continue;
    }
    if (same(current[field] ?? null, seeded[field] ?? null)) continue;
    changed.push(field);
    if (seeded[field] === undefined) delete next[field];
    else next[field] = seeded[field];
  }
  return { changed, next: changed.length ? next : null };
}

/** "2026-12-03 seeded 00:05, 13 visits, ABHAs free 7/7, 10/10 free or seeded". */
export function statusLine(s) {
  const parts = [];
  if (s.seededAt) parts.push(`${s.date} seeded ${s.seededAt}`);
  else parts.push(`${s.date} ${s.ok ? "not seeded" : "FAILED"}`);
  if (s.visits !== null && s.visits !== undefined) parts.push(`${s.visits} visits`);
  if (s.abhas) {
    parts.push(`ABHAs free ${s.abhas.judgesFree}/${s.abhas.judges}`);
    parts.push(`${s.abhas.ok}/${s.abhas.total} free or seeded`);
  }
  if (!s.ok && s.error) parts.push(`error: ${s.error}`);
  return parts.join(", ");
}
