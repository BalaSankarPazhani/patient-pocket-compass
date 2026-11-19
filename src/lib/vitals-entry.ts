/**
 * Vitals entry at the front desk (spec 03 E): field rules, unit conversion, BMI, the one FHIR
 * transaction that saves a visit's vitals, and the compact vitals line the queue shows.
 * Pure functions, tested beside this file. No network here (see visit-queries.ts).
 */
import {
  BP_PANEL_LOINCS,
  DIASTOLIC_LOINC,
  SINGLE_VITALS,
  SYSTOLIC_LOINC,
  VITAL_RANGES,
  vitalFlag,
  type FhirObservation,
  type RangeKey,
  type SingleVitalKey,
  type VitalFlag,
} from "./clinical";
import { toClinicIso } from "./clinic-time";
import { transitionEncounter, type FhirEncounter, type Reference } from "./visits";

export type TempUnit = "F" | "C";

export const VITAL_FIELDS = [
  "systolic",
  "diastolic",
  "heartRate",
  "temperature",
  "respiratoryRate",
  "oxygenSaturation",
  "height",
  "weight",
] as const;
export type VitalField = (typeof VITAL_FIELDS)[number];

/** What the form holds: the text of each input, plus the temperature unit toggle. */
export type VitalsDraft = Record<VitalField, string> & { tempUnit: TempUnit };

export const emptyVitalsDraft = (tempUnit: TempUnit = "F", height = ""): VitalsDraft => ({
  systolic: "",
  diastolic: "",
  heartRate: "",
  temperature: "",
  respiratoryRate: "",
  oxygenSaturation: "",
  height,
  weight: "",
  tempUnit,
});

interface FieldRule {
  label: string;
  /** Hard limits [min, max] in the unit the field is typed in; outside them the form won't save. */
  limits: [number, number];
  /** Decimal places kept; 0 means whole numbers only. */
  decimals: number;
  unit: string;
}

const FIELD_RULES: Record<Exclude<VitalField, "temperature">, FieldRule> = {
  systolic: { label: "Systolic", limits: [50, 260], decimals: 0, unit: "mmHg" },
  diastolic: { label: "Diastolic", limits: [30, 160], decimals: 0, unit: "mmHg" },
  heartRate: { label: "Heart rate", limits: [25, 250], decimals: 0, unit: "/min" },
  respiratoryRate: { label: "Respiratory rate", limits: [4, 70], decimals: 0, unit: "/min" },
  oxygenSaturation: { label: "SpO₂", limits: [50, 100], decimals: 0, unit: "%" },
  height: { label: "Height", limits: [40, 230], decimals: 1, unit: "cm" },
  weight: { label: "Weight", limits: [2, 300], decimals: 1, unit: "kg" },
};

const TEMP_RULES: Record<TempUnit, FieldRule> = {
  F: { label: "Temperature", limits: [90, 110], decimals: 1, unit: "°F" },
  C: { label: "Temperature", limits: [32, 43.5], decimals: 1, unit: "°C" },
};

export function fieldRule(field: VitalField, tempUnit: TempUnit): FieldRule {
  return field === "temperature" ? TEMP_RULES[tempUnit] : FIELD_RULES[field];
}

const round = (value: number, decimals: number) => {
  const f = 10 ** decimals;
  return Math.round(value * f) / f;
};

/** °F to °C, to 1 decimal (how temperature is always stored). */
export function fahrenheitToCelsius(f: number): number {
  return round(((f - 32) * 5) / 9, 1);
}

/** °C to °F, to 1 decimal (for showing a stored temperature on a °F device). */
export function celsiusToFahrenheit(c: number): number {
  return round((c * 9) / 5 + 32, 1);
}

/** BMI in kg/m², to 1 decimal. */
export function computeBmi(heightCm: number, weightKg: number): number {
  const m = heightCm / 100;
  return round(weightKg / (m * m), 1);
}

/** Asian BMI category (WHO 2004 / Indian consensus): ≥ 23 overweight, ≥ 25 obese. */
export function bmiCategory(bmi: number): string {
  if (bmi < 18.5) return "Underweight";
  if (bmi < 23) return "Normal";
  if (bmi < 25) return "Overweight";
  return "Obese";
}

/** The values to save, in stored units (temperature in °C). Absent: not entered. */
export type VitalsValues = Partial<Record<VitalField | "bmi", number>>;

export interface VitalsCheck {
  /** Null while any field has an error or nothing was entered. */
  values: VitalsValues | null;
  errors: Partial<Record<VitalField | "form", string>>;
  /** Out-of-normal-band notes, e.g. "High — above 100 /min". Never block saving. */
  hints: Partial<Record<VitalField, string>>;
  /** Live BMI from the height and weight typed, whether or not the form can save yet. */
  bmi: number | null;
}

const NUMBER = /^\d+(?:\.\d+)?$/;

/** The band edge in the unit the field is typed in, written the way the hint shows it. */
function bandEdge(field: VitalField, value: number, tempUnit: TempUnit): string {
  if (field === "temperature" && tempUnit === "F") return String(celsiusToFahrenheit(value));
  return String(value);
}

/**
 * Checks the form. Every field is optional but at least one vital must be entered; height alone
 * at its prefilled value does not count (it is last visit's height, not a new reading). BP needs
 * both numbers and systolic above diastolic. `prefilledHeight` is the text the height field
 * started with.
 */
export function checkVitals(draft: VitalsDraft, prefilledHeight = ""): VitalsCheck {
  const errors: VitalsCheck["errors"] = {};
  const hints: VitalsCheck["hints"] = {};
  const typed: Partial<Record<VitalField, number>> = {};

  for (const field of VITAL_FIELDS) {
    const text = draft[field].trim().replace(",", ".");
    if (!text) continue;
    const rule = fieldRule(field, draft.tempUnit);
    if (!NUMBER.test(text)) {
      errors[field] = `Enter ${rule.label.toLowerCase()} as a number.`;
      continue;
    }
    const value = Number(text);
    const [min, max] = rule.limits;
    if (value < min || value > max) {
      errors[field] = `${rule.label} must be between ${min} and ${max} ${rule.unit}.`;
      continue;
    }
    if (rule.decimals === 0 && !Number.isInteger(value)) {
      errors[field] = `Enter ${rule.label.toLowerCase()} as a whole number.`;
      continue;
    }
    typed[field] = round(value, rule.decimals);
  }

  const sys = typed.systolic;
  const dia = typed.diastolic;
  if (draft.systolic.trim() && !draft.diastolic.trim() && !errors.systolic) {
    errors.diastolic = "Enter the diastolic pressure too.";
  } else if (draft.diastolic.trim() && !draft.systolic.trim() && !errors.diastolic) {
    errors.systolic = "Enter the systolic pressure too.";
  } else if (sys !== undefined && dia !== undefined && sys <= dia) {
    errors.systolic = "Systolic must be higher than diastolic.";
  }

  const stored: VitalsValues = { ...typed };
  if (typed.temperature !== undefined && draft.tempUnit === "F") {
    stored.temperature = fahrenheitToCelsius(typed.temperature);
  }

  for (const field of VITAL_FIELDS) {
    const value = stored[field];
    if (value === undefined || errors[field]) continue;
    const range = VITAL_RANGES[field as RangeKey];
    const flag = vitalFlag(field as RangeKey, value);
    if (!flag || !range.normal) continue;
    const unit = fieldRule(field, draft.tempUnit).unit;
    hints[field] =
      flag === "H"
        ? `High — above ${bandEdge(field, range.normal[1], draft.tempUnit)} ${unit}`
        : `Low — below ${bandEdge(field, range.normal[0], draft.tempUnit)} ${unit}`;
  }

  const bmi =
    typed.height !== undefined && typed.weight !== undefined
      ? computeBmi(typed.height, typed.weight)
      : null;

  // Last visit's height, unchanged, is saved only to go with a new weight (BMI cites both).
  const heightIsNew = typed.height !== undefined && draft.height.trim() !== prefilledHeight.trim();
  if (stored.height !== undefined && !heightIsNew && stored.weight === undefined) {
    delete stored.height;
  }
  if (bmi !== null && stored.height !== undefined && stored.weight !== undefined) stored.bmi = bmi;

  const entered = VITAL_FIELDS.some((f) => stored[f] !== undefined);
  if (!entered && Object.keys(errors).length === 0) {
    errors.form = "Enter at least one vital sign.";
  }
  return { values: Object.keys(errors).length ? null : stored, errors, hints, bmi };
}

// ---------------------------------------------------------------------------------------------
// The transaction

const LOINC = "http://loinc.org";
const UCUM = "http://unitsofmeasure.org";
const CATEGORY = {
  coding: [
    {
      system: "http://terminology.hl7.org/CodeSystem/observation-category",
      code: "vital-signs",
      display: "Vital Signs",
    },
  ],
};
const INTERPRETATION_SYSTEM = "http://terminology.hl7.org/CodeSystem/v3-ObservationInterpretation";

const LOINC_DISPLAY: Record<string, string> = {
  "85354-9": "Blood pressure panel with all children optional",
  [SYSTOLIC_LOINC]: "Systolic blood pressure",
  [DIASTOLIC_LOINC]: "Diastolic blood pressure",
  "8867-4": "Heart rate",
  "8310-5": "Body temperature",
  "9279-1": "Respiratory rate",
  "59408-5": "Oxygen saturation in Arterial blood by Pulse oximetry",
  "8302-2": "Body height",
  "29463-7": "Body weight",
  "39156-5": "Body mass index (BMI) [Ratio]",
};

const code = (loinc: string, text: string) => ({
  coding: [{ system: LOINC, code: loinc, display: LOINC_DISPLAY[loinc] ?? text }],
  text,
});

const quantity = (value: number, unit: string) => ({ value, unit, system: UCUM, code: unit });

function interpretation(flag: VitalFlag | null) {
  if (!flag) return undefined;
  return [
    {
      coding: [
        { system: INTERPRETATION_SYSTEM, code: flag, display: flag === "H" ? "High" : "Low" },
      ],
    },
  ];
}

export interface VitalsTransactionInput {
  values: VitalsValues;
  patient: Reference;
  /** Today's Encounter as read from the server (its meta.versionId becomes the ifMatch). */
  encounter: FhirEncounter & { id: string };
  performer: Reference;
  now: Date;
  /** urn:uuid generator; injectable for tests. */
  uuid?: () => string;
}

export interface TransactionBundle {
  resourceType: "Bundle";
  type: "transaction";
  entry: {
    fullUrl: string;
    resource: FhirObservation | FhirEncounter;
    request: { method: "POST" | "PUT"; url: string; ifMatch?: string };
  }[];
}

const SINGLE_KEYS: SingleVitalKey[] = [
  "heartRate",
  "temperature",
  "respiratoryRate",
  "oxygenSaturation",
  "height",
  "weight",
  "bmi",
];

/**
 * One atomic FHIR transaction: an Observation per entered vital (BP as the 85354-9 panel with
 * systolic/diastolic components; BMI derivedFrom the height and weight in the same bundle), each
 * on today's Encounter and performed by the front desk, plus the Encounter moved arrived →
 * triaged with its version as ifMatch. If anything fails, the server saves nothing.
 */
export function buildVitalsTransaction(input: VitalsTransactionInput): TransactionBundle {
  const { values, patient, encounter, performer, now } = input;
  const uuid = input.uuid ?? (() => crypto.randomUUID());
  const effective = toClinicIso(now);
  const base = {
    resourceType: "Observation" as const,
    status: "final",
    category: [CATEGORY],
    subject: patient,
    encounter: { reference: `Encounter/${encounter.id}` },
    effectiveDateTime: effective,
    performer: [performer],
  };
  const entries: TransactionBundle["entry"] = [];
  const fullUrls: Partial<Record<SingleVitalKey, string>> = {};
  const add = (resource: FhirObservation) => {
    const fullUrl = `urn:uuid:${uuid()}`;
    entries.push({ fullUrl, resource, request: { method: "POST", url: "Observation" } });
    return fullUrl;
  };

  if (values.systolic !== undefined && values.diastolic !== undefined) {
    const component = (loinc: string, key: "systolic" | "diastolic", value: number) => {
      const interp = interpretation(vitalFlag(key, value));
      return {
        code: code(loinc, key === "systolic" ? "Systolic" : "Diastolic"),
        valueQuantity: quantity(value, "mm[Hg]"),
        ...(interp ? { interpretation: interp } : {}),
      };
    };
    add({
      ...base,
      code: code(BP_PANEL_LOINCS[1]!, "Blood pressure"),
      component: [
        component(SYSTOLIC_LOINC, "systolic", values.systolic),
        component(DIASTOLIC_LOINC, "diastolic", values.diastolic),
      ],
    });
  }

  for (const key of SINGLE_KEYS) {
    const value = values[key];
    if (value === undefined) continue;
    const def = SINGLE_VITALS.find((v) => v.key === key)!;
    const derivedFrom =
      key === "bmi" && fullUrls.height && fullUrls.weight
        ? { derivedFrom: [{ reference: fullUrls.height }, { reference: fullUrls.weight }] }
        : {};
    const interp = interpretation(vitalFlag(key, value));
    fullUrls[key] = add({
      ...base,
      code: code(def.loinc, def.label),
      valueQuantity: quantity(value, def.defaultUnit),
      ...(interp ? { interpretation: interp } : {}),
      ...derivedFrom,
    });
  }

  const triaged = transitionEncounter(encounter, "triaged", now);
  const versionId = encounter.meta?.versionId;
  entries.push({
    fullUrl: `Encounter/${encounter.id}`,
    resource: triaged,
    request: {
      method: "PUT",
      url: `Encounter/${encounter.id}`,
      ...(versionId ? { ifMatch: `W/"${versionId}"` } : {}),
    },
  });
  return { resourceType: "Bundle", type: "transaction", entry: entries };
}

// ---------------------------------------------------------------------------------------------
// Correcting vitals before the doctor calls the patient in (spec 04 F)

/** Today's latest recorded Observation per vital, as read from the server. */
export interface RecordedVitals {
  bloodPressure?: FhirObservation;
  single: Partial<Record<SingleVitalKey, FhirObservation>>;
}

const loincOf = (obs: FhirObservation) =>
  obs.code?.coding?.find((c) => c.system === LOINC || !c.system)?.code;

/** The latest live (not entered-in-error) Observation of each vital among a visit's Observations. */
export function recordedVitals(observations: FhirObservation[]): RecordedVitals {
  const out: RecordedVitals = { single: {} };
  const newer = (a: FhirObservation | undefined, b: FhirObservation) =>
    !a || (b.effectiveDateTime ?? "") >= (a.effectiveDateTime ?? "");
  for (const obs of observations) {
    if (obs.status === "entered-in-error" || obs.status === "cancelled") continue;
    const loinc = loincOf(obs);
    if (!loinc) continue;
    if (BP_PANEL_LOINCS.includes(loinc)) {
      if (newer(out.bloodPressure, obs)) out.bloodPressure = obs;
      continue;
    }
    const def = SINGLE_VITALS.find((v) => v.loinc === loinc);
    if (def && newer(out.single[def.key], obs)) out.single[def.key] = obs;
  }
  return out;
}

function bpParts(obs: FhirObservation | undefined): { systolic?: number; diastolic?: number } {
  const part = (loinc: string) =>
    obs?.component?.find((c) => c.code?.coding?.some((x) => x.code === loinc))?.valueQuantity
      ?.value;
  const systolic = part(SYSTOLIC_LOINC);
  const diastolic = part(DIASTOLIC_LOINC);
  return {
    ...(typeof systolic === "number" ? { systolic } : {}),
    ...(typeof diastolic === "number" ? { diastolic } : {}),
  };
}

/** The vitals form filled with what was recorded (temperature in the device's unit). */
export function draftFromRecorded(recorded: RecordedVitals, tempUnit: TempUnit): VitalsDraft {
  const draft = emptyVitalsDraft(tempUnit);
  const { systolic, diastolic } = bpParts(recorded.bloodPressure);
  if (systolic !== undefined && diastolic !== undefined) {
    draft.systolic = String(systolic);
    draft.diastolic = String(diastolic);
  }
  for (const field of VITAL_FIELDS) {
    if (field === "systolic" || field === "diastolic") continue;
    const value = recorded.single[field]?.valueQuantity?.value;
    if (typeof value !== "number") continue;
    draft[field] = String(
      field === "temperature" && tempUnit === "F" ? celsiusToFahrenheit(value) : value,
    );
  }
  return draft;
}

const same = (a: number | undefined, b: number | undefined) =>
  a === b || (a !== undefined && b !== undefined && Math.abs(a - b) < 1e-9);

export interface VitalsCorrectionInput {
  /** The corrected values in stored units (from checkVitals); absent means cleared. */
  values: VitalsValues;
  recorded: RecordedVitals;
  patient: Reference;
  /** Today's Encounter as read from the server: sent unchanged with ifMatch, so the correction
   * fails if the doctor has called the patient in meanwhile. */
  encounter: FhirEncounter & { id: string };
  performer: Reference;
  now: Date;
  uuid?: () => string;
}

/**
 * One atomic transaction correcting a visit's vitals: a changed value updates its Observation
 * (status amended, If-Match), a newly typed one is a new Observation, a cleared one is marked
 * entered-in-error. BMI follows height and weight. The Encounter is sent unchanged with If-Match.
 * Returns null when nothing changed.
 */
export function buildVitalsCorrection(input: VitalsCorrectionInput): TransactionBundle | null {
  const { values, recorded, patient, encounter, performer, now } = input;
  const uuid = input.uuid ?? (() => crypto.randomUUID());
  const entries: TransactionBundle["entry"] = [];
  const base = {
    resourceType: "Observation" as const,
    status: "final",
    category: [CATEGORY],
    subject: patient,
    encounter: { reference: `Encounter/${encounter.id}` },
    effectiveDateTime: toClinicIso(now),
    performer: [performer],
  };
  const put = (obs: FhirObservation & { id: string }) => {
    const versionId = (obs["meta"] as { versionId?: string } | undefined)?.versionId;
    entries.push({
      fullUrl: `Observation/${obs.id}`,
      resource: obs,
      request: {
        method: "PUT",
        url: `Observation/${obs.id}`,
        ...(versionId ? { ifMatch: `W/"${versionId}"` } : {}),
      },
    });
    return `Observation/${obs.id}`;
  };
  const post = (obs: FhirObservation) => {
    const fullUrl = `urn:uuid:${uuid()}`;
    entries.push({ fullUrl, resource: obs, request: { method: "POST", url: "Observation" } });
    return fullUrl;
  };
  /** Applies one vital: amend, add, mark entered-in-error, or nothing. Returns its reference. */
  const apply = (
    old: FhirObservation | undefined,
    changed: boolean,
    present: boolean,
    content: Partial<FhirObservation>,
  ): string | null => {
    if (old?.id) {
      if (!present) {
        put({ ...old, id: old.id, status: "entered-in-error" });
        return null;
      }
      if (!changed) return `Observation/${old.id}`;
      const { interpretation: _i, ...rest } = old;
      return put({ ...rest, ...content, id: old.id, status: "amended" });
    }
    return present ? post({ ...base, ...content }) : null;
  };

  // Blood pressure
  const oldBp = bpParts(recorded.bloodPressure);
  const bpPresent = values.systolic !== undefined && values.diastolic !== undefined;
  const component = (loinc: string, key: "systolic" | "diastolic", value: number) => {
    const interp = interpretation(vitalFlag(key, value));
    return {
      code: code(loinc, key === "systolic" ? "Systolic" : "Diastolic"),
      valueQuantity: quantity(value, "mm[Hg]"),
      ...(interp ? { interpretation: interp } : {}),
    };
  };
  apply(
    recorded.bloodPressure,
    !same(oldBp.systolic, values.systolic) || !same(oldBp.diastolic, values.diastolic),
    bpPresent,
    bpPresent
      ? {
          code: recorded.bloodPressure?.code ?? code(BP_PANEL_LOINCS[1]!, "Blood pressure"),
          component: [
            component(SYSTOLIC_LOINC, "systolic", values.systolic!),
            component(DIASTOLIC_LOINC, "diastolic", values.diastolic!),
          ],
        }
      : {},
  );

  // Single vitals; BMI last so it can cite this bundle's height and weight.
  const refs: Partial<Record<SingleVitalKey, string | null>> = {};
  for (const key of SINGLE_KEYS) {
    const def = SINGLE_VITALS.find((v) => v.key === key)!;
    const old = recorded.single[key];
    const value = values[key];
    const oldValue = old?.valueQuantity?.value;
    const interp = value !== undefined ? interpretation(vitalFlag(key, value)) : undefined;
    const derivedFrom =
      key === "bmi" && refs.height && refs.weight
        ? { derivedFrom: [{ reference: refs.height }, { reference: refs.weight }] }
        : {};
    refs[key] = apply(
      old,
      !same(typeof oldValue === "number" ? oldValue : undefined, value),
      value !== undefined,
      value !== undefined
        ? {
            code: old?.code ?? code(def.loinc, def.label),
            valueQuantity: quantity(value, def.defaultUnit),
            ...(interp ? { interpretation: interp } : {}),
            ...derivedFrom,
          }
        : {},
    );
  }

  if (entries.length === 0) return null;
  const versionId = encounter.meta?.versionId;
  entries.push({
    fullUrl: `Encounter/${encounter.id}`,
    resource: encounter,
    request: {
      method: "PUT",
      url: `Encounter/${encounter.id}`,
      ...(versionId ? { ifMatch: `W/"${versionId}"` } : {}),
    },
  });
  return { resourceType: "Bundle", type: "transaction", entry: entries };
}

// ---------------------------------------------------------------------------------------------
// The queue's compact vitals line

export interface VitalsLineItem {
  label: string;
  text: string;
  flag: VitalFlag | null;
}

/**
 * The visit's vitals as a short line, e.g. BP 148/92 ▲ · HR 72 · 98.6 °F · SpO₂ 96 %. BP, heart
 * rate, temperature (in the device's unit) and SpO₂ always; respiratory rate and BMI only when
 * outside the normal band. The latest reading of each wins.
 */
export function vitalsLine(observations: FhirObservation[], tempUnit: TempUnit): VitalsLineItem[] {
  const latest = new Map<string, FhirObservation>();
  for (const obs of observations) {
    if (obs.status === "entered-in-error" || obs.status === "cancelled") continue;
    const loinc = obs.code?.coding?.find((c) => c.system === LOINC || !c.system)?.code;
    if (!loinc) continue;
    const prev = latest.get(loinc);
    if (!prev || (obs.effectiveDateTime ?? "") >= (prev.effectiveDateTime ?? ""))
      latest.set(loinc, obs);
  }
  const single = (key: SingleVitalKey) => {
    const loinc = SINGLE_VITALS.find((v) => v.key === key)!.loinc;
    const v = latest.get(loinc)?.valueQuantity?.value;
    return typeof v === "number" ? v : null;
  };

  const items: VitalsLineItem[] = [];
  const bp = BP_PANEL_LOINCS.map((c) => latest.get(c)).find(Boolean);
  if (bp) {
    const part = (loinc: string) =>
      bp.component?.find((c) => c.code?.coding?.some((x) => x.code === loinc))?.valueQuantity
        ?.value;
    const sys = part(SYSTOLIC_LOINC);
    const dia = part(DIASTOLIC_LOINC);
    if (typeof sys === "number" && typeof dia === "number") {
      items.push({
        label: "BP",
        text: `${sys}/${dia}`,
        flag: vitalFlag("systolic", sys) ?? vitalFlag("diastolic", dia),
      });
    }
  }
  const hr = single("heartRate");
  if (hr !== null) items.push({ label: "HR", text: String(hr), flag: vitalFlag("heartRate", hr) });
  const temp = single("temperature");
  if (temp !== null) {
    const shown = tempUnit === "F" ? `${celsiusToFahrenheit(temp)} °F` : `${temp} °C`;
    items.push({ label: "", text: shown, flag: vitalFlag("temperature", temp) });
  }
  const spo2 = single("oxygenSaturation");
  if (spo2 !== null) {
    items.push({ label: "SpO₂", text: `${spo2} %`, flag: vitalFlag("oxygenSaturation", spo2) });
  }
  const rr = single("respiratoryRate");
  const rrFlag = vitalFlag("respiratoryRate", rr);
  if (rr !== null && rrFlag) items.push({ label: "RR", text: String(rr), flag: rrFlag });
  const bmi = single("bmi");
  const bmiFlag = vitalFlag("bmi", bmi);
  if (bmi !== null && bmiFlag) items.push({ label: "BMI", text: String(bmi), flag: bmiFlag });
  return items;
}
