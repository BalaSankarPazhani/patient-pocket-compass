/**
 * Finishing a visit (spec 04 E): the short list of common OPD diagnoses, the form's rules and the
 * one FHIR transaction that leaves the visit's record behind. Pure functions, tested beside this
 * file. No network here (see visit-queries.ts).
 */
import { addDays, clinicDate, toClinicIso } from "./clinic-time";
import {
  buildDosageInstruction,
  checkDosage,
  emptyDosage,
  isDosageEmpty,
  type Dosage,
  type DosageDraft,
} from "./dosage";
import { OUTPATIENT_NOTE_LOINC } from "./fhir-client";
import { INVESTIGATION_MAX, buildServiceRequest, type InvestigationEntry } from "./investigations";
import type { MedicineRoute } from "./medicines";
import { transitionEncounter, type FhirEncounter, type Reference } from "./visits";

const SNOMED = "http://snomed.info/sct";
const APPOINTMENT_TYPE_SYSTEM = "http://terminology.hl7.org/CodeSystem/v2-0276";
const LOINC = "http://loinc.org";

// ---------------------------------------------------------------------------------------------
// Diagnoses

export interface DiagnosisOption {
  /** SNOMED CT concept id. */
  code: string;
  /** What the doctor sees and what is saved as Condition.code.text. */
  label: string;
  /**
   * SNOMED CT's preferred term, saved as coding.display, when it differs from the label
   * (checked on tx.fhir.org, 2026-11-19).
   */
  display?: string;
  /** Other words a doctor might type, e.g. "URTI", "AGE", "DM". */
  aliases?: string[];
  /** Usually a working diagnosis in OPD (e.g. dengue before the NS1 result): starts "suspected". */
  suspected?: boolean;
}

/** About thirty diagnoses a GP in a South Indian OPD writes most days. */
export const COMMON_DIAGNOSES: DiagnosisOption[] = [
  { code: "386661006", label: "Fever", aliases: ["pyrexia"] },
  {
    code: "34014006",
    label: "Viral fever",
    display: "Viral disease",
    aliases: ["viral infection"],
  },
  {
    code: "54150009",
    label: "Upper respiratory tract infection",
    display: "Upper respiratory infection",
    aliases: ["URTI", "URI", "cold"],
  },
  { code: "195662009", label: "Acute viral pharyngitis", aliases: ["sore throat"] },
  { code: "10509002", label: "Acute bronchitis", aliases: ["chest infection"] },
  {
    code: "25374005",
    label: "Acute gastroenteritis",
    display: "Gastroenteritis",
    aliases: ["AGE", "loose stools"],
  },
  { code: "62315008", label: "Diarrhoea", display: "Diarrhea", aliases: ["diarrhea"] },
  {
    code: "38362002",
    label: "Dengue fever",
    display: "Dengue",
    aliases: ["dengue"],
    suspected: true,
  },
  { code: "4834000", label: "Typhoid fever", aliases: ["enteric fever"], suspected: true },
  { code: "61462000", label: "Malaria", suspected: true },
  {
    code: "68566005",
    label: "Urinary tract infection",
    display: "Urinary tract infectious disease",
    aliases: ["UTI"],
  },
  {
    code: "59621000",
    label: "Hypertension",
    display: "Essential hypertension",
    aliases: ["HTN", "high BP", "essential hypertension"],
  },
  {
    code: "44054006",
    label: "Type 2 diabetes mellitus",
    aliases: ["T2DM", "DM", "diabetes", "sugar"],
  },
  {
    code: "230572002",
    label: "Diabetic neuropathy",
    display: "Neuropathy due to diabetes mellitus",
    aliases: ["tingling", "neuropathy"],
  },
  {
    code: "302866003",
    label: "Hypoglycaemia",
    display: "Hypoglycemia",
    aliases: ["hypoglycemia", "low sugar"],
  },
  { code: "40930008", label: "Hypothyroidism", aliases: ["thyroid"] },
  {
    code: "55822004",
    label: "Hyperlipidaemia",
    display: "Hyperlipidemia",
    aliases: ["hyperlipidemia", "cholesterol"],
  },
  {
    code: "281239006",
    label: "Asthma exacerbation",
    display: "Acute asthma",
    aliases: ["wheeze", "asthma"],
  },
  {
    code: "195951007",
    label: "COPD exacerbation",
    display: "Acute exacerbation of chronic obstructive pulmonary disease",
    aliases: ["AECOPD", "COPD"],
  },
  { code: "61582004", label: "Allergic rhinitis", aliases: ["sneezing"] },
  { code: "279039007", label: "Low back pain", aliases: ["LBP", "backache"] },
  { code: "239873007", label: "Osteoarthritis of knee", aliases: ["OA knee", "knee pain"] },
  {
    code: "87522002",
    label: "Iron deficiency anaemia",
    display: "Iron deficiency anemia",
    aliases: ["anemia", "IDA"],
  },
  { code: "34713006", label: "Vitamin D deficiency" },
  { code: "37796009", label: "Migraine" },
  { code: "25064002", label: "Headache" },
  { code: "404640003", label: "Dizziness", aliases: ["giddiness", "vertigo"] },
  { code: "4556007", label: "Gastritis", aliases: ["acidity", "dyspepsia"] },
  {
    code: "235595009",
    label: "Gastro-oesophageal reflux disease",
    display: "Gastroesophageal reflux disease",
    aliases: ["GERD", "GORD"],
  },
  { code: "9826008", label: "Conjunctivitis", aliases: ["red eye", "madras eye"] },
  { code: "128869009", label: "Scabies", display: "Infestation by Sarcoptes scabiei var hominis" },
  {
    code: "47382004",
    label: "Fungal skin infection",
    display: "Dermatophytosis",
    aliases: ["tinea", "ringworm"],
  },
  { code: "197480006", label: "Anxiety disorder", aliases: ["anxiety"] },
];

/** SNOMED's preferred term for a picked diagnosis (the label for one not on the list). */
function snomedDisplay(d: DiagnosisEntry): string {
  const option = COMMON_DIAGNOSES.find((o) => o.code === d.code);
  return option?.display ?? option?.label ?? d.label;
}

const normalise = (s: string) =>
  s
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .trim();

/**
 * Diagnoses matching what the doctor typed: label or alias words starting with each typed
 * word. Label-start matches first. Empty query: nothing.
 */
export function searchDiagnoses(query: string, limit = 8): DiagnosisOption[] {
  const words = normalise(query).split(" ").filter(Boolean);
  if (words.length === 0) return [];
  const score = (d: DiagnosisOption): number => {
    const names = [d.label, ...(d.aliases ?? [])].map(normalise);
    let best = -1;
    names.forEach((name, i) => {
      const nameWords = name.split(" ");
      const all = words.every((w) => nameWords.some((nw) => nw.startsWith(w)));
      if (!all) return;
      const s = (name.startsWith(words[0]!) ? 2 : 1) + (i === 0 ? 1 : 0);
      best = Math.max(best, s);
    });
    return best;
  };
  return COMMON_DIAGNOSES.map((d) => ({ d, s: score(d) }))
    .filter((x) => x.s >= 0)
    .sort((a, b) => b.s - a.s || a.d.label.localeCompare(b.d.label))
    .slice(0, limit)
    .map((x) => x.d);
}

// ---------------------------------------------------------------------------------------------
// The form

export interface DiagnosisEntry {
  label: string;
  /** SNOMED code from the list; null for free text. */
  code: string | null;
  suspected: boolean;
}

export interface MedicineDraft {
  drug: string;
  /** The catalogue medicine picked (spec 06 A); null for free text. */
  catalogueId: string | null;
  /** From the catalogue; null for free text (no site, food shown). */
  route: MedicineRoute | null;
  dosage: DosageDraft;
  /**
   * Set while the row is a dictated draft (spec 07 G): what was heard and the words not
   * understood. The doctor confirms (clears it) or deletes the row; editing a field doesn't.
   */
  dictated?: { heard: string; unparsed: string[] };
}

// ---------------------------------------------------------------------------------------------
// Follow-up (spec 05 B)

export type FollowUpKey = "none" | "3d" | "1w" | "2w" | "1m" | "3m";

export interface FollowUpOption {
  key: FollowUpKey;
  label: string;
  /** Days from today to the middle of the requested window. */
  days: number;
  /** Days either side of the middle: ±1 for 3 days, ±2 otherwise. */
  window: number;
}

/** The doctor's chips. A month counts as 30 days and three months as 90. */
export const FOLLOW_UP_OPTIONS: FollowUpOption[] = [
  { key: "3d", label: "3 days", days: 3, window: 1 },
  { key: "1w", label: "1 week", days: 7, window: 2 },
  { key: "2w", label: "2 weeks", days: 14, window: 2 },
  { key: "1m", label: "1 month", days: 30, window: 2 },
  { key: "3m", label: "3 months", days: 90, window: 2 },
];

export const FOLLOW_UP_FOR_MAX = 200;

export interface FollowUp {
  option: FollowUpOption;
  /** What the follow-up is for, e.g. "BP review"; "" when not given. */
  reason: string;
}

/** The requested window as clinic dates [start, end], inclusive. */
export function followUpWindow(
  option: FollowUpOption,
  today: string,
): { start: string; end: string } {
  return {
    start: addDays(today, option.days - option.window),
    end: addDays(today, option.days + option.window),
  };
}

/** "Follow-up in about 2 weeks": stored as the proposed Appointment's description. */
export const followUpDescription = (option: FollowUpOption) => `Follow-up in about ${option.label}`;

export interface FinishVisitDraft {
  complaint: string;
  findings: string;
  plan: string;
  diagnoses: DiagnosisEntry[];
  /** Names of already-active problems the doctor confirmed are still active. */
  stillActive: string[];
  /** Tests ordered today (spec 06 D), from the list, a reminder or free text. */
  investigations: InvestigationEntry[];
  medicines: MedicineDraft[];
  followUp: FollowUpKey;
  followUpFor: string;
}

/** Plan / advice with `text` appended on a new line (a reminder's note or advice, spec 06 D). */
export const appendToPlan = (plan: string, text: string) =>
  plan.trim() ? `${plan.replace(/\s+$/, "")}\n${text}` : text;

export const emptyMedicine = (): MedicineDraft => ({
  drug: "",
  catalogueId: null,
  route: null,
  dosage: emptyDosage(),
});

export const NOTE_MAX = 4000;
export const DIAGNOSIS_MAX = 200;
const DRUG_MAX = 200;

export interface Medicine {
  drug: string;
  dosage: Dosage;
}

export interface FinishVisitValues {
  complaint: string;
  findings: string;
  plan: string;
  diagnoses: DiagnosisEntry[];
  stillActive: string[];
  investigations: InvestigationEntry[];
  medicines: Medicine[];
  /** Null when the doctor chose None. */
  followUp?: FollowUp | null;
}

export interface FinishVisitCheck {
  values: FinishVisitValues | null;
  /**
   * Keys: "complaint" | "findings" | "plan" | "followUpFor" | `diagnosis-${i}` |
   * `investigation-${i}` | `drug-${i}` |
   * `amount-${i}` | `pattern-${i}` | `site-${i}` | `days-${i}`.
   */
  errors: Record<string, string>;
}

/**
 * Checks the panel. Everything is optional; a medicine row that is entirely empty is ignored,
 * otherwise it needs the drug and a complete dosage (see dosage.ts checkDosage).
 */
export function checkFinishVisit(draft: FinishVisitDraft): FinishVisitCheck {
  const errors: Record<string, string> = {};
  const notes = {
    complaint: draft.complaint.trim(),
    findings: draft.findings.trim(),
    plan: draft.plan.trim(),
  };
  for (const [key, text] of Object.entries(notes)) {
    if (text.length > NOTE_MAX) errors[key] = `Keep this under ${NOTE_MAX} characters.`;
  }
  const diagnoses: DiagnosisEntry[] = [];
  draft.diagnoses.forEach((d, i) => {
    const label = d.label.trim();
    if (!label) return;
    if (label.length > DIAGNOSIS_MAX) {
      errors[`diagnosis-${i}`] = `Keep a diagnosis under ${DIAGNOSIS_MAX} characters.`;
    }
    diagnoses.push({ ...d, label });
  });
  const investigations: InvestigationEntry[] = [];
  draft.investigations.forEach((x, i) => {
    const label = x.label.trim();
    if (!label) return;
    if (label.length > INVESTIGATION_MAX) {
      errors[`investigation-${i}`] = `Keep an investigation under ${INVESTIGATION_MAX} characters.`;
    }
    investigations.push({ ...x, label });
  });
  const medicines: Medicine[] = [];
  draft.medicines.forEach((m, i) => {
    const drug = m.drug.trim();
    if (m.dictated) errors[`dictated-${i}`] = "Confirm or delete this dictated medicine.";
    if (!drug && isDosageEmpty(m.dosage)) return;
    if (!drug) errors[`drug-${i}`] = "Enter the medicine.";
    else if (drug.length > DRUG_MAX) {
      errors[`drug-${i}`] = `Keep this under ${DRUG_MAX} characters.`;
    }
    const dosage = checkDosage(m.dosage, m.route);
    for (const [key, message] of Object.entries(dosage.errors)) errors[`${key}-${i}`] = message;
    if (drug && dosage.value) medicines.push({ drug, dosage: dosage.value });
  });
  const option = FOLLOW_UP_OPTIONS.find((o) => o.key === draft.followUp) ?? null;
  const followUpFor = draft.followUpFor.trim();
  if (option && followUpFor.length > FOLLOW_UP_FOR_MAX) {
    errors["followUpFor"] = `Keep this under ${FOLLOW_UP_FOR_MAX} characters.`;
  }
  return {
    values: Object.keys(errors).length
      ? null
      : {
          ...notes,
          diagnoses,
          stillActive: draft.stillActive,
          investigations,
          medicines,
          followUp: option ? { option, reason: followUpFor } : null,
        },
    errors,
  };
}

/**
 * The visit note as plain text: the three notes, the investigations ordered (so Today's note
 * shows them without another request) and the problems reviewed as still active.
 */
export function visitNoteText(values: FinishVisitValues): string {
  const lines: string[] = [];
  const section = (title: string, text: string) => {
    if (text) lines.push(`${title}:\n${text}`);
  };
  section("Complaint", values.complaint);
  section("Findings", values.findings);
  section("Investigations", values.investigations.map((x) => x.label).join("; "));
  section("Plan / advice", values.plan);
  if (values.stillActive.length) {
    lines.push(`Reviewed, still active: ${values.stillActive.join("; ")}`);
  }
  return lines.join("\n\n");
}

/** UTF-8 text as base64 (FHIR Attachment.data). */
export function toBase64(text: string): string {
  const bytes = new TextEncoder().encode(text);
  let binary = "";
  for (const b of bytes) binary += String.fromCharCode(b);
  return btoa(binary);
}

/** Decodes Attachment.data written by toBase64 (or any UTF-8 base64). */
export function fromBase64(data: string): string {
  const binary = atob(data);
  const bytes = Uint8Array.from(binary, (c) => c.charCodeAt(0));
  return new TextDecoder().decode(bytes);
}

// ---------------------------------------------------------------------------------------------
// The transaction

type Resource = { resourceType: string; id?: string; [key: string]: unknown };

export interface FinishVisitBundle {
  resourceType: "Bundle";
  type: "transaction";
  entry: {
    fullUrl: string;
    resource: Resource;
    request: { method: "POST" | "PUT"; url: string; ifMatch?: string };
  }[];
}

export interface FinishVisitInput {
  values: FinishVisitValues;
  patient: Reference;
  /** Today's Encounter as read from the server (its version becomes ifMatch). */
  encounter: FhirEncounter & { id: string };
  doctor: Reference;
  now: Date;
  /** urn:uuid generator; injectable for tests. */
  uuid?: () => string;
}

const ifMatch = (r: { meta?: { versionId?: string } }) =>
  r.meta?.versionId ? { ifMatch: `W/"${r.meta.versionId}"` } : {};

/**
 * The doctor's follow-up request: a `proposed` Appointment with the requested window, the reason,
 * Patient and Dr. Anu as participants (needs-action) and the visit's Encounter as supporting
 * information. No start time and no token: the front desk books it at checkout (a token is
 * given on the day, at check-in).
 */
export function buildFollowUpAppointment(input: {
  followUp: FollowUp;
  patient: Reference;
  doctor: Reference;
  encounterId: string;
  now: Date;
}): Resource {
  const { followUp, patient, doctor, encounterId, now } = input;
  const window = followUpWindow(followUp.option, clinicDate(now));
  return {
    resourceType: "Appointment",
    status: "proposed",
    appointmentType: {
      coding: [
        {
          system: APPOINTMENT_TYPE_SYSTEM,
          code: "FOLLOWUP",
          display: "A follow up visit from a previous appointment",
        },
      ],
    },
    reasonCode: [{ text: followUp.reason || "Follow-up" }],
    description: followUpDescription(followUp.option),
    requestedPeriod: [window],
    created: toClinicIso(now),
    supportingInformation: [{ reference: `Encounter/${encounterId}` }],
    participant: [
      { actor: patient, required: "required", status: "needs-action" },
      { actor: doctor, required: "required", status: "needs-action" },
    ],
  };
}

/**
 * One atomic FHIR transaction for "Finish visit": the outpatient note (DocumentReference, LOINC
 * 34108-1) when anything was written, a Condition per diagnosis made today, a ServiceRequest per
 * investigation, a MedicationRequest per medicine, the follow-up request (a proposed Appointment) when one was set, and the
 * Encounter (finished) with its version as ifMatch. The visit's Appointment stays `arrived`: it
 * becomes `fulfilled` at checkout (spec 05 C). If anything fails, or the Encounter changed
 * meanwhile, the server saves nothing.
 */
export function buildFinishVisitTransaction(input: FinishVisitInput): FinishVisitBundle {
  const { values, patient, encounter, doctor, now } = input;
  const uuid = input.uuid ?? (() => crypto.randomUUID());
  const at = toClinicIso(now);
  const encounterRef = { reference: `Encounter/${encounter.id}` };
  const entries: FinishVisitBundle["entry"] = [];
  const post = (resource: Resource) =>
    entries.push({
      fullUrl: `urn:uuid:${uuid()}`,
      resource,
      request: { method: "POST", url: resource.resourceType },
    });

  const note = visitNoteText(values);
  if (note) {
    post({
      resourceType: "DocumentReference",
      status: "current",
      type: {
        coding: [{ system: LOINC, code: OUTPATIENT_NOTE_LOINC, display: "Outpatient Note" }],
        text: "Outpatient note",
      },
      subject: patient,
      date: at,
      author: [doctor],
      context: { encounter: [encounterRef], period: { start: at } },
      content: [
        {
          attachment: {
            contentType: "text/plain",
            data: toBase64(note),
            title: "Outpatient note",
            creation: at,
          },
        },
      ],
    });
  }

  for (const d of values.diagnoses) {
    post({
      resourceType: "Condition",
      clinicalStatus: {
        coding: [
          { system: "http://terminology.hl7.org/CodeSystem/condition-clinical", code: "active" },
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
      code: d.code
        ? { coding: [{ system: SNOMED, code: d.code, display: snomedDisplay(d) }], text: d.label }
        : { text: d.label },
      subject: patient,
      encounter: encounterRef,
      onsetDateTime: clinicDate(now),
      recordedDate: at,
      recorder: doctor,
    });
  }

  for (const entry of values.investigations) {
    post(buildServiceRequest({ entry, patient, encounterId: encounter.id, doctor, at }));
  }

  for (const m of values.medicines) {
    post({
      resourceType: "MedicationRequest",
      status: "active",
      intent: "order",
      medicationCodeableConcept: { text: m.drug },
      subject: patient,
      encounter: encounterRef,
      authoredOn: at,
      requester: doctor,
      dosageInstruction: [buildDosageInstruction(m.dosage)],
    });
  }

  if (values.followUp) {
    post(
      buildFollowUpAppointment({
        followUp: values.followUp,
        patient,
        doctor,
        encounterId: encounter.id,
        now,
      }),
    );
  }

  entries.push({
    fullUrl: `Encounter/${encounter.id}`,
    resource: transitionEncounter(encounter, "finished", now),
    request: { method: "PUT", url: `Encounter/${encounter.id}`, ...ifMatch(encounter) },
  });
  return { resourceType: "Bundle", type: "transaction", entry: entries };
}
