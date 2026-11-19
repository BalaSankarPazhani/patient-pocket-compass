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

export interface VitalReading {
  /** The date/time exactly as recorded on the server. */
  date: string;
  /** Milliseconds since epoch, for ordering and chart axes. */
  time: number;
  value: number;
  unit: string;
}
export interface BloodPressureReading {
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
      bloodPressure.push({ date, time, systolic, diastolic, unit });
      continue;
    }

    const def = SINGLE_VITALS.find((v) => hasCode(obs.code, v.loinc));
    if (!def) continue;
    const value = quantityValue(obs.valueQuantity);
    if (value === null) continue;
    single[def.key].push({ date, time, value, unit: obs.valueQuantity?.unit ?? def.defaultUnit });
  }

  for (const key of Object.keys(single) as SingleVitalKey[]) single[key].sort((a, b) => a.time - b.time);
  bloodPressure.sort((a, b) => a.time - b.time);
  return { single, bloodPressure };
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
