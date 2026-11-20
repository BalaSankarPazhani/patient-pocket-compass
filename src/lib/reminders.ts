/**
 * "Check during this visit" (spec 04 D): deterministic rules over data the patient page has
 * already loaded. No network, no AI. Illustrative rules written for the demo; each reminder names
 * its source records so the doctor can verify before acting.
 */
import {
  formatFhirDate,
  formatLabNumber,
  latestLab,
  monthsBetween,
  type ConditionRow,
  type LabRow,
  type LabValue,
  type MedicationRow,
  type SmokingStatus,
  type TileKey,
  type TileReading,
  type VitalTile,
} from "./clinical";
import { findInvestigation } from "./investigations";
import { ageInYears } from "./patient";
import { celsiusToFahrenheit, type TempUnit } from "./vitals-entry";

export type ReminderId = "R1" | "R2" | "R3" | "R4" | "R5" | "R6" | "R7" | "R8" | "R9";

/** Where a reminder's evidence lives on the page; `id` is the FHIR id (or the lab/tile key). */
export interface ReminderSource {
  kind: "condition" | "medication" | "lab" | "vital" | "smoking";
  id: string;
  label: string;
  /** The FHIR record, e.g. "Condition/123" or "Observation/abc", when known. */
  reference?: string;
}

export interface Reminder {
  id: ReminderId;
  title: string;
  why: string;
  sources: ReminderSource[];
  /** Shown as a quiet line rather than a card (R9: our data never records these exams). */
  quiet?: boolean;
}

export interface ReminderInput {
  /** Clinic-local date, YYYY-MM-DD. */
  today: string;
  birthDate?: string | undefined;
  /** Active problems (social findings already removed). */
  problems: ConditionRow[];
  /** Active medication requests. */
  medications: MedicationRow[];
  labs: LabRow[];
  tiles: VitalTile[];
  smoking: SmokingStatus | null;
  /** The unit this device shows temperatures in. */
  tempUnit: TempUnit;
}

/** Safety first. */
export const REMINDER_ORDER: ReminderId[] = ["R5", "R6", "R7", "R4", "R2", "R1", "R3", "R8", "R9"];
export const MAX_REMINDERS = 5;

// ---------------------------------------------------------------------------------------------
// Matching problems and medicines

interface ConditionMatcher {
  codes: string[];
  text: RegExp;
  not?: RegExp;
}

const DIABETES: ConditionMatcher = {
  codes: ["44054006", "46635009", "73211009"],
  text: /diabet/i,
  not: /pre-?diabet|gestational|insipidus/i,
};
const PREDIABETES: ConditionMatcher = { codes: ["714628002", "15777000"], text: /pre-?diabet/i };
const CKD: ConditionMatcher = {
  codes: ["709044004", "431855005", "431856006", "433144002", "431857002", "433146000", "46177005"],
  text: /chronic kidney disease|\bckd\b/i,
};
const HYPERTENSION: ConditionMatcher = {
  codes: ["59621000", "38341003", "1201005", "10725009"],
  text: /hypertension/i,
  not: /pulmonary|ocular|intracranial/i,
};

function findProblem(problems: ConditionRow[], m: ConditionMatcher): ConditionRow | null {
  return (
    problems.find((p) => {
      if (p.clinicalStatus && p.clinicalStatus !== "active") return false;
      if (p.code && m.codes.includes(p.code)) return true;
      return m.text.test(p.name) && !(m.not?.test(p.name) ?? false);
    }) ?? null
  );
}

const NSAIDS = /\b(ibuprofen|diclofenac|naproxen|aceclofenac|aspirin)\b/i;
const SULFONYLUREAS = /\b(glimepiride|gliclazide|glibenclamide)\b/i;

/** An active NSAID; aspirin only above 75 mg (the cardiac dose doesn't count). */
function findNsaid(meds: MedicationRow[]): { med: MedicationRow; drug: string } | null {
  for (const med of meds) {
    if (med.status !== "active") continue;
    const drug = NSAIDS.exec(med.name)?.[1]?.toLowerCase();
    if (!drug) continue;
    if (drug === "aspirin") {
      const mg = /aspirin\D*?(\d+(?:\.\d+)?)\s*mg/i.exec(med.name)?.[1];
      if (!mg || Number(mg) <= 75) continue;
    }
    return { med, drug };
  }
  return null;
}

/**
 * "twice daily" from an Indian 1-0-1 style dosage, at the start ("1-0-1 after food") or as a
 * part of a structured dosage's text ("1 tablet · 1-0-½ · after food"); null otherwise.
 */
export function frequencyText(dosage: string | null): string | null {
  const slot = "(\\d*½|\\d+(?:[./]\\d)?)";
  const m = dosage
    ? new RegExp(`(?:^|·)\\s*${slot}\\s*-\\s*${slot}\\s*-\\s*${slot}(?![\\d.])`).exec(dosage)
    : null;
  if (!m) return null;
  const times = [m[1], m[2], m[3]].filter((x) => x !== "0").length;
  return ["", "once daily", "twice daily", "three times daily"][times] || null;
}

// ---------------------------------------------------------------------------------------------
// Formatting

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

function monthYear(date: string | null): string {
  const m = date ? /^(\d{4})-(\d{2})/.exec(date) : null;
  return m ? `${MONTHS[Number(m[2]) - 1]} ${m[1]}` : "";
}

const labText = (v: LabValue, withUnit = true) =>
  withUnit && v.unit ? `${v.text} ${v.unit === "%" ? "%" : v.unit}` : v.text;

function tile(tiles: VitalTile[], key: TileKey): VitalTile | undefined {
  return tiles.find((t) => t.key === key);
}

function bpText(r: TileReading): string {
  return `${r.values[0]}/${r.values[1]}`;
}

function tempText(celsius: number, unit: TempUnit): string {
  return unit === "F" ? `${celsiusToFahrenheit(celsius)} °F` : `${celsius} °C`;
}

const labSource = (v: LabValue & { row: LabRow }): ReminderSource => ({
  kind: "lab",
  id: v.row.key,
  label: v.row.name,
  reference: `Observation/${v.id}`,
});
const problemSource = (c: ConditionRow): ReminderSource => ({
  kind: "condition",
  id: c.id,
  label: c.name,
  reference: `Condition/${c.id}`,
});
const vitalSource = (key: TileKey, label: string, reading?: TileReading): ReminderSource => ({
  kind: "vital",
  id: key,
  label,
  ...(reading?.id ? { reference: `Observation/${reading.id}` } : {}),
});

// ---------------------------------------------------------------------------------------------
// The rules. Each returns a reminder or null.

type Rule = (input: ReminderInput) => Reminder | null;

/** R1: diabetes without an HbA1c in 6 months, or prediabetes without one in 12. */
const hba1cDue: Rule = ({ problems, labs, today }) => {
  const diabetes = findProblem(problems, DIABETES);
  const condition = diabetes ?? findProblem(problems, PREDIABETES);
  if (!condition) return null;
  const window = diabetes ? 6 : 12;
  const last = latestLab(labs, "hba1c");
  const months = last ? monthsBetween(last.date, today) : null;
  if (last && months !== null && months < window) return null;
  const since = condition.onset ? ` since ${monthYear(condition.onset)}` : "";
  return {
    id: "R1",
    title: "HbA1c due",
    why: `${condition.name}${since}; ${
      last ? `last HbA1c ${labText(last)} on ${formatFhirDate(last.date)}` : "no HbA1c on record"
    }`,
    sources: [problemSource(condition), ...(last ? [labSource(last)] : [])],
  };
};

/** R2: the last three HbA1c values each higher than the one before. */
const hba1cRising: Rule = ({ labs }) => {
  const values = labs
    .filter((r) => r.group === "hba1c")
    .flatMap((r) => r.values.map((v) => ({ ...v, row: r })))
    .filter((v) => v.value !== null)
    .sort((a, b) => a.time - b.time)
    .slice(-3);
  if (values.length < 3) return null;
  if (!(values[0]!.value! < values[1]!.value! && values[1]!.value! < values[2]!.value!))
    return null;
  const unit = values[2]!.unit === "%" ? " %" : values[2]!.unit ? ` ${values[2]!.unit}` : "";
  return {
    id: "R2",
    title: "HbA1c rising",
    why: `${values.map((v) => formatLabNumber(v.value!)).join(" → ")}${unit} (${monthYear(
      values[0]!.date,
    )} – ${monthYear(values[2]!.date)})`,
    sources: [labSource(values[2]!)],
  };
};

/** R3: diabetes, CKD or hypertension without a creatinine or eGFR in 12 months. */
const kidneyDue: Rule = ({ problems, labs, today }) => {
  const condition =
    findProblem(problems, CKD) ??
    findProblem(problems, DIABETES) ??
    findProblem(problems, HYPERTENSION);
  if (!condition) return null;
  const egfr = latestLab(labs, "egfr");
  const creatinine = latestLab(labs, "creatinine");
  // The newer of the two; eGFR wins a tie (it is the one the doctor acts on).
  const last =
    egfr && creatinine ? (creatinine.time > egfr.time ? creatinine : egfr) : (egfr ?? creatinine);
  const months = last ? monthsBetween(last.date, today) : null;
  if (last && months !== null && months < 12) return null;
  return {
    id: "R3",
    title: "Kidney function due",
    why: last
      ? `Last ${last.row.group === "egfr" ? "eGFR" : "creatinine"} ${labText(
          last,
          last.row.group !== "egfr",
        )} on ${formatFhirDate(last.date)}`
      : `No creatinine or eGFR on record (${condition.name.toLowerCase()})`,
    sources: [problemSource(condition), ...(last ? [labSource(last)] : [])],
  };
};

/** R4: hypertension and today's BP at or above 140/90. */
const bpAboveTarget: Rule = ({ problems, tiles }) => {
  const condition = findProblem(problems, HYPERTENSION);
  const bp = tile(tiles, "bloodPressure");
  if (!condition || !bp?.today) return null;
  const [sys, dia] = bp.today.values as [number, number];
  if (sys < 140 && dia < 90) return null;
  return {
    id: "R4",
    title: "BP above target",
    why: `Today ${bpText(bp.today)}${bp.last ? `; last ${bpText(bp.last)}` : ""}`,
    sources: [vitalSource("bloodPressure", "Blood pressure", bp.today), problemSource(condition)],
  };
};

/** R5: today's SpO₂ below 94 %. */
const lowSpo2: Rule = ({ tiles }) => {
  const spo2 = tile(tiles, "oxygenSaturation");
  if (!spo2?.today || spo2.today.values[0]! >= 94) return null;
  const last = spo2.last ? `; ${spo2.last.values[0]} % on ${formatFhirDate(spo2.last.date)}` : "";
  return {
    id: "R5",
    title: "Low oxygen saturation",
    why: `Today ${spo2.today.values[0]} %${last}`,
    sources: [vitalSource("oxygenSaturation", "SpO₂", spo2.today)],
  };
};

/** R6: fever today (≥ 38.0 °C) while an NSAID is on the active list. */
const feverOnNsaid: Rule = ({ tiles, medications, tempUnit }) => {
  const temp = tile(tiles, "temperature");
  if (!temp?.today || temp.today.values[0]! < 38) return null;
  const nsaid = findNsaid(medications);
  if (!nsaid) return null;
  return {
    id: "R6",
    title: "Fever while on an NSAID",
    why: `${tempText(temp.today.values[0]!, tempUnit)} today; ${nsaid.drug} on the list — consider dengue season`,
    sources: [
      vitalSource("temperature", "Temperature", temp.today),
      {
        kind: "medication",
        id: nsaid.med.id,
        label: nsaid.med.name,
        reference: `MedicationRequest/${nsaid.med.id}`,
      },
    ],
  };
};

/** R7: 65 or older on a sulfonylurea with HbA1c < 7 % or fasting glucose < 80 mg/dL. */
const hypoRisk: Rule = ({ birthDate, today, medications, labs }) => {
  const age = ageInYears(birthDate, today);
  if (age === null || age < 65) return null;
  const med = medications.find((m) => m.status === "active" && SULFONYLUREAS.test(m.name));
  if (!med) return null;
  const a1c = latestLab(labs, "hba1c");
  const fasting = latestLab(labs, "fastingGlucose");
  const lowA1c = a1c?.value != null && a1c.value < 7 ? a1c : null;
  const lowFasting = fasting?.value != null && fasting.value < 80 ? fasting : null;
  if (!lowA1c && !lowFasting) return null;
  const drug = SULFONYLUREAS.exec(med.name)![1]!.toLowerCase();
  const freq = frequencyText(med.dosage);
  const evidence = [
    lowA1c && `HbA1c ${labText(lowA1c)} on ${formatFhirDate(lowA1c.date)}`,
    lowFasting && `fasting glucose ${labText(lowFasting)} on ${formatFhirDate(lowFasting.date)}`,
  ].filter(Boolean);
  return {
    id: "R7",
    title: "Hypoglycaemia risk",
    why: `${age} y on ${drug}${freq ? ` ${freq}` : ""}; ${evidence.join("; ")}`,
    sources: [
      {
        kind: "medication",
        id: med.id,
        label: med.name,
        reference: `MedicationRequest/${med.id}`,
      },
      ...[lowA1c, lowFasting].filter((v) => v !== null).map(labSource),
    ],
  };
};

/** R8: current smoker. */
const smoker: Rule = ({ smoking }) => {
  if (!smoking?.current) return null;
  return {
    id: "R8",
    title: "Smoker",
    why: `${smoking.text} — offer cessation advice`,
    sources: [
      {
        kind: "smoking",
        id: smoking.id,
        label: "Smoking status",
        reference: `Observation/${smoking.id}`,
      },
    ],
  };
};

/**
 * Codes for a diabetic foot or eye examination. Our records never carry them (no Procedure
 * search), so R9 is shown only as a quiet line.
 */
const FOOT_EYE_EXAM_CODES = new Set(["401191002", "134388005", "36228007", "32473-1", "71446-9"]);

/** R9: diabetes and no foot or eye examination on record. */
const footEyeCheck: Rule = ({ problems, labs }) => {
  const condition = findProblem(problems, DIABETES);
  if (!condition) return null;
  if (labs.some((r) => r.code && FOOT_EYE_EXAM_CODES.has(r.code))) return null;
  return {
    id: "R9",
    title: "Annual foot and eye check",
    why: "None on record",
    sources: [problemSource(condition)],
    quiet: true,
  };
};

const RULES: Record<ReminderId, Rule> = {
  R1: hba1cDue,
  R2: hba1cRising,
  R3: kidneyDue,
  R4: bpAboveTarget,
  R5: lowSpo2,
  R6: feverOnNsaid,
  R7: hypoRisk,
  R8: smoker,
  R9: footEyeCheck,
};

/** Every rule that fires, safety first, at most five. */
export function checkDuringVisit(input: ReminderInput): Reminder[] {
  return REMINDER_ORDER.map((id) => RULES[id](input))
    .filter((r): r is Reminder => r !== null)
    .slice(0, MAX_REMINDERS);
}

/** One rule on its own, for tests. */
export function runRule(id: ReminderId, input: ReminderInput): Reminder | null {
  return RULES[id](input);
}

// ---------------------------------------------------------------------------------------------
// Actions in Finish visit (spec 06 D). The rules suggest what to check or advise; no action ever
// adds a diagnosis or a medicine.

export type ReminderAction =
  /** Adds an investigation (by its key in investigations.ts) to the visit. */
  | { kind: "investigation"; key: string; label: string; button: string }
  /** Appends text to Plan / advice: the reminder itself ("Note to plan") or a plain sentence. */
  | { kind: "plan"; text: string; button: string };

const investigation = (key: string, label?: string): ReminderAction => {
  const name = label ?? findInvestigation(key)?.label ?? key;
  return { kind: "investigation", key, label: name, button: `+ Investigation: ${name}` };
};
const noteToPlan = (r: Reminder): ReminderAction => ({
  kind: "plan",
  text: `${r.title}: ${r.why}`,
  button: "+ Note to plan",
});
const advice = (button: string, text: string): ReminderAction => ({
  kind: "plan",
  text,
  button: `+ Advice: ${button}`,
});

/** The buttons a reminder offers in Finish visit. */
export function reminderActions(r: Reminder): ReminderAction[] {
  switch (r.id) {
    case "R1":
    case "R2":
      return [investigation("hba1c")];
    case "R3":
      return [investigation("creatinine", "Creatinine"), investigation("egfr")];
    case "R4":
    case "R5":
      return [noteToPlan(r)];
    case "R6":
      return [
        investigation("ns1"),
        investigation("cbc", "CBC with platelets"),
        advice(
          "avoid NSAIDs, paracetamol only",
          "Avoid painkillers like ibuprofen and diclofenac; take only paracetamol for fever or pain.",
        ),
      ];
    case "R7":
      return [investigation("fbs", "Fasting blood glucose"), noteToPlan(r)];
    case "R8":
      return [advice("smoking cessation", "Stop smoking. Ask the clinic for help to quit.")];
    case "R9":
      return [investigation("foot-exam"), investigation("fundus")];
  }
}

/** The reminder's evidence a ServiceRequest may cite as reasonReference: Conditions and Observations. */
export function reminderReasons(r: Reminder): string[] {
  return r.sources.flatMap((s) =>
    s.reference && /^(Condition|Observation)\//.test(s.reference) ? [s.reference] : [],
  );
}
