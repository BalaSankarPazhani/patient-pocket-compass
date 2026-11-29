/**
 * Turns FHIR R4 Observation, Condition and MedicationRequest resources into
 * plain rows for the patient details page. Pure functions, tested beside this file.
 */

export interface FhirCoding {
  system?: string;
  code?: string;
  display?: string;
}
export interface FhirCodeableConcept {
  coding?: FhirCoding[];
  text?: string;
}
interface FhirQuantity {
  value?: number;
  unit?: string;
  code?: string;
}
interface FhirReference {
  reference?: string;
  display?: string;
}
export interface FhirResource {
  resourceType: string;
  id?: string;
  [key: string]: unknown;
}

interface ObservationComponent {
  code?: FhirCodeableConcept;
  valueQuantity?: FhirQuantity;
  interpretation?: FhirCodeableConcept[];
}
export interface FhirObservation extends FhirResource {
  resourceType: "Observation";
  status?: string;
  code?: FhirCodeableConcept;
  effectiveDateTime?: string;
  effectivePeriod?: { start?: string; end?: string };
  effectiveInstant?: string;
  issued?: string;
  valueQuantity?: FhirQuantity;
  component?: ObservationComponent[];
}

export type SingleVitalKey =
  | "heartRate"
  | "temperature"
  | "respiratoryRate"
  | "oxygenSaturation"
  | "height"
  | "weight"
  | "bmi";

export interface VitalDefinition {
  key: SingleVitalKey;
  label: string;
  loinc: string;
  defaultUnit: string;
}

export const SINGLE_VITALS: VitalDefinition[] = [
  { key: "heartRate", label: "Heart rate", loinc: "8867-4", defaultUnit: "/min" },
  { key: "temperature", label: "Temperature", loinc: "8310-5", defaultUnit: "Cel" },
  { key: "respiratoryRate", label: "Respiratory rate", loinc: "9279-1", defaultUnit: "/min" },
  { key: "oxygenSaturation", label: "Oxygen saturation", loinc: "59408-5", defaultUnit: "%" },
  { key: "height", label: "Height", loinc: "8302-2", defaultUnit: "cm" },
  { key: "weight", label: "Weight", loinc: "29463-7", defaultUnit: "kg" },
  { key: "bmi", label: "BMI", loinc: "39156-5", defaultUnit: "kg/m2" },
];

export const SYSTOLIC_LOINC = "8480-6";
export const DIASTOLIC_LOINC = "8462-4";
/** Blood pressure panels that carry systolic/diastolic as components. */
export const BP_PANEL_LOINCS = ["55284-4", "85354-9"];

/** Codes requested from the server: the seven single vitals plus the blood-pressure panels. */
export const VITALS_QUERY_CODES = [...SINGLE_VITALS.map((v) => v.loinc), ...BP_PANEL_LOINCS];

// ---------------------------------------------------------------------------------------------
// Clinical ranges (spec 03 A2)

/** Every quantity the vitals screens chart or flag: the single vitals plus BP's two components. */
export type RangeKey = SingleVitalKey | "systolic" | "diastolic";

export interface VitalRange {
  /** UCUM unit the range is written in; readings in any other unit are neither flagged nor fixed. */
  unit: string;
  /** Fixed y-axis [min, max], widened only to fit a reading outside it. Absent: centred on the latest. */
  axis?: [number, number];
  /** Half-width of the axis around the latest reading (weight, height). */
  around?: number;
  /** Normal band [low, high], inclusive. Absent: never flagged (weight, height). */
  normal?: [number, number];
}

/**
 * Adult ranges and normal bands. Paediatric ranges are out of scope: a child's heart rate or BMI
 * would be flagged against adult bands. BMI uses the Asian cut-offs (WHO 2004 / Indian consensus):
 * 18.5–22.9 normal, ≥ 23 overweight, ≥ 25 obese.
 */
export const VITAL_RANGES: Record<RangeKey, VitalRange> = {
  systolic: { unit: "mm[Hg]", axis: [40, 200], normal: [90, 129] },
  diastolic: { unit: "mm[Hg]", axis: [40, 200], normal: [60, 79] },
  heartRate: { unit: "/min", axis: [40, 160], normal: [60, 100] },
  temperature: { unit: "Cel", axis: [34, 41], normal: [36.1, 37.5] },
  respiratoryRate: { unit: "/min", axis: [6, 40], normal: [12, 20] },
  oxygenSaturation: { unit: "%", axis: [80, 100], normal: [95, 100] },
  bmi: { unit: "kg/m2", axis: [12, 40], normal: [18.5, 22.9] },
  weight: { unit: "kg", around: 10 },
  height: { unit: "cm", around: 10 },
};

/** UCUM spellings servers use for the same unit. */
const UNIT_ALIASES: Record<string, string> = {
  mmHg: "mm[Hg]",
  "beats/min": "/min",
  "{beats}/min": "/min",
  "kg/m^2": "kg/m2",
};
const sameUnit = (a: string, b: string) => (UNIT_ALIASES[a] ?? a) === (UNIT_ALIASES[b] ?? b);

export type VitalFlag = "H" | "L";

/** H above the normal band, L below it, null inside it, unbanded, or in an unexpected unit. */
export function vitalFlag(
  key: RangeKey,
  value: number | null | undefined,
  unit?: string,
): VitalFlag | null {
  const range = VITAL_RANGES[key];
  if (typeof value !== "number" || !range.normal) return null;
  if (unit !== undefined && !sameUnit(unit, range.unit)) return null;
  if (value > range.normal[1]) return "H";
  if (value < range.normal[0]) return "L";
  return null;
}

/**
 * The y-axis [min, max] for a chart of these keys: the fixed clinical range, widened (to a whole
 * step of 5, or 1 for temperature) only when a reading falls outside it. Weight and height are
 * centred on the latest reading ± 10. Readings in an unexpected unit get an auto axis ("auto").
 */
export function vitalAxisDomain(
  keys: RangeKey[],
  values: number[],
  unit: string,
  latest?: number,
): [number, number] | ["auto", "auto"] {
  const ranges = keys.map((k) => VITAL_RANGES[k]);
  if (ranges.some((r) => !sameUnit(unit, r.unit))) return ["auto", "auto"];
  let lo = Infinity;
  let hi = -Infinity;
  for (const r of ranges) {
    if (r.axis) {
      lo = Math.min(lo, r.axis[0]);
      hi = Math.max(hi, r.axis[1]);
    } else if (r.around !== undefined && latest !== undefined) {
      lo = Math.min(lo, Math.floor(latest - r.around));
      hi = Math.max(hi, Math.ceil(latest + r.around));
    }
  }
  if (!Number.isFinite(lo) || !Number.isFinite(hi)) return ["auto", "auto"];
  const step = keys.includes("temperature") ? 1 : 5;
  const min = Math.min(...values);
  const max = Math.max(...values);
  if (values.length && min < lo) lo = Math.floor(min / step) * step;
  if (values.length && max > hi) hi = Math.ceil(max / step) * step;
  return [lo, hi];
}

const TICK_STEPS = [0.5, 1, 2, 5, 10, 20, 25, 50, 100];

/** Round-number y-axis ticks inside [min, max]: the smallest step that gives at most `maxTicks`. */
export function axisTicks(min: number, max: number, maxTicks = 7): number[] {
  for (const step of TICK_STEPS) {
    const first = Math.ceil(min / step);
    const last = Math.floor(max / step);
    if (last - first + 1 <= maxTicks) {
      return Array.from(
        { length: last - first + 1 },
        (_, i) => Math.round((first + i) * step * 10) / 10,
      );
    }
  }
  return [min, max];
}

export interface VitalReading {
  /** The Observation's id, when it has one. */
  id?: string;
  /** The date/time exactly as recorded on the server. */
  date: string;
  /** Milliseconds since epoch, for ordering and chart axes. */
  time: number;
  value: number;
  unit: string;
}
export interface BloodPressureReading {
  id?: string;
  date: string;
  time: number;
  systolic: number | null;
  diastolic: number | null;
  unit: string;
}
export interface VitalSeries {
  single: Record<SingleVitalKey, VitalReading[]>;
  bloodPressure: BloodPressureReading[];
}

function hasCode(concept: FhirCodeableConcept | undefined, code: string): boolean {
  return Boolean(concept?.coding?.some((c) => c.code === code));
}

function observationDate(obs: FhirObservation): string | null {
  return obs.effectiveDateTime ?? obs.effectivePeriod?.start ?? obs.effectiveInstant ?? obs.issued ?? null;
}

function quantityValue(q: FhirQuantity | undefined): number | null {
  return typeof q?.value === "number" && Number.isFinite(q.value) ? q.value : null;
}

const EXCLUDED_STATUSES = new Set(["entered-in-error", "cancelled"]);

const withId = (obs: FhirObservation) => (obs.id ? { id: obs.id } : {});

/** Groups vital-sign Observations into one series per vital, oldest reading first. */
export function extractVitalSeries(observations: FhirObservation[]): VitalSeries {
  const single = Object.fromEntries(SINGLE_VITALS.map((v) => [v.key, [] as VitalReading[]])) as Record<
    SingleVitalKey,
    VitalReading[]
  >;
  const bloodPressure: BloodPressureReading[] = [];

  for (const obs of observations) {
    if (obs.resourceType !== "Observation") continue;
    if (obs.status && EXCLUDED_STATUSES.has(obs.status)) continue;
    const date = observationDate(obs);
    const time = date ? Date.parse(date) : NaN;
    if (!date || Number.isNaN(time)) continue;

    if (BP_PANEL_LOINCS.some((code) => hasCode(obs.code, code))) {
      const sys = obs.component?.find((c) => hasCode(c.code, SYSTOLIC_LOINC));
      const dia = obs.component?.find((c) => hasCode(c.code, DIASTOLIC_LOINC));
      const systolic = quantityValue(sys?.valueQuantity);
      const diastolic = quantityValue(dia?.valueQuantity);
      if (systolic === null && diastolic === null) continue;
      const unit = sys?.valueQuantity?.unit ?? dia?.valueQuantity?.unit ?? "mm[Hg]";
      bloodPressure.push({ ...withId(obs), date, time, systolic, diastolic, unit });
      continue;
    }

    const def = SINGLE_VITALS.find((v) => hasCode(obs.code, v.loinc));
    if (!def) continue;
    const value = quantityValue(obs.valueQuantity);
    if (value === null) continue;
    single[def.key].push({
      ...withId(obs),
      date,
      time,
      value,
      unit: obs.valueQuantity?.unit ?? def.defaultUnit,
    });
  }

  for (const key of Object.keys(single) as SingleVitalKey[]) single[key].sort((a, b) => a.time - b.time);
  bloodPressure.sort((a, b) => a.time - b.time);
  return { single, bloodPressure };
}

/** True when any vital sign has at least one reading: the trend charts show only then (spec 12 C1). */
export function hasAnyReading(series: ReturnType<typeof extractVitalSeries>): boolean {
  return (
    series.bloodPressure.length > 0 ||
    SINGLE_VITALS.some((def) => series.single[def.key].length > 0)
  );
}

export function conceptName(concept: FhirCodeableConcept | undefined): string | null {
  if (!concept) return null;
  const text = concept.text?.trim();
  if (text) return text;
  const coding = concept.coding?.find((c) => c.display?.trim()) ?? concept.coding?.[0];
  return coding?.display?.trim() || coding?.code || null;
}

const SNOMED_SYSTEM = "http://snomed.info/sct";

export interface ConditionRow {
  id: string;
  name: string;
  /** SNOMED CT code from Condition.code; null when the condition has none. */
  code: string | null;
  onset: string | null;
  /** Condition.clinicalStatus code, e.g. "active" or "resolved"; null when not recorded. */
  clinicalStatus: string | null;
}

/** Condition name and onset date, most recent onset first; conditions without onset last. */
export function toConditionRows(conditions: FhirResource[]): ConditionRow[] {
  return conditions
    .filter((r) => r.resourceType === "Condition")
    .map((r, i) => {
      const onsetPeriod = r["onsetPeriod"] as { start?: string } | undefined;
      const onset =
        (r["onsetDateTime"] as string | undefined) ??
        onsetPeriod?.start ??
        (r["onsetString"] as string | undefined) ??
        null;
      const status = r["clinicalStatus"] as FhirCodeableConcept | undefined;
      const code = r["code"] as FhirCodeableConcept | undefined;
      return {
        id: r.id ?? `condition-${i}`,
        name: conceptName(code) ?? "Unnamed condition",
        code: code?.coding?.find((c) => c.system === SNOMED_SYSTEM && c.code)?.code ?? null,
        onset,
        clinicalStatus: status?.coding?.find((c) => c.code)?.code ?? null,
      };
    })
    .sort((a, b) => {
      if (!a.onset) return b.onset ? 1 : 0;
      if (!b.onset) return -1;
      return b.onset.localeCompare(a.onset);
    });
}

/**
 * SNOMED CT codes for social-history and administrative entries. Built from every
 * "(finding)" / "(situation)" code on the challenge tenant (spec 01c). Any code not
 * listed here is shown as a problem: a doctor seeing too much beats missing something.
 */
export const SOCIAL_FINDING_CODES = new Set([
  "314529007", // Medication review due (situation)
  "160903007", // Full-time employment (finding)
  "160904001", // Part-time employment (finding)
  "73438004", // Unemployed (finding)
  "741062008", // Not in labor force (finding)
  "1187604002", // Serving in military service (finding)
  "473461003", // Educated to high school level (finding)
  "224299000", // Received higher education (finding)
  "73595000", // Stress (finding)
  "422650009", // Social isolation (finding)
  "423315002", // Limited social contact (finding)
  "713458007", // Lack of access to transportation (finding)
  "266934004", // Transport problem (finding)
  "105531004", // Housing unsatisfactory (finding)
  "266948004", // Has a criminal record (finding)
  "446654005", // Refugee (person) — Synthea code, not on the tenant yet
  "706893006", // Victim of intimate partner abuse (finding)
  "424393004", // Reports of violence in the environment (finding)
]);

export interface ConditionGroups {
  problems: ConditionRow[];
  /** Social history and administrative entries, e.g. employment, stress, medication review due. */
  findings: ConditionRow[];
}

/** Splits condition rows into problems and social/admin findings by SNOMED code. Order is kept. */
export function groupConditionRows(rows: ConditionRow[]): ConditionGroups {
  const groups: ConditionGroups = { problems: [], findings: [] };
  for (const row of rows) {
    (row.code && SOCIAL_FINDING_CODES.has(row.code) ? groups.findings : groups.problems).push(row);
  }
  return groups;
}

/** Rows from the unfiltered list that are not in the active list: the patient's history. */
export function historyRows<T extends { id: string }>(all: T[], active: T[]): T[] {
  const activeIds = new Set(active.map((r) => r.id));
  return all.filter((r) => !activeIds.has(r.id));
}

export interface MedicationRow {
  id: string;
  name: string;
  status: string;
  /** dosageInstruction[0].text, e.g. "1-0-1 after food"; null when not recorded. */
  dosage: string | null;
}

const STATUS_ORDER = ["active", "on-hold", "draft", "unknown", "completed", "stopped", "cancelled", "entered-in-error"];

/**
 * Medication name and status for each MedicationRequest. Names come from
 * medicationCodeableConcept, or from a Medication resource included in the same
 * search (`_include=MedicationRequest:medication`). Active requests are listed first.
 */
export function toMedicationRows(resources: FhirResource[]): MedicationRow[] {
  const medications = new Map<string, FhirResource>();
  for (const r of resources) if (r.resourceType === "Medication" && r.id) medications.set(r.id, r);

  const rank = (s: string) => {
    const i = STATUS_ORDER.indexOf(s);
    return i === -1 ? STATUS_ORDER.length : i;
  };

  return resources
    .filter((r) => r.resourceType === "MedicationRequest")
    .map((r, i) => {
      let name = conceptName(r["medicationCodeableConcept"] as FhirCodeableConcept | undefined);
      if (!name) {
        const ref = r["medicationReference"] as FhirReference | undefined;
        const refId = ref?.reference?.match(/(?:^|\/)Medication\/([^/]+)/)?.[1];
        const med = refId ? medications.get(refId) : undefined;
        name = conceptName(med?.["code"] as FhirCodeableConcept | undefined) ?? ref?.display?.trim() ?? null;
      }
      return {
        id: r.id ?? `medication-${i}`,
        name: name ?? "Unnamed medication",
        status: typeof r["status"] === "string" ? (r["status"] as string) : "unknown",
        dosage:
          (r["dosageInstruction"] as { text?: string }[] | undefined)?.[0]?.text?.trim() || null,
      };
    })
    .sort((a, b) => rank(a.status) - rank(b.status) || a.name.localeCompare(b.name));
}

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

/** Formats a FHIR date or dateTime as recorded (no timezone shifting), e.g. "3 Oct 2024". */
export function formatFhirDate(value: string | null | undefined): string {
  if (!value) return "—";
  const m = /^(\d{4})(?:-(\d{2})(?:-(\d{2}))?)?/.exec(value);
  if (!m) return value;
  const [, y, mo, d] = m;
  if (!mo) return y!;
  const month = MONTHS[Number(mo) - 1];
  if (!month) return value;
  return d ? `${Number(d)} ${month} ${y}` : `${month} ${y}`;
}

/** Formats a FHIR dateTime's recorded time of day, e.g. "06:13", or "" when absent. */
export function formatFhirTime(value: string | null | undefined): string {
  const m = value ? /T(\d{2}):(\d{2})/.exec(value) : null;
  return m ? `${m[1]}:${m[2]}` : "";
}

/** Displays UCUM units in a friendlier form. */
export function formatUnit(unit: string): string {
  const map: Record<string, string> = { Cel: "°C", "[degF]": "°F", "mm[Hg]": "mmHg", "kg/m2": "kg/m²", "/min": "/min" };
  return map[unit] ?? unit;
}
/** Calendar months from `from` (a FHIR date or dateTime) to `today` (YYYY-MM-DD), whole months. */
export function monthsBetween(from: string, today: string): number | null {
  const a = /^(\d{4})-(\d{2})(?:-(\d{2}))?/.exec(from);
  const b = /^(\d{4})-(\d{2})-(\d{2})/.exec(today);
  if (!a || !b) return null;
  let months = (Number(b[1]) - Number(a[1])) * 12 + (Number(b[2]) - Number(a[2]));
  if (Number(b[3]) < Number(a[3] ?? 1)) months -= 1;
  return months;
}

/** "14 months ago" / "3 years ago" when the date is more than six months before today, else null. */
export function agoText(date: string, today: string): string | null {
  const months = monthsBetween(date, today);
  if (months === null || months <= 6) return null;
  if (months < 24) return `${months} months ago`;
  return `${Math.floor(months / 12)} years ago`;
}

// ---------------------------------------------------------------------------------------------
// Labs (spec 04 C)

/**
 * The tests a GP looks at first, in this order; each with the LOINC codes servers use for it
 * (e.g. Synthea records creatinine as 38483-4, Indian labs usually as 2160-0).
 */
export const LAB_GROUPS = {
  hba1c: { name: "HbA1c", codes: ["4548-4", "17856-6"] },
  fastingGlucose: { name: "Fasting glucose", codes: ["1558-6"] },
  creatinine: { name: "Creatinine", codes: ["2160-0", "38483-4"] },
  egfr: { name: "eGFR", codes: ["33914-3", "62238-1", "98979-8", "48642-3", "48643-1", "77147-7"] },
  haemoglobin: { name: "Haemoglobin", codes: ["718-7"] },
  ferritin: { name: "Ferritin", codes: ["2276-4"] },
  tsh: { name: "TSH", codes: ["3016-3", "11580-8"] },
  ldl: { name: "LDL cholesterol", codes: ["18262-6", "13457-7", "2089-1"] },
  alt: { name: "ALT", codes: ["1742-6", "1743-4"] },
  vitaminD: { name: "Vitamin D (25-OH)", codes: ["1989-3", "62292-8"] },
  platelets: { name: "Platelets", codes: ["777-3", "26515-7"] },
} as const;
export type LabGroup = keyof typeof LAB_GROUPS;
const LAB_GROUP_ORDER = Object.keys(LAB_GROUPS) as LabGroup[];

export function labGroupOf(code: string | null): LabGroup | null {
  if (!code) return null;
  return (
    LAB_GROUP_ORDER.find((g) => (LAB_GROUPS[g].codes as readonly string[]).includes(code)) ?? null
  );
}

export type LabFlag = "H" | "L" | "A";

export interface LabValue {
  id: string;
  /** The date/time as recorded on the server. */
  date: string;
  time: number;
  /** The number, for quantities; null for coded or text results. */
  value: number | null;
  /** The result as shown, e.g. "8.6" or "Negative". */
  text: string;
  unit: string;
  flag: LabFlag | null;
}

export interface LabRow {
  /** LOINC code, or the test name when the result has no code. */
  key: string;
  code: string | null;
  group: LabGroup | null;
  name: string;
  /** Newest first. */
  values: LabValue[];
  latest: LabValue;
}

const HIGH_CODES = new Set(["H", "HH", "HU", ">"]);
const LOW_CODES = new Set(["L", "LL", "LU", "<"]);
const ABNORMAL_CODES = new Set(["A", "AA", "ABN", "POS", "DET", "R"]);

function labFlag(obs: FhirResource, value: number | null): LabFlag | null {
  const interpretation = obs["interpretation"] as FhirCodeableConcept[] | undefined;
  for (const concept of interpretation ?? []) {
    for (const c of concept.coding ?? []) {
      const code = c.code?.toUpperCase() ?? "";
      if (HIGH_CODES.has(code)) return "H";
      if (LOW_CODES.has(code)) return "L";
      if (ABNORMAL_CODES.has(code)) return "A";
    }
  }
  const range = (
    obs["referenceRange"] as { low?: FhirQuantity; high?: FhirQuantity }[] | undefined
  )?.[0];
  if (value !== null && range) {
    const high = quantityValue(range.high);
    const low = quantityValue(range.low);
    if (high !== null && value > high) return "H";
    if (low !== null && value < low) return "L";
  }
  return null;
}

/** A lab name without LOINC's bracketed property, e.g. "Glucose [Mass/volume] in Blood" → "Glucose in Blood". */
function shortLabName(name: string): string {
  return (
    name
      .replace(/\s*\[[^\]]*\]/g, "")
      .replace(/\s+/g, " ")
      .trim() || name
  );
}

/** Formats a lab number without float noise, e.g. 8.600000001 → "8.6". */
export function formatLabNumber(value: number): string {
  return String(Math.round(value * 100) / 100);
}

/**
 * Groups laboratory Observations into one row per test (LOINC code), newest value first. Rows are
 * ordered HbA1c, fasting glucose, creatinine, eGFR, haemoglobin, ferritin, TSH, LDL, ALT,
 * vitamin D, platelets, then everything else alphabetically.
 */
export function groupLabs(observations: FhirResource[]): LabRow[] {
  const rows = new Map<string, Omit<LabRow, "latest">>();
  for (const obs of observations) {
    if (obs.resourceType !== "Observation") continue;
    const status = obs["status"] as string | undefined;
    if (status && EXCLUDED_STATUSES.has(status)) continue;
    const date = observationDate(obs as FhirObservation);
    const time = date ? Date.parse(date) : NaN;
    if (!date || Number.isNaN(time)) continue;

    const concept = obs["code"] as FhirCodeableConcept | undefined;
    const code =
      concept?.coding?.find((c) => c.system === "http://loinc.org" && c.code)?.code ??
      concept?.coding?.find((c) => c.code)?.code ??
      null;
    const name = conceptName(concept);
    const key = code ?? name;
    if (!key) continue;

    const q = obs["valueQuantity"] as FhirQuantity | undefined;
    const value = quantityValue(q);
    const text =
      value !== null
        ? formatLabNumber(value)
        : (conceptName(obs["valueCodeableConcept"] as FhirCodeableConcept | undefined) ??
          (typeof obs["valueString"] === "string" ? (obs["valueString"] as string) : null));
    if (text === null) continue;

    let row = rows.get(key);
    if (!row) {
      const group = labGroupOf(code);
      row = {
        key,
        code,
        group,
        name: group ? LAB_GROUPS[group].name : shortLabName(name ?? key),
        values: [],
      };
      rows.set(key, row);
    }
    row.values.push({
      id: obs.id ?? `${key}-${row.values.length}`,
      date,
      time,
      value,
      text,
      unit: q?.unit ?? q?.code ?? "",
      flag: labFlag(obs, value),
    });
  }

  const rank = (r: Omit<LabRow, "latest">) =>
    r.group ? LAB_GROUP_ORDER.indexOf(r.group) : LAB_GROUP_ORDER.length;
  return [...rows.values()]
    .map((r) => {
      const values = [...r.values].sort((a, b) => b.time - a.time);
      return { ...r, values, latest: values[0]! };
    })
    .sort((a, b) => rank(a) - rank(b) || a.name.localeCompare(b.name));
}

/** The newest value of any test in the group (e.g. creatinine on either LOINC code). */
export function latestLab(rows: LabRow[], group: LabGroup): (LabValue & { row: LabRow }) | null {
  let best: (LabValue & { row: LabRow }) | null = null;
  for (const row of rows) {
    if (row.group !== group) continue;
    if (!best || row.latest.time > best.time) best = { ...row.latest, row };
  }
  return best;
}

// ---------------------------------------------------------------------------------------------
// Today vs last visit (spec 04 B)

export type TileKey = "bloodPressure" | SingleVitalKey;

/** The eight tiles in the order the doctor reads them. */
export const TILE_KEYS: TileKey[] = [
  "bloodPressure",
  "heartRate",
  "temperature",
  "respiratoryRate",
  "oxygenSaturation",
  "weight",
  "bmi",
  "height",
];

export interface TileReading {
  /** The Observation's id, when it has one. */
  id?: string;
  date: string;
  time: number;
  /** One value, or systolic and diastolic for blood pressure. */
  values: number[];
  unit: string;
}

export interface VitalTile {
  key: TileKey;
  today: TileReading | null;
  /** The latest reading before today. */
  last: TileReading | null;
}

/**
 * Each vital's latest reading taken today (clinic date, by `dayOf`) and the latest one before
 * today. A blood-pressure reading needs both numbers.
 */
export function vitalTiles(
  series: VitalSeries,
  today: string,
  dayOf: (time: number) => string,
): VitalTile[] {
  const pick = (readings: TileReading[]) => {
    let todays: TileReading | null = null;
    let last: TileReading | null = null;
    for (const r of readings) {
      if (dayOf(r.time) === today) {
        if (!todays || r.time >= todays.time) todays = r;
      } else if (dayOf(r.time) < today && (!last || r.time >= last.time)) {
        last = r;
      }
    }
    return { today: todays, last };
  };
  return TILE_KEYS.map((key) => {
    const readings: TileReading[] =
      key === "bloodPressure"
        ? series.bloodPressure.flatMap((r) =>
            r.systolic !== null && r.diastolic !== null
              ? [
                  {
                    ...(r.id ? { id: r.id } : {}),
                    date: r.date,
                    time: r.time,
                    values: [r.systolic, r.diastolic],
                    unit: r.unit,
                  },
                ]
              : [],
          )
        : series.single[key].map((r) => ({
            ...(r.id ? { id: r.id } : {}),
            date: r.date,
            time: r.time,
            values: [r.value],
            unit: r.unit,
          }));
    return { key, ...pick(readings) };
  });
}

// ---------------------------------------------------------------------------------------------
// Allergies, smoking status and recent visits (spec 04 A, D, G)

export interface AllergyRow {
  id: string;
  name: string;
  /** "high" criticality, shown beside the name. */
  critical: boolean;
  /** Reaction manifestations, e.g. "Hives". */
  reactions: string[];
}

export function toAllergyRows(resources: FhirResource[]): AllergyRow[] {
  return resources
    .filter((r) => r.resourceType === "AllergyIntolerance")
    .map((r, i) => {
      const reactions =
        (r["reaction"] as { manifestation?: FhirCodeableConcept[] }[] | undefined) ?? [];
      return {
        id: r.id ?? `allergy-${i}`,
        name: conceptName(r["code"] as FhirCodeableConcept | undefined) ?? "Unnamed allergy",
        critical: r["criticality"] === "high",
        reactions: reactions
          .flatMap((x) => x.manifestation ?? [])
          .map((m) => conceptName(m))
          .filter((m): m is string => Boolean(m)),
      };
    })
    .sort((a, b) => Number(b.critical) - Number(a.critical) || a.name.localeCompare(b.name));
}

/** SNOMED CT codes for a current smoker (every day, some days, heavy/light, unknown amount). */
const CURRENT_SMOKER_CODES = new Set([
  "449868002",
  "428041000124106",
  "77176002",
  "65568007",
  "428071000124103",
  "428061000124105",
]);

export interface SmokingStatus {
  id: string;
  text: string;
  current: boolean;
}

/** The latest tobacco smoking status (LOINC 72166-2) Observation, read for "current smoker". */
export function toSmokingStatus(resources: FhirResource[]): SmokingStatus | null {
  const obs = resources.find((r) => r.resourceType === "Observation");
  if (!obs) return null;
  const value = obs["valueCodeableConcept"] as FhirCodeableConcept | undefined;
  const text = conceptName(value);
  if (!text) return null;
  const coded = value?.coding?.some((c) => c.code && CURRENT_SMOKER_CODES.has(c.code)) ?? false;
  const current =
    coded || (/\bcurrent\b|^smoker\b/i.test(text) && !/\b(former|ex-|never|non)/i.test(text));
  return { id: obs.id ?? "smoking", text: text.replace(/\s*\((finding)\)$/, ""), current };
}

export interface RecentVisitRow {
  id: string;
  date: string | null;
  place: string;
  /** True for a visit at our own clinic. */
  ours: boolean;
  type: string;
  practitioner: string | null;
}

/** Recent Encounters for the "Recent visits" list, newest first. */
export function toRecentVisitRows(resources: FhirResource[], clinicName: string): RecentVisitRow[] {
  return resources
    .filter((r) => r.resourceType === "Encounter")
    .map((r, i) => {
      const period = r["period"] as { start?: string } | undefined;
      const provider = r["serviceProvider"] as FhirReference | undefined;
      const place = provider?.display?.trim() || "Unknown facility";
      const types = r["type"] as FhirCodeableConcept[] | undefined;
      const cls = r["class"] as FhirCoding | undefined;
      const type = (
        conceptName(types?.[0]) ??
        (cls?.code === "AMB" ? "Outpatient visit" : cls?.display) ??
        "Visit"
      ).replace(/\s*\((procedure|finding)\)$/, "");
      const participants = r["participant"] as { individual?: FhirReference }[] | undefined;
      return {
        id: r.id ?? `encounter-${i}`,
        date: period?.start ?? null,
        place,
        ours: place === clinicName,
        type,
        practitioner: participants?.find((p) => p.individual?.display)?.individual?.display ?? null,
      };
    })
    .sort((a, b) => (b.date ?? "").localeCompare(a.date ?? ""));
}
