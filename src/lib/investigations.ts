/**
 * Investigations ordered at Finish visit (spec 06 D): a short list of common OPD tests, local
 * search, and the FHIR ServiceRequest each becomes. Codes were checked on tx.fhir.org
 * (2026-11-20): LOINC for laboratory tests, SNOMED CT for imaging and procedures; an item with no
 * single confirmed code is saved as text only. Pure functions, tested beside this file.
 */
const LOINC = "http://loinc.org";
const SNOMED = "http://snomed.info/sct";

export type InvestigationCategory = "laboratory" | "imaging" | "procedure";

export interface InvestigationOption {
  key: string;
  /** What the doctor sees and what is saved as ServiceRequest.code.text. */
  label: string;
  category: InvestigationCategory;
  code?: { system: string; code: string; display: string };
  /** Other words a doctor might type. */
  aliases?: string[];
}

const lab = (code: string, display: string) => ({ system: LOINC, code, display });
const sct = (code: string, display: string) => ({ system: SNOMED, code, display });

export const INVESTIGATIONS: InvestigationOption[] = [
  {
    key: "cbc",
    label: "CBC",
    category: "laboratory",
    code: lab("58410-2", "CBC panel - Blood by Automated count"),
    aliases: ["complete blood count", "haemogram", "hemogram"],
  },
  {
    key: "platelets",
    label: "Platelet count",
    category: "laboratory",
    code: lab("777-3", "Platelets [#/volume] in Blood by Automated count"),
  },
  {
    key: "rbs",
    label: "Random blood sugar (RBS)",
    category: "laboratory",
    code: lab("2345-7", "Glucose [Mass/volume] in Serum or Plasma"),
    aliases: ["RBS", "glucose", "sugar"],
  },
  {
    key: "fbs",
    label: "Fasting blood sugar (FBS)",
    category: "laboratory",
    code: lab("1558-6", "Fasting glucose [Mass/volume] in Serum or Plasma"),
    aliases: ["FBS", "fasting glucose", "sugar"],
  },
  {
    key: "ppbs",
    label: "Post-meal blood sugar (PPBS)",
    category: "laboratory",
    code: lab("1521-4", "Glucose [Mass/volume] in Serum or Plasma --2 hours post meal"),
    aliases: ["PPBS", "PP sugar", "postprandial", "sugar"],
  },
  {
    key: "hba1c",
    label: "HbA1c",
    category: "laboratory",
    code: lab("4548-4", "Hemoglobin A1c/Hemoglobin.total in Blood"),
    aliases: ["A1c", "glycated haemoglobin"],
  },
  {
    key: "lipid",
    label: "Lipid profile",
    category: "laboratory",
    code: lab("24331-1", "Lipid 1996 panel - Serum or Plasma"),
    aliases: ["cholesterol", "lipids"],
  },
  {
    key: "creatinine",
    label: "Serum creatinine",
    category: "laboratory",
    code: lab("2160-0", "Creatinine [Mass/volume] in Serum or Plasma"),
    aliases: ["creatinine", "renal function", "kidney function", "RFT"],
  },
  {
    key: "egfr",
    label: "eGFR",
    category: "laboratory",
    code: lab(
      "98979-8",
      "Glomerular filtration rate [Volume Rate/Area] in Serum, Plasma or Blood by Creatinine-based formula (CKD-EPI 2021)/1.73 sq M",
    ),
    aliases: ["GFR", "renal function", "kidney function", "RFT"],
  },
  {
    key: "urea",
    label: "Blood urea",
    category: "laboratory",
    code: lab("3091-6", "Urea [Mass/volume] in Serum or Plasma"),
    aliases: ["urea", "renal function", "RFT"],
  },
  {
    key: "lft",
    label: "Liver function test (LFT)",
    category: "laboratory",
    code: lab("24325-3", "Hepatic function 2000 panel - Serum or Plasma"),
    aliases: ["LFT", "liver"],
  },
  {
    key: "tsh",
    label: "TSH",
    category: "laboratory",
    code: lab("3016-3", "Thyrotropin [Units/volume] in Serum or Plasma"),
    aliases: ["thyroid"],
  },
  {
    key: "urine",
    label: "Urine routine",
    category: "laboratory",
    code: lab("24356-8", "Urinalysis complete panel - Urine"),
    aliases: ["urinalysis", "urine R/E", "urine RE"],
  },
  {
    key: "ns1",
    label: "Dengue NS1 antigen",
    category: "laboratory",
    code: lab(
      "75377-2",
      "Dengue virus NS1 Ag [Presence] in Serum, Plasma or Blood by Rapid immunoassay",
    ),
    aliases: ["NS1"],
  },
  {
    key: "dengue-igm",
    label: "Dengue IgM",
    category: "laboratory",
    code: lab("25338-5", "Dengue virus IgM Ab [Presence] in Serum"),
  },
  {
    // Antigen test or smear: no single code covers both.
    key: "malaria",
    label: "Malaria antigen / smear",
    category: "laboratory",
    aliases: ["MP", "malarial parasite", "smear"],
  },
  {
    key: "ecg",
    label: "ECG",
    category: "procedure",
    code: sct("29303009", "Electrocardiographic procedure"),
    aliases: ["EKG"],
  },
  {
    key: "chest-xray",
    label: "Chest X-ray",
    category: "imaging",
    code: sct("399208008", "Plain X-ray of chest"),
    aliases: ["CXR", "X-ray chest"],
  },
  {
    key: "foot-exam",
    label: "Diabetic foot examination",
    category: "procedure",
    code: sct("401191002", "Diabetic foot examination"),
    aliases: ["foot check", "monofilament"],
  },
  {
    key: "fundus",
    label: "Fundus examination",
    category: "procedure",
    code: sct("53524009", "Ophthalmoscopy"),
    aliases: ["fundoscopy", "eye check", "retina"],
  },
];

export function findInvestigation(key: string): InvestigationOption | null {
  return INVESTIGATIONS.find((o) => o.key === key) ?? null;
}

const normalise = (s: string) =>
  s
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .trim();

/**
 * Tests matching what the doctor typed: every typed word starts a word of the label or of an
 * alias. Label-start matches first, then list order. Empty query: nothing.
 */
export function searchInvestigations(query: string, limit = 8): InvestigationOption[] {
  const typed = normalise(query).split(" ").filter(Boolean);
  if (typed.length === 0) return [];
  const score = (o: InvestigationOption): number => {
    let best = -1;
    [o.label, ...(o.aliases ?? [])].map(normalise).forEach((name, i) => {
      const words = name.split(" ");
      if (!typed.every((t) => words.some((w) => w.startsWith(t)))) return;
      best = Math.max(best, (name.startsWith(typed[0]!) ? 2 : 1) + (i === 0 ? 1 : 0));
    });
    return best;
  };
  return INVESTIGATIONS.map((o, i) => ({ o, i, s: score(o) }))
    .filter((x) => x.s >= 0)
    .sort((a, b) => b.s - a.s || a.i - b.i)
    .slice(0, limit)
    .map((x) => x.o);
}

// ---------------------------------------------------------------------------------------------
// In the Finish visit form

export interface InvestigationEntry {
  /** The list item's key, or `free:<text>` for free text. */
  key: string;
  label: string;
  /** References (Condition/…, Observation/…) of the reminder that suggested it. */
  reasons: string[];
}

export const INVESTIGATION_MAX = 200;

/** A free-text investigation's key. */
export const freeKey = (text: string) => `free:${normalise(text)}`;

const CATEGORY: Record<InvestigationCategory, { code: string; display: string }> = {
  laboratory: { code: "108252007", display: "Laboratory procedure" },
  imaging: { code: "363679005", display: "Imaging" },
  procedure: { code: "71388002", display: "Procedure" },
};

type Reference = { reference?: string; display?: string };

/**
 * The ServiceRequest for one investigation: active order by Dr. Anu on this visit, with the
 * category and code when it is on the list (free text: code.text only, no category), and the
 * records that triggered it as reasonReference.
 */
export function buildServiceRequest(input: {
  entry: InvestigationEntry;
  patient: Reference;
  encounterId: string;
  doctor: Reference;
  /** Clinic-time ISO dateTime. */
  at: string;
}): { resourceType: "ServiceRequest"; [key: string]: unknown } {
  const { entry, patient, encounterId, doctor, at } = input;
  const option = findInvestigation(entry.key);
  return {
    resourceType: "ServiceRequest",
    status: "active",
    intent: "order",
    ...(option
      ? {
          category: [
            { coding: [{ system: SNOMED, ...CATEGORY[option.category] }], text: option.category },
          ],
        }
      : {}),
    code: option?.code
      ? { coding: [{ ...option.code }], text: entry.label }
      : { text: entry.label },
    subject: patient,
    encounter: { reference: `Encounter/${encounterId}` },
    authoredOn: at,
    requester: doctor,
    ...(entry.reasons.length
      ? { reasonReference: entry.reasons.map((reference) => ({ reference })) }
      : {}),
  };
}
