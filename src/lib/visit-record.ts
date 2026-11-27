/**
 * One finished visit as checkout and the prescription slip show it (spec 05 C, D), shaped from
 * the visit-record batch (fhir-client.ts buildVisitRecordBatch). Pure functions, tested beside
 * this file.
 */
import type { FhirObservation } from "./clinical";
import { withPlainPattern } from "./dosage";
import { vitalsLine } from "./vitals-entry";
import { fromBase64 } from "./finish-visit";
import type { FhirPatient } from "./patient";
import { isFollowUp, tokenNumber, type FhirAppointment, type FhirEncounter } from "./visits";

type AnyResource = { resourceType?: string; [key: string]: unknown };

export interface NoteSections {
  complaint: string;
  findings: string;
  plan: string;
  /** "Reviewed, still active: …" problems. */
  stillActive: string[];
}

const SECTION_TITLES: Record<string, keyof Omit<NoteSections, "stillActive">> = {
  Complaint: "complaint",
  Findings: "findings",
  "Plan / advice": "plan",
};

/** Splits the outpatient note text written at Finish visit back into its sections. */
export function noteSections(text: string): NoteSections {
  const out: NoteSections = { complaint: "", findings: "", plan: "", stillActive: [] };
  for (const block of text.split(/\n{2,}/)) {
    const reviewed = block.match(/^Reviewed, still active: (.*)$/s);
    if (reviewed) {
      out.stillActive = reviewed[1]!
        .split(";")
        .map((s) => s.trim())
        .filter(Boolean);
      continue;
    }
    const m = block.match(/^([^:\n]+):\n([\s\S]*)$/);
    const key = m ? SECTION_TITLES[m[1]!] : undefined;
    if (key) out[key] = m![2]!.trim();
  }
  return out;
}

export interface RecordDiagnosis {
  id: string;
  label: string;
  suspected: boolean;
}

export interface RecordInvestigation {
  id: string;
  label: string;
}

export interface RecordMedicine {
  id: string;
  drug: string;
  dosage: string;
  days: number | null;
  /** The patient's plain-language line (Stage 6 patientInstruction); "" on older records. */
  instruction: string;
}

export interface VisitRecord {
  encounter: FhirEncounter & { id: string };
  patient: FhirPatient | null;
  /** The visit's own Appointment (token, reason). */
  appointment: FhirAppointment | null;
  token: number | null;
  /** The note's text, or null when none was written. */
  noteText: string | null;
  note: NoteSections | null;
  diagnoses: RecordDiagnosis[];
  /** Tests ordered at Finish visit (ServiceRequests, spec 06 D). */
  investigations: RecordInvestigation[];
  medicines: RecordMedicine[];
  /** Vital-sign Observations recorded on the visit. */
  vitals: FhirObservation[];
  /** The doctor's follow-up: proposed, or booked (with start). */
  followUp: FhirAppointment | null;
  /** The doctor's signature as the slip shows it (spec 08 E3); only from the slip endpoint. */
  signature?: SlipSignature | undefined;
  /** "Copy · reprinted 21 Nov 4:12 pm by front desk" from the second print opening on (08 D4). */
  reprint?: string | null | undefined;
}

/**
 * `signed`: the latest signature matches the content as it is now — the slip carries the image
 * (when one is uploaded), who signed and when, and the verification code. `changed`: signed, but
 * the content changed since. `unsigned`: never signed.
 */
export type SlipSignature =
  | {
      state: "signed";
      /** "RX-7K2M9-QXD5A". */
      code: string;
      /** "21 Nov 2026 4:05 pm". */
      signedAt: string;
      by: string;
      /** A data: URL of the doctor's signature image, or null when none is uploaded. */
      image: string | null;
    }
  | { state: "changed" | "unsigned" };

function docText(doc: AnyResource | undefined): string | null {
  const content = doc?.["content"] as
    { attachment?: { data?: string; contentType?: string } }[] | undefined;
  const attachment = content?.find((c) => c.attachment?.data)?.attachment;
  if (!attachment?.data || !attachment.contentType?.startsWith("text/plain")) return null;
  try {
    return fromBase64(attachment.data);
  } catch {
    return null;
  }
}

const isLive = (r: AnyResource) => r["status"] !== "entered-in-error";

/**
 * The batch's seven result lists, in request order: [Encounter + Patient + Appointment, notes,
 * Conditions, MedicationRequests, vital-sign Observations, Appointments pointing at the visit,
 * ServiceRequests]. Null when the Encounter isn't there.
 */
export function toVisitRecord(results: AnyResource[][]): VisitRecord | null {
  const [
    visit = [],
    notes = [],
    conditions = [],
    meds = [],
    vitals = [],
    linked = [],
    orders = [],
  ] = results;
  const encounter = visit.find((r) => r.resourceType === "Encounter") as
    (FhirEncounter & { id: string }) | undefined;
  if (!encounter?.id) return null;
  const patient = (visit.find((r) => r.resourceType === "Patient") as FhirPatient) ?? null;
  const appointment =
    (visit.find((r) => r.resourceType === "Appointment") as FhirAppointment) ?? null;
  const doc = notes.find((r) => r.resourceType === "DocumentReference" && isLive(r));
  const noteText = docText(doc);

  const diagnoses = conditions
    .filter((r) => r.resourceType === "Condition" && isLive(r))
    .map((c) => {
      const code = c["code"] as { text?: string; coding?: { display?: string }[] } | undefined;
      const ver = c["verificationStatus"] as { coding?: { code?: string }[] } | undefined;
      return {
        id: String(c["id"] ?? ""),
        label: code?.text ?? code?.coding?.[0]?.display ?? "Diagnosis",
        suspected: ver?.coding?.some((x) => x.code === "provisional") ?? false,
      };
    });

  const investigations = orders
    .filter((r) => r.resourceType === "ServiceRequest" && isLive(r) && r["status"] !== "revoked")
    .sort((a, b) => String(a["authoredOn"] ?? "").localeCompare(String(b["authoredOn"] ?? "")))
    .map((r) => {
      const code = r["code"] as { text?: string; coding?: { display?: string }[] } | undefined;
      return {
        id: String(r["id"] ?? ""),
        label: code?.text ?? code?.coding?.[0]?.display ?? "Investigation",
      };
    });

  const medicines = meds
    .filter((r) => r.resourceType === "MedicationRequest" && isLive(r))
    .sort((a, b) => String(a["authoredOn"] ?? "").localeCompare(String(b["authoredOn"] ?? "")))
    .map((m) => {
      const med = m["medicationCodeableConcept"] as { text?: string } | undefined;
      const dosage = m["dosageInstruction"] as
        { text?: string; patientInstruction?: string }[] | undefined;
      const supply = (
        m["dispenseRequest"] as { expectedSupplyDuration?: { value?: number } } | undefined
      )?.expectedSupplyDuration?.value;
      return {
        id: String(m["id"] ?? ""),
        drug: med?.text ?? "Medicine",
        dosage: dosage?.[0]?.text ?? "",
        days: typeof supply === "number" ? supply : null,
        instruction: dosage?.[0]?.patientInstruction ?? "",
      };
    });

  const followUp =
    (linked as FhirAppointment[]).find(
      (a) =>
        a.resourceType === "Appointment" &&
        isFollowUp(a) &&
        a.status !== "cancelled" &&
        a.status !== "entered-in-error",
    ) ?? null;

  return {
    encounter,
    patient,
    appointment,
    token: appointment ? tokenNumber(appointment) : null,
    noteText,
    note: noteText ? noteSections(noteText) : null,
    diagnoses,
    investigations,
    medicines,
    vitals: vitals.filter(
      (r) => r.resourceType === "Observation" && isLive(r),
    ) as FhirObservation[],
    followUp,
  };
}

/**
 * Whether dosage text already says how long to take it ("· 30 days", "for 2 weeks", "continue").
 * Stage 6+ writes the days into the text; Stage 4–5 kept them only in expectedSupplyDuration.
 */
export function statesDuration(text: string): boolean {
  return /\b\d+\s*(d|days?|wks?|weeks?|months?)\b|\bcontinue\b/i.test(text);
}

/**
 * "1-0-1 after food · 5 days". The days (`dispenseRequest.expectedSupplyDuration`) are appended
 * only when the dosage text doesn't already state a duration, so a record that has both doesn't
 * print "30 days · 30 days".
 */
export function medicineLine(m: Pick<RecordMedicine, "dosage" | "days">): string {
  const days =
    m.days !== null && !statesDuration(m.dosage) ? `${m.days} day${m.days === 1 ? "" : "s"}` : null;
  return [m.dosage || null, days].filter(Boolean).join(" · ");
}

/**
 * The line the printed slip shows (spec 12 A4): medicineLine with the pattern in plain words —
 * "1 tablet · 1-0-1 (morning and night · after food) · 30 days". The signature still covers
 * medicineLine, so explaining it never changes what was signed.
 */
export function slipMedicineLine(m: Pick<RecordMedicine, "dosage" | "days">): string {
  return withPlainPattern(medicineLine(m));
}

const WEIGHT_LOINC = "29463-7";

/**
 * The slip's "Today" line: BP, pulse, temperature in °F, SpO₂ and weight, the latest of each,
 * e.g. "BP 148/92 mmHg · Pulse 88 /min · Temp 99.1 °F · SpO₂ 97 % · Weight 61.5 kg".
 */
export function slipVitals(observations: FhirObservation[]): string[] {
  const labels: Record<string, (text: string) => string> = {
    BP: (t) => `BP ${t} mmHg`,
    HR: (t) => `Pulse ${t} /min`,
    "": (t) => `Temp ${t}`,
    "SpO₂": (t) => `SpO₂ ${t}`,
  };
  const out = vitalsLine(observations, "F").flatMap((item) => {
    const label = labels[item.label];
    return label ? [label(item.text)] : [];
  });
  const weight = observations
    .filter(
      (o) =>
        o.status !== "entered-in-error" &&
        o.code?.coding?.some((c) => c.code === WEIGHT_LOINC) &&
        typeof o.valueQuantity?.value === "number",
    )
    .sort((a, b) => (b.effectiveDateTime ?? "").localeCompare(a.effectiveDateTime ?? ""))[0];
  if (weight) out.push(`Weight ${weight.valueQuantity!.value} kg`);
  return out;
}
