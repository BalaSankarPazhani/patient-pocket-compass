/**
 * Structured dosage (spec 06 B): the medicine row's draft, its checks, the human sentence used
 * everywhere (slip, patient page), the patient's plain-words instruction and the FHIR R4 Dosage
 * saved as MedicationRequest.dosageInstruction[0]. Pure functions, tested beside this file.
 */
import type { MedicineDefault, MedicineRoute } from "./medicines";

const SNOMED = "http://snomed.info/sct";
const UCUM = "http://unitsofmeasure.org";

// ---------------------------------------------------------------------------------------------
// Vocabularies

export const DOSE_UNITS = [
  "tablet",
  "capsule",
  "mL",
  "drop",
  "puff",
  "spray",
  "unit",
  "application",
  "sachet",
  "respule",
] as const;
/** "dose" is the generic unit of a free-text medicine. */
export type DoseUnit = (typeof DOSE_UNITS)[number] | "dose";

const PLURAL: Record<DoseUnit, string> = {
  tablet: "tablets",
  capsule: "capsules",
  mL: "mL",
  drop: "drops",
  puff: "puffs",
  spray: "sprays",
  unit: "units",
  application: "applications",
  sachet: "sachets",
  respule: "respules",
  dose: "doses",
};

/** UCUM codes where one exists; the other units are saved as text only. */
const UCUM_CODES: Partial<Record<DoseUnit, string>> = { mL: "mL", drop: "[drp]", unit: "[iU]" };

export type HowOften = "pattern" | "hours" | "sos" | "bedtime" | "weekly" | "once";

export const HOW_OFTEN: { key: HowOften; label: string }[] = [
  { key: "pattern", label: "Pattern" },
  { key: "hours", label: "Every N hours" },
  { key: "sos", label: "SOS" },
  { key: "bedtime", label: "Bedtime" },
  { key: "weekly", label: "Once a week" },
  { key: "once", label: "Once" },
];

export const EVERY_HOURS = [4, 6, 8, 12] as const;

export type Food = "before" | "after" | "empty";

export const FOODS: { key: Food | null; label: string }[] = [
  { key: "before", label: "Before food" },
  { key: "after", label: "After food" },
  { key: "empty", label: "Empty stomach" },
  { key: null, label: "—" },
];

const FOOD_TEXT: Record<Food, string> = {
  before: "before food",
  after: "after food",
  empty: "on an empty stomach",
};

export type SiteKind = "eye" | "ear" | "nose";
export type Site =
  "left-eye" | "right-eye" | "both-eyes" | "left-ear" | "right-ear" | "both-ears" | "nose";

interface SnomedConcept {
  code: string;
  /** SNOMED CT's preferred term (checked on tx.fhir.org, 2026-11-20). */
  display: string;
}

export const SITES: Record<Site, SnomedConcept & { label: string }> = {
  "left-eye": { label: "Left eye", code: "1290031003", display: "Structure of left eye proper" },
  "right-eye": { label: "Right eye", code: "1290032005", display: "Structure of right eye proper" },
  "both-eyes": { label: "Both eyes", code: "40638003", display: "Structure of both eyes" },
  "left-ear": { label: "Left ear", code: "89644007", display: "Left ear structure" },
  "right-ear": { label: "Right ear", code: "25577004", display: "Right ear structure" },
  "both-ears": { label: "Both ears", code: "34338003", display: "Both ears" },
  nose: { label: "Nose", code: "45206002", display: "Nasal structure" },
};

export const SITES_FOR: Record<SiteKind, Site[]> = {
  eye: ["left-eye", "right-eye", "both-eyes"],
  ear: ["left-ear", "right-ear", "both-ears"],
  nose: ["nose"],
};

/** SNOMED CT route of administration (checked on tx.fhir.org, 2026-11-20). */
export const ROUTES: Record<MedicineRoute, SnomedConcept> = {
  oral: { code: "26643006", display: "Oral route" },
  topical: { code: "6064005", display: "Topical route" },
  inhalation: { code: "447694001", display: "Respiratory tract route" },
  ophthalmic: { code: "54485002", display: "Ophthalmic route" },
  nasal: { code: "46713006", display: "Nasal route" },
  otic: { code: "10547007", display: "Otic route" },
  subcutaneous: { code: "34206005", display: "Subcutaneous route" },
  sublingual: { code: "37839007", display: "Sublingual route" },
  vaginal: { code: "16857009", display: "Vaginal route" },
  intramuscular: { code: "78421000", display: "Intramuscular route" },
};

/** Eye, ear and nose medicines need a site; others have none. */
export function siteKindOf(route: MedicineRoute | null): SiteKind | null {
  return route === "ophthalmic"
    ? "eye"
    : route === "otic"
      ? "ear"
      : route === "nasal"
        ? "nose"
        : null;
}

/** Food instructions only make sense taken by mouth (or when the route isn't known). */
export const showsFood = (route: MedicineRoute | null) => route === null || route === "oral";

// ---------------------------------------------------------------------------------------------
// The draft (what the inputs hold)

export interface DosageDraft {
  amount: string;
  unit: DoseUnit;
  how: HowOften;
  /** Morning, afternoon, night; "" counts as 0. */
  pattern: [string, string, string];
  everyHours: number;
  food: Food | null;
  site: Site | null;
  duration: "days" | "continue";
  days: string;
}

/** Inputs start empty (spec 06 C): no example values. */
export const emptyDosage = (): DosageDraft => ({
  amount: "",
  unit: "dose",
  how: "pattern",
  pattern: ["", "", ""],
  everyHours: 6,
  food: null,
  site: null,
  duration: "days",
  days: "",
});

const isUnit = (u: string): u is DoseUnit => (DOSE_UNITS as readonly string[]).includes(u);

/** The row filled from a catalogue medicine's default. Sites are chosen by the doctor (nose is the only nasal one). */
export function dosageFromDefault(d: MedicineDefault, route: MedicineRoute | null): DosageDraft {
  const how: HowOften = d.asNeeded
    ? "sos"
    : d.everyHours
      ? "hours"
      : d.schedule === "bedtime"
        ? "bedtime"
        : d.schedule === "weekly"
          ? "weekly"
          : d.schedule === "once"
            ? "once"
            : "pattern";
  const slots = d.pattern?.split("-") ?? [];
  const kind = siteKindOf(route);
  return {
    amount: String(d.amount),
    unit: isUnit(d.unit) ? d.unit : "dose",
    how,
    pattern:
      how === "pattern" && slots.length === 3 ? [slots[0]!, slots[1]!, slots[2]!] : ["", "", ""],
    everyHours: d.everyHours ?? 6,
    food: showsFood(route) ? (d.food ?? null) : null,
    site: kind === "nose" ? "nose" : null,
    duration: d.continue ? "continue" : "days",
    days: !d.continue && d.days ? String(d.days) : "",
  };
}

// ---------------------------------------------------------------------------------------------
// Checking

export interface Dosage {
  amount: number;
  unit: DoseUnit;
  how: HowOften;
  /** For "pattern": morning, afternoon, night (at least one non-zero). */
  pattern: [number, number, number] | null;
  /** For "hours". */
  everyHours: number | null;
  food: Food | null;
  site: Site | null;
  route: MedicineRoute | null;
  /** Days, when given; null for none or Continue. */
  days: number | null;
  continue: boolean;
}

export type DosageErrors = Partial<Record<"amount" | "pattern" | "site" | "days", string>>;

const AMOUNT_MAX = 100;
const SLOT_MAX = 10;

/** A whole or half number: "1", "0.5", "1.5", "½", "1½". Null when empty, NaN when invalid. */
export function parseHalf(text: string): number | null {
  const t = text.trim();
  if (!t) return null;
  const m = /^(\d*)\s*½$/.exec(t);
  const n = m ? Number(m[1] || 0) + 0.5 : /^\d+(\.\d+)?$|^\.\d+$/.test(t) ? Number(t) : NaN;
  return Number.isInteger(n * 2) ? n : NaN;
}

/** True when nothing in the row has been filled in. */
export function isDosageEmpty(d: DosageDraft): boolean {
  return !d.amount.trim() && d.pattern.every((s) => !s.trim()) && !d.days.trim();
}

/** Checks a row's dosage. `route` decides whether food and a site apply. */
export function checkDosage(
  d: DosageDraft,
  route: MedicineRoute | null,
): { value: Dosage | null; errors: DosageErrors } {
  const errors: DosageErrors = {};
  const amount = parseHalf(d.amount);
  if (amount === null) errors.amount = "Enter the amount, e.g. 1 or 0.5.";
  else if (Number.isNaN(amount) || amount <= 0 || amount > AMOUNT_MAX) {
    errors.amount = "Use a whole or half amount, e.g. 1 or 0.5.";
  }

  let pattern: [number, number, number] | null = null;
  if (d.how === "pattern") {
    const slots = d.pattern.map((s) => parseHalf(s) ?? 0) as [number, number, number];
    if (slots.some((s) => Number.isNaN(s) || s < 0 || s > SLOT_MAX)) {
      errors.pattern = "Use whole or half amounts, e.g. 1-0-1 or 0.5-0-0.5.";
    } else if (slots.every((s) => s === 0)) {
      errors.pattern = "Enter at least one dose, e.g. 1-0-1.";
    } else {
      pattern = slots;
    }
  }

  const kind = siteKindOf(route);
  const site = kind && d.site && SITES_FOR[kind].includes(d.site) ? d.site : null;
  if (kind && !site) errors.site = kind === "ear" ? "Choose the ear." : "Choose the eye.";

  let days: number | null = null;
  if (d.duration === "days" && d.days.trim()) {
    const t = d.days.trim();
    days = /^\d+$/.test(t) ? Number(t) : NaN;
    if (!Number.isInteger(days) || days < 1 || days > 365) {
      errors.days = "Days must be a whole number from 1 to 365.";
    }
  }

  if (Object.keys(errors).length) return { value: null, errors };
  return {
    value: {
      amount: amount!,
      unit: d.unit,
      how: d.how,
      pattern,
      everyHours: d.how === "hours" ? d.everyHours : null,
      food: showsFood(route) ? d.food : null,
      site,
      route,
      days,
      continue: d.duration === "continue",
    },
    errors,
  };
}

// ---------------------------------------------------------------------------------------------
// Words

/** 0.5 → "½", 1.5 → "1½", 2 → "2". */
export function formatAmount(n: number): string {
  const whole = Math.floor(n);
  const half = n - whole >= 0.5;
  return half ? `${whole || ""}½` : String(whole);
}

/** "1 tablet", "½ tablet", "2 puffs", "5 mL". */
export function doseText(amount: number, unit: DoseUnit): string {
  return `${formatAmount(amount)} ${amount > 1 ? PLURAL[unit] : unit}`;
}

/** "1-0-1", "½-0-½". */
export const patternText = (p: [number, number, number]) => p.map(formatAmount).join("-");

const daysText = (n: number) => `${n} day${n === 1 ? "" : "s"}`;

function howText(d: Dosage): string {
  switch (d.how) {
    case "pattern":
      return patternText(d.pattern!);
    case "hours":
      return `every ${d.everyHours} hours`;
    case "sos":
      return "when needed (SOS)";
    case "bedtime":
      return "at bedtime";
    case "weekly":
      return "once a week";
    case "once":
      return "once";
  }
}

/**
 * The sentence used everywhere: "1 tablet · 1-0-1 · after food · 5 days",
 * "1 drop · left eye · every 6 hours · 5 days", "2 puffs · when needed (SOS)".
 */
export function dosageText(d: Dosage): string {
  return [
    doseText(d.amount, d.unit),
    d.site ? SITES[d.site].label.toLowerCase() : null,
    howText(d),
    d.food ? FOOD_TEXT[d.food] : null,
    d.continue ? "continue" : d.days !== null ? daysText(d.days) : null,
  ]
    .filter(Boolean)
    .join(" · ");
}

function verb(d: Dosage): string {
  switch (d.route) {
    case "topical":
      return "Apply";
    case "ophthalmic":
    case "otic":
    case "nasal":
      return "Put";
    case "inhalation":
      return d.unit === "respule" ? "Nebulise" : "Inhale";
    case "subcutaneous":
    case "intramuscular":
      return "Inject";
    case "vaginal":
      return "Insert";
    default:
      return "Take";
  }
}

const SLOT_WORDS = ["in the morning", "in the afternoon", "at night"] as const;

function listText(items: string[]): string {
  return items.length <= 1
    ? (items[0] ?? "")
    : `${items.slice(0, -1).join(", ")} and ${items[items.length - 1]}`;
}

/**
 * The same in plainest words, for the patient: "Take 1 tablet in the morning and 1 at night,
 * after food, for 5 days".
 */
export function patientInstruction(d: Dosage): string {
  const site = d.site
    ? d.site === "nose"
      ? " in the nose"
      : d.site.startsWith("both")
        ? ` in ${SITES[d.site].label.toLowerCase()}`
        : ` in the ${SITES[d.site].label.toLowerCase()}`
    : "";
  let when: string;
  if (d.how === "pattern") {
    const parts = d.pattern!.flatMap((slot, i) =>
      slot > 0 ? [{ amount: d.amount * slot, words: SLOT_WORDS[i]! }] : [],
    );
    when = listText(
      parts.map((p, i) =>
        i === 0
          ? `${doseText(p.amount, d.unit)}${site} ${p.words}`
          : `${formatAmount(p.amount)} ${p.words}`,
      ),
    );
  } else {
    const dose = `${doseText(d.amount, d.unit)}${site}`;
    when = `${dose} ${
      d.how === "hours"
        ? `every ${d.everyHours} hours`
        : d.how === "sos"
          ? "when needed"
          : d.how === "bedtime"
            ? "at bedtime"
            : d.how === "weekly"
              ? "once a week"
              : "once"
    }`;
  }
  const food = d.food ? `, ${FOOD_TEXT[d.food]}` : "";
  const duration = d.continue
    ? ", until the doctor tells you to stop"
    : d.days !== null
      ? `, for ${daysText(d.days)}`
      : "";
  return `${verb(d)} ${when}${food}${duration}`;
}

// ---------------------------------------------------------------------------------------------
// FHIR

export interface FhirDosage {
  text: string;
  patientInstruction: string;
  additionalInstruction?: { text: string }[];
  timing?: { repeat: Record<string, unknown> };
  asNeededBoolean?: boolean;
  site?: { coding: { system: string; code: string; display: string }[]; text: string };
  route?: { coding: { system: string; code: string; display: string }[]; text: string };
  doseAndRate?: { doseQuantity: { value: number; unit: string; system?: string; code?: string } }[];
}

/** FHIR event-timing codes for morning, afternoon (midday meal) and night, by food. */
const WHEN: Record<Food | "none", [string, string, string]> = {
  after: ["PCM", "PCD", "PCV"],
  before: ["ACM", "ACD", "ACV"],
  empty: ["ACM", "ACD", "ACV"],
  none: ["MORN", "AFT", "EVE"],
};

/**
 * MedicationRequest.dosageInstruction[0]. Pattern → `when` codes (food folded in), `frequency` =
 * non-zero slots per day; every N hours → 1 per N h; weekly → 1 per week; once → count 1; bedtime
 * → HS daily; SOS → asNeededBoolean. Days → boundsDuration. The dose is the amount times the
 * pattern's number; a pattern with different numbers (1-0-½) keeps its dose in the text only.
 */
export function buildDosageInstruction(d: Dosage): FhirDosage {
  const repeat: Record<string, unknown> = {};
  let foodInWhen = false;
  let perDose = d.amount;
  switch (d.how) {
    case "pattern": {
      const codes = WHEN[d.food ?? "none"];
      const slots = d.pattern!.flatMap((s, i) => (s > 0 ? [{ s, code: codes[i]! }] : []));
      repeat["frequency"] = slots.length;
      repeat["period"] = 1;
      repeat["periodUnit"] = "d";
      repeat["when"] = slots.map((x) => x.code);
      foodInWhen = d.food === "before" || d.food === "after";
      const sizes = new Set(slots.map((x) => x.s));
      perDose = sizes.size === 1 ? d.amount * slots[0]!.s : NaN;
      break;
    }
    case "hours":
      Object.assign(repeat, { frequency: 1, period: d.everyHours, periodUnit: "h" });
      break;
    case "bedtime":
      Object.assign(repeat, { frequency: 1, period: 1, periodUnit: "d", when: ["HS"] });
      break;
    case "weekly":
      Object.assign(repeat, { frequency: 1, period: 1, periodUnit: "wk" });
      break;
    case "once":
      repeat["count"] = 1;
      break;
    case "sos":
      break;
  }
  if (d.days !== null && !d.continue) {
    repeat["boundsDuration"] = { value: d.days, unit: "d", system: UCUM, code: "d" };
  }
  const ucum = UCUM_CODES[d.unit];
  const concept = (c: SnomedConcept, text: string) => ({
    coding: [{ system: SNOMED, code: c.code, display: c.display }],
    text,
  });
  return {
    text: dosageText(d),
    patientInstruction: patientInstruction(d),
    ...(d.food && !foodInWhen
      ? {
          additionalInstruction: [
            { text: FOOD_TEXT[d.food].replace(/^./, (c) => c.toUpperCase()) },
          ],
        }
      : {}),
    ...(Object.keys(repeat).length ? { timing: { repeat } } : {}),
    ...(d.how === "sos" ? { asNeededBoolean: true } : {}),
    ...(d.site ? { site: concept(SITES[d.site], SITES[d.site].label) } : {}),
    ...(d.route ? { route: concept(ROUTES[d.route], ROUTES[d.route].display) } : {}),
    ...(Number.isNaN(perDose)
      ? {}
      : {
          doseAndRate: [
            {
              doseQuantity: {
                value: perDose,
                unit: perDose > 1 ? PLURAL[d.unit] : d.unit,
                ...(ucum ? { system: UCUM, code: ucum } : {}),
              },
            },
          ],
        }),
  };
}

// ---------------------------------------------------------------------------------------------
// Plain words on the slip (spec 12 A4)

const PATTERN_TOKEN = /^(\d+(?:\.\d+)?|\d*½)-(\d+(?:\.\d+)?|\d*½)-(\d+(?:\.\d+)?|\d*½)$/;
const SLOT_PLAIN = ["morning", "afternoon", "night"] as const;
const amountOf = (t: string) => (t.endsWith("½") ? Number(t.slice(0, -1) || 0) + 0.5 : Number(t));

/**
 * A pattern from the dosage sentence in plain words, with the food that goes with it:
 * "1-0-1" + "after food" → "morning and night · after food"; "1-1-1" → "morning, afternoon and
 * night". Null for a part that isn't a pattern (it is in words already: "every 6 hours", "SOS"…).
 */
export function plainDoseWords(pattern: string, food: string | null = null): string | null {
  const m = PATTERN_TOKEN.exec(pattern.trim());
  if (!m) return null;
  const slots = [m[1]!, m[2]!, m[3]!].map(amountOf);
  const words = SLOT_PLAIN.filter((_, i) => slots[i]! > 0);
  if (!words.length) return null;
  return [listText([...words]), food].filter(Boolean).join(" · ");
}

const FOOD_PARTS = new Set(Object.values(FOOD_TEXT));

/**
 * The slip's medicine line: the dosage sentence with the pattern explained beside it, the food
 * moved into that explanation — "1 tablet · 1-0-1 (morning and night · after food) · 30 days".
 * Sentences without a pattern are unchanged.
 */
export function withPlainPattern(sentence: string): string {
  const parts = sentence.split(" · ");
  const i = parts.findIndex((p) => PATTERN_TOKEN.test(p.trim()));
  if (i < 0) return sentence;
  const food = parts.find((p) => FOOD_PARTS.has(p.trim())) ?? null;
  const plain = plainDoseWords(parts[i]!, food);
  if (!plain) return sentence;
  return parts
    .flatMap((p, j) => (j === i ? [`${p} (${plain})`] : food && p === food ? [] : [p]))
    .join(" · ");
}
