/**
 * The doctor's "From other facilities" panel (spec 10 F, D-046, D-047): what may be fetched under a
 * Consent, and the rows it becomes. Pure and tested beside this file; GET /api/shared runs it
 * with the server's token (consent-server.ts) and re-checks the Consent on every call.
 *
 * Nothing outside the consent's classes, data period or deny codes leaves the server. These rows
 * are never merged into Swasthya's own lists, reminders, charts, slip or dashboard.
 */
import { readConsent, SHARE_CLASSES, type ConsentTerms, type ShareClass } from "./consent";

type Coding = { system?: string; code?: string; display?: string };
type Concept = { text?: string; coding?: Coding[] };
type Resource = { resourceType?: string; [key: string]: unknown };

export interface SharedItem {
  label: string;
  /** A short second line: value, status, reason. */
  detail: string | null;
  /** YYYY-MM-DD, or null when the record has no date. */
  date: string | null;
}

export interface SharedGroup {
  key: ShareClass;
  label: string;
  items: SharedItem[];
  /** More records than were fetched (the newest are shown). */
  more: boolean;
}

/** Per class: the search (patient = the network patient), its date field, and the codes it bears. */
const SEARCHES: Record<ShareClass, { url: string; dateParam: string | null; count: number }> = {
  visits: {
    url: "Encounter?patient={p}&_sort=-date&_elements=type,period,reasonCode,class,status",
    dateParam: "date",
    count: 100,
  },
  conditions: {
    url: "Condition?patient={p}&_sort=-recorded-date&_elements=code,clinicalStatus,onsetDateTime,recordedDate,abatementDateTime",
    dateParam: null,
    count: 100,
  },
  medicines: {
    // A medicine held as a reference: its Medication comes in the same answer (spec 12 A5).
    url: "MedicationRequest?patient={p}&_sort=-authoredon&_elements=medicationCodeableConcept,medicationReference,status,authoredOn,dosageInstruction&_include=MedicationRequest:medication",
    dateParam: "authoredon",
    count: 100,
  },
  labs: {
    url: "Observation?patient={p}&category=laboratory&_sort=-date&_elements=code,valueQuantity,valueString,valueCodeableConcept,effectiveDateTime,issued",
    dateParam: "date",
    count: 200,
  },
  allergies: {
    url: "AllergyIntolerance?patient={p}&_elements=code,clinicalStatus,criticality,recordedDate,onsetDateTime",
    dateParam: null,
    count: 50,
  },
  immunizations: {
    url: "Immunization?patient={p}&_sort=-date&_elements=vaccineCode,occurrenceDateTime,status",
    dateParam: "date",
    count: 100,
  },
};

const TYPE_TO_CLASS: Record<string, ShareClass> = Object.fromEntries(
  SHARE_CLASSES.map((c) => [c.type, c.key]),
) as Record<string, ShareClass>;

/** The classes a Consent permits, in screen order (Patient alone = details only, no records). */
export function permittedClasses(terms: ConsentTerms): ShareClass[] {
  return SHARE_CLASSES.filter((c) => terms.types.includes(c.type)).map((c) => c.key);
}

/** ONE batch of the permitted searches for the network patient, narrowed to the data period. */
export function buildSharedBatch(networkPatientId: string, terms: ConsentTerms) {
  const classes = permittedClasses(terms);
  return {
    classes,
    bundle: {
      resourceType: "Bundle" as const,
      type: "batch" as const,
      entry: classes.map((key) => {
        const s = SEARCHES[key];
        let url = s.url.replace("{p}", `Patient/${networkPatientId}`) + `&_count=${s.count}`;
        if (terms.dataFrom && s.dateParam) url += `&${s.dateParam}=ge${terms.dataFrom}`;
        return { request: { method: "GET" as const, url } };
      }),
    },
  };
}

/**
 * Synthea's social and administrative Conditions, never listed under Conditions in the panel
 * (spec 12 A5, as D-008 groups them locally): employment, education, housing, transport,
 * military service, a criminal record, social contact, risk activity, and the "Medication review
 * due" reminder. Clinical findings and situations stay (Prediabetes, BMI 30+, chronic pain,
 * "Suspected prostate cancer", "History of tubal ligation"…), and so do the mental-health
 * findings, which the patient's "leave out sensitive records" decides.
 */
export const SHARED_HIDDEN_CONDITIONS = new Set([
  "160903007", // Full-time employment (finding)
  "160904001", // Part-time employment (finding)
  "73438004", // Unemployed (finding)
  "741062008", // Not in labor force (finding)
  "1187604002", // Serving in military service (finding)
  "473461003", // Educated to high school level (finding)
  "224299000", // Received higher education (finding)
  "105531004", // Housing unsatisfactory (finding)
  "713458007", // Lack of access to transportation (finding)
  "266934004", // Transport problem (finding)
  "266948004", // Has a criminal record (finding)
  "422650009", // Social isolation (finding)
  "423315002", // Limited social contact (finding)
  "160968000", // Risk activity involvement (finding)
  "446654005", // Refugee (person)
  "314529007", // Medication review due (situation)
]);

const SNOMED = "http://snomed.info/sct";
function isHiddenCondition(r: Resource): boolean {
  if (r.resourceType !== "Condition") return false;
  const codings = (r["code"] as Concept | undefined)?.coding ?? [];
  return codings.some(
    (c) => (!c.system || c.system === SNOMED) && SHARED_HIDDEN_CONDITIONS.has(c.code ?? ""),
  );
}

const MONTHS = [
  "Jan",
  "Feb",
  "Mar",
  "Apr",
  "May",
  "June",
  "July",
  "Aug",
  "Sept",
  "Oct",
  "Nov",
  "Dec",
];

/** The panel's one date format: "11 Sept 2025" (and "Undated"). */
export function sharedDate(d: string | null): string {
  const m = d ? /^(\d{4})-(\d{2})-(\d{2})/.exec(d) : null;
  if (!m) return "Undated";
  return `${Number(m[3])} ${MONTHS[Number(m[2]) - 1]} ${m[1]}`;
}

const conceptLabel = (c: Concept | undefined) =>
  c?.text?.trim() || c?.coding?.find((x) => x.display)?.display?.trim() || "Unnamed record";

const day = (v: unknown) =>
  typeof v === "string" && /^\d{4}-\d{2}-\d{2}/.test(v) ? v.slice(0, 10) : null;

/** The concepts that say what a record is about — what the deny codes are checked against. */
function concepts(r: Resource): Concept[] {
  const list = (v: unknown) => (Array.isArray(v) ? (v as Concept[]) : v ? [v as Concept] : []);
  switch (r.resourceType) {
    case "Encounter":
      return [...list(r["type"]), ...list(r["reasonCode"])];
    case "Condition":
    case "AllergyIntolerance":
    case "Observation":
      return list(r["code"]);
    case "MedicationRequest":
      return [...list(r["medicationCodeableConcept"]), ...list(r["reasonCode"])];
    case "Immunization":
      return list(r["vaccineCode"]);
    default:
      return [];
  }
}

/** Whether any of the record's codes is one the patient left out. */
export function isDenied(r: Resource, denied: Set<string>): boolean {
  return concepts(r).some((c) => (c.coding ?? []).some((x) => denied.has(`${x.system}|${x.code}`)));
}

/** The date a record is filed under (for the data period and the row). */
export function recordDate(r: Resource): string | null {
  switch (r.resourceType) {
    case "Encounter":
      return day((r["period"] as { start?: string } | undefined)?.start);
    case "Condition":
      return day(r["onsetDateTime"]) ?? day(r["recordedDate"]);
    case "MedicationRequest":
      return day(r["authoredOn"]);
    case "Observation":
      return day(r["effectiveDateTime"]) ?? day(r["issued"]);
    case "Immunization":
      return day(r["occurrenceDateTime"]);
    case "AllergyIntolerance":
      return day(r["recordedDate"]) ?? day(r["onsetDateTime"]);
    default:
      return null;
  }
}

const statusOf = (v: unknown) =>
  (v as Concept | undefined)?.coding?.[0]?.code ?? (typeof v === "string" ? v : null);

function quantity(r: Resource): string | null {
  const q = r["valueQuantity"] as { value?: number; unit?: string; code?: string } | undefined;
  if (q && typeof q.value === "number") {
    const value = Math.round(q.value * 100) / 100;
    return `${value}${q.unit || q.code ? ` ${q.unit ?? q.code}` : ""}`;
  }
  if (typeof r["valueString"] === "string") return r["valueString"];
  const cc = r["valueCodeableConcept"] as Concept | undefined;
  return cc ? conceptLabel(cc) : null;
}

/** One row of the panel. */
export function toSharedItem(r: Resource): SharedItem {
  const date = recordDate(r);
  switch (r.resourceType) {
    case "Encounter": {
      const types = Array.isArray(r["type"]) ? (r["type"] as Concept[]) : [];
      const reasons = Array.isArray(r["reasonCode"]) ? (r["reasonCode"] as Concept[]) : [];
      return {
        label: types.length ? conceptLabel(types[0]) : "Visit",
        detail: reasons.length ? conceptLabel(reasons[0]) : null,
        date,
      };
    }
    case "Condition": {
      const status = statusOf(r["clinicalStatus"]);
      const resolved = day(r["abatementDateTime"]);
      return {
        label: conceptLabel(r["code"] as Concept),
        detail: resolved ? `resolved ${sharedDate(resolved)}` : status,
        date,
      };
    }
    case "MedicationRequest": {
      const dose = (r["dosageInstruction"] as { text?: string }[] | undefined)?.[0]?.text ?? null;
      const status = typeof r["status"] === "string" ? r["status"] : null;
      // A reference has been resolved by then (toSharedGroups), or the row left out.
      return {
        label: conceptLabel(r["medicationCodeableConcept"] as Concept),
        detail: [dose, status].filter(Boolean).join(" · ") || null,
        date,
      };
    }
    case "Observation":
      return { label: conceptLabel(r["code"] as Concept), detail: quantity(r), date };
    case "Immunization":
      return { label: conceptLabel(r["vaccineCode"] as Concept), detail: null, date };
    case "AllergyIntolerance": {
      const crit = typeof r["criticality"] === "string" ? `criticality ${r["criticality"]}` : null;
      return {
        label: conceptLabel(r["code"] as Concept),
        detail: [statusOf(r["clinicalStatus"]), crit].filter(Boolean).join(" · ") || null,
        date,
      };
    }
    default:
      return { label: "Record", detail: null, date };
  }
}

/**
 * A MedicationRequest held as a reference gets its Medication's code as the concept (so the deny
 * codes and the label both see it); one whose Medication isn't in the answer is left out — never
 * a row without a name. Other records pass unchanged.
 */
function withMedicationResolved(r: Resource, medications: Map<string, Resource>): Resource[] {
  if (r.resourceType !== "MedicationRequest" || r["medicationCodeableConcept"]) return [r];
  const ref = (r["medicationReference"] as { reference?: string } | undefined)?.reference ?? "";
  const med = medications.get(ref.replace(/^.*?(Medication\/[^/]+)$/, "$1"));
  const code = med?.["code"] as Concept | undefined;
  if (!code || conceptLabel(code) === "Unnamed record") return [];
  return [{ ...r, medicationCodeableConcept: code }];
}

type SearchBundle = { entry?: { resource?: Resource }[]; link?: { relation?: string }[] };

/**
 * The panel's groups from the batch answers (in buildSharedBatch's order): only the class asked
 * for, inside the data period, never a denied code, newest first.
 */
export function toSharedGroups(
  classes: ShareClass[],
  answers: (SearchBundle | undefined)[],
  terms: ConsentTerms,
): SharedGroup[] {
  return classes.map((key, i) => {
    const meta = SHARE_CLASSES.find((c) => c.key === key)!;
    const bundle = answers[i];
    const medications = new Map(
      (bundle?.entry ?? []).flatMap((e) =>
        e.resource?.resourceType === "Medication" && typeof e.resource["id"] === "string"
          ? [[`Medication/${e.resource["id"]}`, e.resource] as const]
          : [],
      ),
    );
    const resources = (bundle?.entry ?? []).flatMap((e) =>
      e.resource && TYPE_TO_CLASS[e.resource.resourceType ?? ""] === key
        ? withMedicationResolved(e.resource, medications)
        : [],
    );
    const items = resources
      .filter((r) => !isHiddenCondition(r))
      .filter((r) => !isDenied(r, terms.denied))
      .filter((r) => {
        if (!terms.dataFrom) return true;
        const d = recordDate(r);
        return d !== null && d >= terms.dataFrom;
      })
      .map(toSharedItem)
      .sort((a, b) => (b.date ?? "").localeCompare(a.date ?? ""));
    return {
      key,
      label: meta.label,
      items,
      more: Boolean(bundle?.link?.some((l) => l.relation === "next")),
    };
  });
}

/** The newest Consent in force now, else the newest one (for "Sharing ended on …"). */
export function pickConsent(
  consents: unknown[],
  now: Date,
  inForce: (t: ConsentTerms, now: Date) => boolean,
): { terms: ConsentTerms; inForce: boolean } | null {
  const all = consents
    .map((c) => ({ c, terms: readConsent(c) }))
    .sort((a, b) =>
      String((b.c as { dateTime?: string }).dateTime ?? "").localeCompare(
        String((a.c as { dateTime?: string }).dateTime ?? ""),
      ),
    );
  const active = all.find((x) => inForce(x.terms, now));
  if (active) return { terms: active.terms, inForce: true };
  return all[0] ? { terms: all[0].terms, inForce: false } : null;
}
