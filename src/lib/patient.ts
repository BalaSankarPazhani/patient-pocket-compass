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
  given: string;
  family: string;
  gender: Gender;
  birthDate: string;
}

export const EARLIEST_BIRTH_DATE = "1900-01-01";
const NAME_PATTERN = /^[\p{L}\p{M}][\p{L}\p{M}' .-]*$/u;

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
    given: namePart("given name"),
    family: namePart("family name"),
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

/**
 * Builds an R4 Patient resource. When editing, other fields already on the
 * server's resource are kept; only name[0], gender and birthDate change.
 */
export function buildPatientResource(values: PatientFormValues, existing?: FhirPatient): FhirPatient {
  const given = values.given.trim().split(/\s+/).filter(Boolean);
  const family = values.family.trim();

  const resource: FhirPatient = existing ? { ...existing } : { resourceType: "Patient" };
  delete resource["meta"];
  delete resource["text"];

  const [firstName, ...otherNames] = existing?.name ?? [];
  const name0: FhirHumanName = { ...(firstName ?? { use: "official" }), given, family };
  delete name0.text;

  return {
    ...resource,
    resourceType: "Patient",
    name: [name0, ...otherNames],
    gender: values.gender,
    birthDate: values.birthDate.trim(),
  };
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
  given: string;
  family: string;
  gender: Gender | "";
  birthDate: string;
} {
  const name = patient.name?.[0];
  const gender = GENDERS.find((g) => g === patient.gender) ?? "";
  return {
    given: (name?.given ?? []).join(" "),
    family: name?.family ?? "",
    gender,
    birthDate: patient.birthDate ?? "",
  };
}

export function patientDisplayName(patient: FhirPatient): string {
  const name = patient.name?.[0];
  if (!name) return "Unnamed patient";
  const full = [...(name.given ?? []), name.family ?? ""].join(" ").trim();
  return full || name.text?.trim() || "Unnamed patient";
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

export function patientInitials(patient: FhirPatient): string {
  const name = patient.name?.[0];
  const first = name?.given?.[0]?.[0] ?? "";
  const last = name?.family?.[0] ?? "";
  return (first + last).toUpperCase() || "?";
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
