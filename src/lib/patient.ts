import { z } from "zod";

export const GENDERS = ["male", "female", "other", "unknown"] as const;
export type Gender = (typeof GENDERS)[number];

export interface FhirHumanName {
  use?: string;
  text?: string;
  family?: string;
  given?: string[];
  prefix?: string[];
  suffix?: string[];
  [key: string]: unknown;
}

export interface FhirPatient {
  resourceType: "Patient";
  id?: string;
  name?: FhirHumanName[];
  gender?: string;
  birthDate?: string;
  photo?: { url?: string; contentType?: string }[];
  [key: string]: unknown;
}

export interface PatientFormValues {
  /** Tamil/Kerala-style initial(s) before the given name, e.g. "G." or "S.R."; may be empty. */
  initials: string;
  given: string;
  /** May be empty: many patients have no family name. */
  family: string;
  gender: Gender;
  birthDate: string;
}

export const EARLIEST_BIRTH_DATE = "1900-01-01";
const NAME_PATTERN = /^[\p{L}\p{M}][\p{L}\p{M}' .-]*$/u;
/** 1–6 letters and dots with at least one letter, e.g. "G.", "S.R." or "KR". */
const INITIALS_PATTERN = /^(?=.*\p{L})[\p{L}\p{M}.]{1,6}$/u;

export function todayIso(now: Date = new Date()): string {
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, "0");
  const d = String(now.getDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
}

export function isValidIsoDate(value: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const [y, m, d] = value.split("-").map(Number) as [number, number, number];
  const date = new Date(Date.UTC(y, m - 1, d));
  return date.getUTCFullYear() === y && date.getUTCMonth() === m - 1 && date.getUTCDate() === d;
}

const namePart = (label: string) =>
  z
    .string()
    .trim()
    .min(1, `Enter the ${label}.`)
    .max(100, `The ${label} must be 100 characters or fewer.`)
    .regex(NAME_PATTERN, `The ${label} can only contain letters, spaces, hyphens and apostrophes.`);

export function createPatientFormSchema(today: string = todayIso()) {
  return z.object({
    initials: z
      .string()
      .trim()
      .refine(
        (v) => v === "" || INITIALS_PATTERN.test(v),
        "Initials are 1–6 letters and dots, e.g. G. or S.R.",
      ),
    given: namePart("given name"),
    family: z
      .string()
      .trim()
      .refine(
        (v) => v === "" || v.length <= 100,
        "The family name must be 100 characters or fewer.",
      )
      .refine(
        (v) => v === "" || NAME_PATTERN.test(v),
        "The family name can only contain letters, spaces, hyphens and apostrophes.",
      ),
    gender: z.enum(GENDERS, { errorMap: () => ({ message: "Select a gender." }) }),
    birthDate: z
      .string()
      .trim()
      .min(1, "Enter the date of birth.")
      .refine(isValidIsoDate, "Enter a valid date in YYYY-MM-DD format.")
      .refine((v) => v <= today, "Date of birth can't be in the future.")
      .refine((v) => v >= EARLIEST_BIRTH_DATE, `Date of birth must be on or after ${EARLIEST_BIRTH_DATE}.`),
  });
}

/** The display form of a name, e.g. "G. Subramania Iyer": initials, given names, family. */
export function buildNameText(initials: string, given: string[], family: string): string {
  return [initials.trim(), ...given, family.trim()].filter(Boolean).join(" ");
}

function splitGiven(given: string): string[] {
  return given.trim().split(/\s+/).filter(Boolean);
}

/**
 * Builds an R4 Patient resource. When editing, other fields already on the
 * server's resource are kept; only name[0], gender and birthDate change. name[0] is left
 * exactly as it was when the name fields are unchanged (e.g. a Synthea patient without
 * name.text); otherwise it gets the typed given/family and name.text as the display form.
 */
export function buildPatientResource(
  values: PatientFormValues,
  existing?: FhirPatient,
): FhirPatient {
  const given = splitGiven(values.given);
  const family = values.family.trim();
  const initials = values.initials.trim();

  const resource: FhirPatient = existing ? { ...existing } : { resourceType: "Patient" };
  delete resource["meta"];
  delete resource["text"];

  const [firstName, ...otherNames] = existing?.name ?? [];
  let name0: FhirHumanName;
  if (firstName && nameUnchanged(firstName, { initials, given, family })) {
    name0 = firstName;
  } else {
    name0 = {
      ...(firstName ?? { use: "official" }),
      text: buildNameText(initials, given, family),
      given,
      family,
    };
    if (!family) delete name0.family;
  }

  return {
    ...resource,
    resourceType: "Patient",
    name: [name0, ...otherNames],
    gender: values.gender,
    birthDate: values.birthDate.trim(),
  };
}

function nameUnchanged(
  name: FhirHumanName,
  typed: { initials: string; given: string[]; family: string },
): boolean {
  const before = nameToFormParts(name);
  return (
    before.initials === typed.initials &&
    before.family === typed.family &&
    splitGiven(before.given).join(" ") === typed.given.join(" ")
  );
}

/**
 * The form's name fields for a stored name. Initials are whatever name.text has before the
 * given and family names, when that looks like initials ("M." in "M. Maragatham").
 */
function nameToFormParts(name: FhirHumanName | undefined): {
  initials: string;
  given: string;
  family: string;
} {
  const given = (name?.given ?? []).join(" ");
  const family = name?.family ?? "";
  const text = name?.text?.trim().replace(/\s+/g, " ") ?? "";
  const rest = [...splitGiven(given), family.trim()].filter(Boolean).join(" ");
  let initials = "";
  if (text && rest && text.endsWith(` ${rest}`)) {
    const lead = text.slice(0, -rest.length - 1).trim();
    if (INITIALS_PATTERN.test(lead)) initials = lead;
  }
  return { initials, given, family };
}

const SUBSETTED_SYSTEM = "http://terminology.hl7.org/CodeSystem/v3-ObservationValue";

/**
 * True when the server sent only some of the patient's fields (e.g. a search with _elements),
 * marked by the SUBSETTED meta tag. Saving such a copy would erase the fields left out.
 */
export function isSubsetted(patient: FhirPatient): boolean {
  const meta = patient["meta"] as { tag?: { system?: string; code?: string }[] } | undefined;
  return Boolean(
    meta?.tag?.some((t) => t.code === "SUBSETTED" && (!t.system || t.system === SUBSETTED_SYSTEM)),
  );
}

/** meta.versionId of a Patient read from the server, used as the If-Match version on save. */
export function patientVersionId(patient: FhirPatient): string | undefined {
  const meta = patient["meta"] as { versionId?: unknown } | undefined;
  return typeof meta?.versionId === "string" && meta.versionId ? meta.versionId : undefined;
}

export function patientToFormValues(patient: FhirPatient): {
  initials: string;
  given: string;
  family: string;
  gender: Gender | "";
  birthDate: string;
} {
  const gender = GENDERS.find((g) => g === patient.gender) ?? "";
  return {
    ...nameToFormParts(patient.name?.[0]),
    gender,
    birthDate: patient.birthDate ?? "",
  };
}

/** name.text when present (e.g. "M. Maragatham"), else given names + family. */
export function patientDisplayName(patient: FhirPatient): string {
  const name = patient.name?.[0];
  if (!name) return "Unnamed patient";
  const text = name.text?.trim();
  if (text) return text;
  const full = [...(name.given ?? []), name.family ?? ""].join(" ").trim();
  return full || "Unnamed patient";
}

/** An initial: one or more single letters each followed by a dot, e.g. "M." or "K.R.". */
const INITIAL_TOKEN = /^(?:\p{L}\.)+$/u;

/**
 * The key the Patients list sorts by: the display name without initials, lower-cased, so
 * "M. Maragatham" sorts under M for Maragatham and "V. Joseph" under J.
 */
export function patientSortKey(patient: FhirPatient): string {
  const words = patientDisplayName(patient).split(/\s+/).filter(Boolean);
  const named = words.filter((w) => !INITIAL_TOKEN.test(w));
  return (named.length ? named : words).join(" ").toLocaleLowerCase("en");
}

/** Patients by name (case-insensitive, initials ignored); ties keep their original order. */
export function sortPatientsByName<T extends FhirPatient>(patients: T[]): T[] {
  const collator = new Intl.Collator("en", { sensitivity: "base", numeric: true });
  return patients
    .map((p, i) => ({ p, i, key: patientSortKey(p) }))
    .sort((a, b) => collator.compare(a.key, b.key) || a.i - b.i)
    .map((x) => x.p);
}

/** Where the clinic's own patient photos are published (public/photos/ in this app). */
export const CLINIC_PHOTO_ORIGIN = "https://phoenix-clinic.lovable.app";

/**
 * The URL to load a patient's photo from, or null when there is none. Photos stored as the
 * clinic's absolute URL load from this app's own /photos/ path, so they work in local dev and
 * preview deploys too. Any other http(s) URL is used as-is.
 */
export function patientPhotoSrc(patient: FhirPatient): string | null {
  const url = patient.photo?.find((p) => p.url)?.url;
  if (!url) return null;
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return null;
  }
  if (parsed.protocol !== "https:" && parsed.protocol !== "http:") return null;
  if (parsed.origin === CLINIC_PHOTO_ORIGIN && parsed.pathname.startsWith("/photos/")) {
    return parsed.pathname;
  }
  return parsed.href;
}

/**
 * Avatar letters: first given name's first letter + family's first letter, or the first two
 * letters of the given name when there is no family name ("MA" for M. Maragatham).
 */
export function patientInitials(patient: FhirPatient): string {
  const name = patient.name?.[0];
  const first = name?.given?.[0]?.trim() ?? "";
  const family = name?.family?.trim() ?? "";
  const letters = family ? (first[0] ?? "") + family[0] : first.slice(0, 2);
  return letters.toUpperCase() || "?";
}

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

export function formatBirthDate(birthDate: string | undefined): string {
  if (!birthDate) return "—";
  if (!isValidIsoDate(birthDate)) return birthDate;
  const [y, m, d] = birthDate.split("-").map(Number) as [number, number, number];
  return `${d} ${MONTHS[m - 1]} ${y}`;
}

export function ageInYears(birthDate: string | undefined, today: string = todayIso()): number | null {
  if (!birthDate || !isValidIsoDate(birthDate)) return null;
  const [by, bm, bd] = birthDate.split("-").map(Number) as [number, number, number];
  const [ty, tm, td] = today.split("-").map(Number) as [number, number, number];
  let age = ty - by;
  if (tm < bm || (tm === bm && td < bd)) age -= 1;
  return age >= 0 ? age : null;
}
