import { z } from "zod";

import { clinicDate, clinicNow } from "./clinic-time";
import { ABHA_SYSTEM, parseAbha, patientAbha } from "./abha";
import { binaryImageUrl } from "./fhir-client";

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

export interface FhirContactPoint {
  system?: string;
  value?: string;
  use?: string;
  [key: string]: unknown;
}

interface FhirExtension {
  url?: string;
  valueBoolean?: boolean;
  [key: string]: unknown;
}

export interface FhirPatient {
  resourceType: "Patient";
  id?: string;
  name?: FhirHumanName[];
  gender?: string;
  birthDate?: string;
  /** Extensions on the birthDate primitive, e.g. the "estimated" flag. */
  _birthDate?: { extension?: FhirExtension[]; [key: string]: unknown };
  telecom?: FhirContactPoint[];
  identifier?: { system?: string; value?: string }[];
  photo?: { url?: string; contentType?: string; title?: string; creation?: string }[];
  /** The clinic that keeps this record (Swasthya's own patients, spec 10 C3). */
  managingOrganization?: { reference?: string; display?: string };
  address?: unknown[];
  /** The same person's records at other facilities (spec 10 E: `seealso`, never merged). */
  link?: { other?: { reference?: string; display?: string }; type?: string }[];
  [key: string]: unknown;
}

/** "exact": a full date of birth; "age": only the age in years is known (stored as YYYY). */
export type BirthMode = "exact" | "age";

export interface PatientFormValues {
  /** Tamil/Kerala-style initial(s) before the given name, e.g. "G." or "S.R."; may be empty. */
  initials: string;
  given: string;
  /** May be empty: many patients have no family name. */
  family: string;
  gender: Gender;
  /** YYYY-MM-DD in "exact" mode (or a stored partial date left unchanged); unused for "age". */
  birthDate: string;
  /** Default "exact". */
  birthMode?: BirthMode;
  /** Whole years, 0–120, in "age" mode. */
  age?: string;
  /** Indian mobile: 10 digits starting 6–9, or "" for none. Undefined leaves telecom as is. */
  mobile?: string;
  /** Lower-cased email, or "" for none. Undefined leaves telecom as is. */
  email?: string;
  /** The home address as one line (Patient.address[0]), or "" for none. Undefined leaves it. */
  address?: string;
  /** Demo ABHA address or number (spec 10 D1), normalised, or "" for none. Undefined leaves it. */
  abha?: string;
}

export const ADDRESS_MAX = 200;

export const EARLIEST_BIRTH_DATE = "1900-01-01";
export const MAX_AGE = 120;
/** Extension on Patient.birthDate (in `_birthDate`) marking a year worked out from the age. */
export const BIRTHDATE_ESTIMATED_URL =
  "https://phoenix-clinic.lovable.app/StructureDefinition/birthdate-estimated";
const MOBILE_PATTERN = /^[6-9]\d{9}$/;
const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const EMAIL_MAX = 254;
export const NAME_PATTERN = /^[\p{L}\p{M}][\p{L}\p{M}' .-]*$/u;
/** 1–6 letters and dots with at least one letter, e.g. "G.", "S.R." or "KR". */
const INITIALS_PATTERN = /^(?=.*\p{L})[\p{L}\p{M}.]{1,6}$/u;

/** Today's date at the clinic clock (the session's demo clock when it has one). */
export function todayIso(now: Date = clinicNow()): string {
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

/** The digits of a typed Indian mobile, without +91 / 0 / spaces, e.g. "9876543210". */
export function normaliseMobile(typed: string): string {
  const digits = typed.replace(/\D/g, "");
  if (digits.length === 12 && digits.startsWith("91")) return digits.slice(2);
  if (digits.length === 11 && digits.startsWith("0")) return digits.slice(1);
  return digits;
}

export const isValidMobile = (digits: string) => MOBILE_PATTERN.test(digits);
export const normaliseEmail = (typed: string) => typed.trim().toLowerCase();
export const isValidEmail = (email: string) =>
  email.length <= EMAIL_MAX && EMAIL_PATTERN.test(email);

/** "+919876543210" for 10 mobile digits. */
export const mobileToTelecomValue = (digits: string) => `+91${digits}`;

/**
 * The form's rules. `keepBirthDate` is the patient's stored birthDate when editing: a partial
 * date (YYYY or YYYY-MM, e.g. from another system) may be saved back unchanged in "exact" mode.
 * `keepMobile` is the stored mobile as the form shows it: saved back unchanged it isn't checked
 * again (e.g. the demo's 5-series numbers), so it never blocks saving another change; a new or
 * changed number must still start with 6–9.
 */
export function createPatientFormSchema(
  today: string = todayIso(),
  keepBirthDate?: string,
  keepMobile?: string,
) {
  const keptMobile = keepMobile ? normaliseMobile(keepMobile) : "";
  const exactDate = z
    .string()
    .trim()
    .min(1, "Enter the date of birth.")
    .refine(isValidIsoDate, "Enter a valid date in YYYY-MM-DD format.")
    .refine((v) => v <= today, "Date of birth can't be in the future.")
    .refine(
      (v) => v >= EARLIEST_BIRTH_DATE,
      `Date of birth must be on or after ${EARLIEST_BIRTH_DATE}.`,
    );
  return z
    .object({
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
      birthMode: z.enum(["exact", "age"]).default("exact"),
      birthDate: z.string().trim().default(""),
      age: z.string().trim().default(""),
      mobile: z
        .string()
        .default("")
        .transform(normaliseMobile)
        .refine(
          (v) => v === "" || isValidMobile(v) || (keptMobile !== "" && v === keptMobile),
          "Enter a 10-digit mobile number starting with 6, 7, 8 or 9.",
        ),
      email: z
        .string()
        .default("")
        .transform(normaliseEmail)
        .refine((v) => v === "" || isValidEmail(v), "Enter an email like name@example.com."),
      address: z
        .string()
        .default("")
        .transform((v) => v.trim().replace(/\s+/g, " "))
        .refine(
          (v) => v.length <= ADDRESS_MAX,
          `The address must be ${ADDRESS_MAX} characters or fewer.`,
        ),
      abha: z
        .string()
        .default("")
        .transform((v, ctx) => {
          if (!v.trim()) return "";
          const parsed = parseAbha(v);
          if (parsed.ok) return parsed.value;
          ctx.addIssue({ code: z.ZodIssueCode.custom, message: parsed.message });
          return z.NEVER;
        }),
    })
    .superRefine((v, ctx) => {
      if (v.birthMode === "age") {
        const n = /^\d{1,3}$/.test(v.age) ? Number(v.age) : NaN;
        if (!(n >= 0 && n <= MAX_AGE)) {
          ctx.addIssue({
            code: z.ZodIssueCode.custom,
            path: ["age"],
            message: `Enter the age in whole years, 0 to ${MAX_AGE}.`,
          });
        }
        return;
      }
      if (keepBirthDate && v.birthDate === keepBirthDate && parseBirthDate(v.birthDate)) return;
      const result = exactDate.safeParse(v.birthDate);
      if (!result.success) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ["birthDate"],
          message: result.error.issues[0]?.message ?? "Enter the date of birth.",
        });
      }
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
  today: string = todayIso(),
  /** The clinic's Organization: a new patient (or one without any) becomes Swasthya's (spec 10 C3). */
  clinic?: { reference: string; display?: string },
): FhirPatient {
  const given = splitGiven(values.given);
  const family = values.family.trim();
  const initials = values.initials.trim();

  const resource: FhirPatient = existing ? { ...existing } : { resourceType: "Patient" };
  delete resource["meta"];
  delete resource["text"];
  delete resource._birthDate;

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

  const result: FhirPatient = {
    ...resource,
    resourceType: "Patient",
    name: [name0, ...otherNames],
    gender: values.gender,
    ...birthDateFields(values, existing, today),
  };

  const telecom = [...(existing?.telecom ?? [])];
  if (values.mobile !== undefined) {
    setContact(telecom, isMobile, values.mobile ? mobileToTelecomValue(values.mobile) : "", {
      system: "phone",
      use: "mobile",
    });
  }
  if (values.email !== undefined) {
    setContact(telecom, (t) => t.system === "email", values.email, { system: "email" });
  }
  if (telecom.length) result.telecom = telecom;
  else delete result.telecom;
  if (values.address !== undefined) setAddress(result, existing, values.address);
  if (values.abha !== undefined) {
    const others = (result.identifier ?? []).filter((i) => i.system !== ABHA_SYSTEM);
    const identifier = values.abha
      ? [...others, { system: ABHA_SYSTEM, value: values.abha }]
      : others;
    if (identifier.length) result.identifier = identifier;
    else delete result.identifier;
  }
  if (clinic && !result.managingOrganization) result.managingOrganization = { ...clinic };
  return result;
}

const isMobile = (t: FhirContactPoint) => t.system === "phone" && t.use === "mobile";

type FhirAddress = {
  text?: string;
  line?: string[];
  city?: string;
  district?: string;
  state?: string;
  postalCode?: string;
  [key: string]: unknown;
};

/** The first address as one line: its text, else its parts joined. "" when there is none. */
export function patientAddress(patient: Pick<FhirPatient, "address">): string {
  const a = (patient.address as FhirAddress[] | undefined)?.[0];
  if (!a) return "";
  if (a.text?.trim()) return a.text.trim();
  return [...(a.line ?? []), a.city, a.district, a.state, a.postalCode]
    .filter((x) => typeof x === "string" && x.trim())
    .join(", ");
}

/**
 * Patient.address[0] for the typed line: unchanged when it reads the same, replaced by
 * `{ text }` when changed, removed when cleared. Other addresses are kept.
 */
function setAddress(result: FhirPatient, existing: FhirPatient | undefined, typed: string) {
  const list = [...((existing?.address as FhirAddress[] | undefined) ?? [])];
  const current = existing ? patientAddress(existing) : "";
  if (typed === current) return;
  if (!typed) list.splice(0, 1);
  else if (list.length) list[0] = { use: "home", text: typed };
  else list.push({ use: "home", text: typed });
  if (list.length) result.address = list;
  else delete result.address;
}

/** Sets the first matching contact point's value, adds one, or removes it when `value` is "". */
function setContact(
  list: FhirContactPoint[],
  match: (t: FhirContactPoint) => boolean,
  value: string,
  base: FhirContactPoint,
) {
  const i = list.findIndex(match);
  if (!value) {
    if (i >= 0) list.splice(i, 1);
  } else if (i >= 0) {
    if (list[i]!.value !== value) list[i] = { ...list[i], value };
  } else {
    list.push({ ...base, value });
  }
}

/**
 * birthDate and _birthDate for the form's values. "Age only" stores the year (today's year minus
 * the age) with the estimated flag; an estimated patient whose age wasn't changed keeps its
 * stored year. "Exact" stores the date and drops the flag (other extensions on it are kept).
 */
function birthDateFields(
  values: PatientFormValues,
  existing: FhirPatient | undefined,
  today: string,
): Pick<FhirPatient, "birthDate" | "_birthDate"> {
  const others = (existing?._birthDate?.extension ?? []).filter(
    (e) => e.url !== BIRTHDATE_ESTIMATED_URL,
  );
  const rest = existing?._birthDate ? { ...existing._birthDate } : {};
  delete rest.extension;
  const withExtensions = (extension: FhirExtension[]) =>
    extension.length || Object.keys(rest).length
      ? { _birthDate: { ...rest, ...(extension.length ? { extension } : {}) } }
      : {};

  if (values.birthMode === "age") {
    const age = Number((values.age ?? "").trim());
    if (
      existing &&
      isBirthDateEstimated(existing) &&
      ageInYears(existing.birthDate, today) === age
    ) {
      return { birthDate: existing.birthDate!, ...withExtensions(existing._birthDate!.extension!) };
    }
    const year = Number(today.slice(0, 4)) - age;
    return {
      birthDate: String(year).padStart(4, "0"),
      ...withExtensions([...others, { url: BIRTHDATE_ESTIMATED_URL, valueBoolean: true }]),
    };
  }
  return { birthDate: values.birthDate.trim(), ...withExtensions(others) };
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

export function patientToFormValues(
  patient: FhirPatient,
  today: string = todayIso(),
): {
  initials: string;
  given: string;
  family: string;
  gender: Gender | "";
  birthMode: BirthMode;
  birthDate: string;
  age: string;
  mobile: string;
  email: string;
  address: string;
  abha: string;
} {
  const gender = GENDERS.find((g) => g === patient.gender) ?? "";
  const estimated = isBirthDateEstimated(patient);
  const age = estimated ? ageInYears(patient.birthDate, today) : null;
  const mobile = patient.telecom?.find(isMobile)?.value ?? "";
  return {
    ...nameToFormParts(patient.name?.[0]),
    gender,
    birthMode: estimated ? "age" : "exact",
    birthDate: estimated ? "" : (patient.birthDate ?? ""),
    age: age !== null ? String(age) : "",
    mobile: mobile.startsWith("+91") ? mobile.slice(3) : mobile,
    email: patient.telecom?.find((t) => t.system === "email")?.value ?? "",
    address: patientAddress(patient),
    abha: patientAbha(patient) ?? "",
  };
}

/** The clinic's medical record number system (values like "SWC-0412"). */
export const MRN_SYSTEM = "https://phoenix-clinic.lovable.app/mrn";

/** The clinic MRN, e.g. "SWC-0412"; null for records without one (e.g. Synthea patients). */
export function patientMrn(patient: Pick<FhirPatient, "identifier">): string | null {
  return patient.identifier?.find((i) => i.system === MRN_SYSTEM)?.value ?? null;
}

/**
 * What the patient list's search box asks for (spec 09c E, spec 10 C3): an MRN — "SWC-0412",
 * "swc412", "SWC-412" — searches the identifier (exact, padded to four digits); "SWC" or "SWC-"
 * alone searches nothing yet. A mobile — 10 digits (with or without +91 / 0 / spaces) — searches
 * the number exactly; 4 to 9 digits search the end of the number; fewer digits search nothing yet.
 * Anything else searches the name.
 */
export function patientSearchTerm(
  input: string,
):
  | { by: "mrn"; value: string }
  | { by: "name"; value: string }
  | { by: "mobile"; value: string }
  | { by: "mobile-end"; value: string }
  | null {
  const term = input.trim();
  if (!term) return null;
  const mrn = /^swc-?(\d{0,4})$/i.exec(term);
  if (mrn) return mrn[1] ? { by: "mrn", value: `SWC-${mrn[1].padStart(4, "0")}` } : null;
  if (/^\+?[\d\s-]+$/.test(term)) {
    const digits = normaliseMobile(term);
    if (digits.length === 10) return { by: "mobile", value: mobileToTelecomValue(digits) };
    if (digits.length >= 4 && digits.length < 10) return { by: "mobile-end", value: digits };
    return null;
  }
  return { by: "name", value: term };
}

/** The patient's mobile number as stored (e.g. "+919876543210"), or null. */
export function patientMobile(patient: FhirPatient): string | null {
  return patient.telecom?.find(isMobile)?.value ?? null;
}

/** The patient's first email address, or null. */
export function patientEmail(patient: FhirPatient): string | null {
  return patient.telecom?.find((t) => t.system === "email")?.value ?? null;
}

/** "+91 98765 43210" for an Indian mobile; anything else as stored. */
export function formatMobile(value: string): string {
  const m = value.match(/^\+91(\d{5})(\d{5})$/);
  return m ? `+91 ${m[1]} ${m[2]}` : value;
}

/** The mobile with all but its last four digits hidden, e.g. "+91 ••••• •3210". */
export function maskMobile(value: string): string {
  const m = value.match(/^\+91(\d{10})$/);
  if (m) return `+91 ••••• •${m[1]!.slice(-4)}`;
  const digits = value.replace(/\D/g, "");
  return digits.length > 4 ? `•••• ${digits.slice(-4)}` : "••••";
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
 * Initials for staff screens (spec 06 F): the first letter of up to three words of the display
 * name, each single-letter initial counting as a word ("M. Maragatham" → MM, "G. Subramania
 * Iyer" → GSI, "K.R. Mohan" → KRM). Empty for an unnamed patient.
 */
export function tokenInitials(patient: FhirPatient): string {
  if (!patient.name?.[0]) return "";
  const letters = patientDisplayName(patient)
    .split(/\s+/)
    .flatMap((word) =>
      INITIAL_TOKEN.test(word)
        ? [...word.matchAll(/\p{L}/gu)].map((m) => m[0])
        : [word.match(/\p{L}/u)?.[0] ?? ""],
    )
    .filter(Boolean);
  return letters.slice(0, 3).join("").toUpperCase();
}

/** "14 · FB" for staff screens; the token alone without a name, "—" without a token. */
export function tokenWithInitials(token: number | null, patient: FhirPatient | null): string {
  if (token === null) return "—";
  const initials = patient ? tokenInitials(patient) : "";
  return initials ? `${token} · ${initials}` : String(token);
}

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
 * The URL to load a patient's photo from, or null when there is none. A photo taken in Phoenix
 * ("Binary/<id>") loads through the proxy (/api/fhir/Binary/<id>). Photos stored as the
 * clinic's absolute URL load from this app's own /photos/ path, so they work in local dev and
 * preview deploys too. Any other http(s) URL is used as-is.
 */
export function patientPhotoSrc(patient: FhirPatient): string | null {
  const url = patient.photo?.find((p) => p.url)?.url;
  if (!url) return null;
  // A photo taken in Phoenix (spec 07 E): a Binary, served raw through the proxy.
  if (url.startsWith("Binary/")) return binaryImageUrl(url);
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
  if (first || family) {
    const letters = family ? (first[0] ?? "") + family[0] : first.slice(0, 2);
    return letters.toUpperCase();
  }
  // No given or family (e.g. "G. Senthil" kept only as text): the first and last words.
  const words = (name?.text ?? "").split(/[\s.]+/).filter((w) => /^\p{L}/u.test(w));
  const letters =
    words.length > 1 ? words[0]![0]! + words[words.length - 1]![0]! : (words[0]?.slice(0, 2) ?? "");
  return letters.toUpperCase() || "?";
}

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

export interface PartialDate {
  year: number;
  /** 1–12, or null for a year-only date. */
  month: number | null;
  /** 1–31, or null when not known. */
  day: number | null;
}

/** A FHIR date of any precision: YYYY, YYYY-MM or YYYY-MM-DD. Null when not a valid date. */
export function parseBirthDate(value: string | undefined): PartialDate | null {
  if (!value) return null;
  const m = value.match(/^(\d{4})(?:-(\d{2})(?:-(\d{2}))?)?$/);
  if (!m) return null;
  const year = Number(m[1]);
  const month = m[2] ? Number(m[2]) : null;
  if (month !== null && (month < 1 || month > 12)) return null;
  if (m[3] && !isValidIsoDate(value)) return null;
  return { year, month, day: m[3] ? Number(m[3]) : null };
}

/** True when the birth date was worked out from an age ("Age only"), not known exactly. */
export function isBirthDateEstimated(patient: FhirPatient): boolean {
  return Boolean(
    patient._birthDate?.extension?.some(
      (e) => e.url === BIRTHDATE_ESTIMATED_URL && e.valueBoolean === true,
    ),
  );
}

/** "12 Mar 1984", "Mar 1984", "1951", or "about 1951" when estimated. */
export function formatBirthDate(birthDate: string | undefined, estimated = false): string {
  if (!birthDate) return "—";
  const date = parseBirthDate(birthDate);
  if (!date) return birthDate;
  const text =
    date.day !== null
      ? `${date.day} ${MONTHS[date.month! - 1]} ${date.year}`
      : date.month !== null
        ? `${MONTHS[date.month - 1]} ${date.year}`
        : String(date.year);
  return estimated ? `about ${text}` : text;
}

/**
 * Age in whole years on `today`. A year-only date counts as a birthday on 1 January (so "1951"
 * is 75 throughout 2026), a year-month date as the first of that month.
 */
export function ageInYears(
  birthDate: string | undefined,
  today: string = todayIso(),
): number | null {
  const date = parseBirthDate(birthDate);
  if (!date) return null;
  const [ty, tm, td] = today.split("-").map(Number) as [number, number, number];
  const bm = date.month ?? 1;
  const bd = date.day ?? 1;
  let age = ty - date.year;
  if (tm < bm || (tm === bm && td < bd)) age -= 1;
  return age >= 0 ? age : null;
}

/** "75" or, for an estimated birth date, "~75"; null when unknown. Add the unit at the caller. */
export function patientAgeText(patient: FhirPatient, today: string = todayIso()): string | null {
  const age = ageInYears(patient.birthDate, today);
  if (age === null) return null;
  return isBirthDateEstimated(patient) ? `~${age}` : String(age);
}

/** "12 Mar 1984 · 42 y", or "about 1967 · ~59 y" for an estimate; "—" when unknown. */
export function birthAndAgeText(patient: FhirPatient, today: string = todayIso()): string {
  const born = formatBirthDate(patient.birthDate, isBirthDateEstimated(patient));
  const age = patientAgeText(patient, today);
  return age === null ? born : `${born} · ${age} y`;
}

// ---------------------------------------------------------------------------------------------
// Patient photo with consent (spec 07 E)

const SHORT_MONTHS = MONTHS;

/** "Photo taken with consent, 20 Nov 2026" — recorded as the photo's Attachment.title. */
export function photoConsentTitle(date: string): string {
  const [y, m, d] = date.split("-").map(Number) as [number, number, number];
  return `Photo taken with consent, ${d} ${SHORT_MONTHS[m - 1]} ${y}`;
}

/** True for a photo Phoenix stored itself (a Binary), which it may delete when replacing it. */
export const isOwnPhoto = (url: string | undefined) =>
  /^Binary\/[A-Za-z0-9\-.]{1,64}$/.test(url ?? "");

export interface NewPhoto {
  contentType: string;
  base64: string;
}

type PatientTxEntry = {
  fullUrl?: string;
  resource?: Record<string, unknown>;
  request: { method: "POST" | "PUT" | "DELETE"; url: string; ifMatch?: string };
};

/**
 * The patient and their new photo in ONE transaction: POST the Binary (urn:uuid placeholder) and
 * POST or PUT (with ifMatch) the Patient whose photo[0] points at it, titled with the consent and
 * dated. A photo it replaces is deleted in the same transaction only when Phoenix stored it (a
 * Binary) — never the clinic's published /photos/ files or anyone else's URL.
 */
export function buildPatientPhotoTransaction(input: {
  resource: FhirPatient;
  /** The server copy being edited (its version is the ifMatch); undefined for a new patient. */
  edited?: FhirPatient;
  photo: NewPhoto;
  /** FHIR dateTime of the consent / capture. */
  now: string;
  binaryPlaceholder: string;
  patientPlaceholder: string;
}) {
  const binaryUrl = `urn:uuid:${input.binaryPlaceholder}`;
  const old = input.edited?.photo?.[0]?.url;
  const attachment = {
    contentType: input.photo.contentType,
    url: binaryUrl,
    title: photoConsentTitle(input.now.slice(0, 10)),
    creation: input.now,
  };
  const patient: FhirPatient = {
    ...input.resource,
    photo: [attachment, ...(input.resource.photo ?? []).slice(1)],
  };
  const id = input.edited?.id;
  const version = input.edited ? patientVersionId(input.edited) : undefined;
  const entry: PatientTxEntry[] = [
    {
      fullUrl: binaryUrl,
      resource: {
        resourceType: "Binary",
        contentType: input.photo.contentType,
        data: input.photo.base64,
      },
      request: { method: "POST", url: "Binary" },
    },
    id
      ? {
          fullUrl: `Patient/${id}`,
          resource: { ...patient, id } as Record<string, unknown>,
          request: {
            method: "PUT",
            url: `Patient/${id}`,
            ...(version ? { ifMatch: `W/"${version}"` } : {}),
          },
        }
      : {
          fullUrl: `urn:uuid:${input.patientPlaceholder}`,
          resource: (({ id: _id, ...rest }) => rest)(patient) as Record<string, unknown>,
          request: { method: "POST", url: "Patient" },
        },
    ...(id && old && isOwnPhoto(old) ? [{ request: { method: "DELETE" as const, url: old } }] : []),
  ];
  return { resourceType: "Bundle" as const, type: "transaction" as const, entry };
}

// ---------------------------------------------------------------------------------------------
// The register's columns (spec 12 A6)

const SEX_LETTER: Record<string, string> = { male: "M", female: "F", other: "O", unknown: "U" };

/** "F · 58 y", "M · ~75 y", "F", or "—". */
export function sexAgeText(patient: FhirPatient, today: string = todayIso()): string {
  const sex = SEX_LETTER[patient.gender ?? ""] ?? null;
  const age = patientAgeText(patient, today);
  return [sex, age !== null ? `${age} y` : null].filter(Boolean).join(" · ") || "—";
}

/** "12 Nov" this year, "12 Nov 2025" before it; "—" for none. */
export function lastVisitText(
  start: string | null | undefined,
  today: string = todayIso(),
): string {
  const m = start ? /^(\d{4})-(\d{2})-(\d{2})/.exec(clinicDayOf(start)) : null;
  if (!m) return "—";
  const text = `${Number(m[3])} ${SHORT_MONTHS[Number(m[2]) - 1]}`;
  return m[1] === today.slice(0, 4) ? text : `${text} ${m[1]}`;
}

/** The clinic date of a FHIR dateTime (a bare date stays as it is). */
function clinicDayOf(value: string): string {
  if (/^\d{4}-\d{2}-\d{2}$/.test(value)) return value;
  const t = Date.parse(value);
  return Number.isNaN(t) ? value : clinicDate(new Date(t));
}
