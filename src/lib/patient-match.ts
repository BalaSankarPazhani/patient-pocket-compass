/**
 * Duplicate check while registering (spec 05 A): what to search for, and how to rank and filter
 * what the server finds. Pure functions, tested beside this file; the searches live in
 * fhir-client.ts and run in parallel from the form.
 *
 * A shared mobile or email is a hint, never an identity: families share one number, especially
 * for elders. Matches are only ever offered, never selected or merged automatically.
 */
import {
  ageInYears,
  isBirthDateEstimated,
  isValidEmail,
  isValidMobile,
  mobileToTelecomValue,
  normaliseEmail,
  normaliseMobile,
  parseBirthDate,
  patientDisplayName,
  type FhirPatient,
} from "./patient";

/** Letters of the given name sent to the server (HAPI's `given` is a prefix match). */
export const GIVEN_PREFIX_LETTERS = 4;
/** The check starts once this many letters of the given name are typed. */
export const GIVEN_MIN_LETTERS = 3;
export const MAX_MATCHES = 5;

/** What the new-patient form holds, as far as matching is concerned. */
export interface MatchDraft {
  given: string;
  gender: string;
  birthMode: "exact" | "age";
  birthDate: string;
  age: string;
  mobile: string;
  email: string;
}

export interface MatchTerms {
  /** First letters of the first given name, lower-cased; null until 3 letters are typed. */
  givenPrefix: string | null;
  /** "+91XXXXXXXXXX" once a full, valid mobile is typed. */
  phone: string | null;
  /** Lower-cased, once a full, valid email is typed. */
  email: string | null;
  /** For client-side filtering of name hits. */
  gender: "male" | "female" | null;
  birthYear: number | null;
  /** True for "Age only": the year is approximate, so the window widens. */
  estimated: boolean;
}

const lettersOf = (s: string) =>
  s
    .toLocaleLowerCase("en")
    .normalize("NFKD")
    .replace(/[^\p{L}]/gu, "");

/** The searches and filters for a draft. */
export function matchTerms(draft: MatchDraft, today: string): MatchTerms {
  const firstGiven = lettersOf(draft.given.trim().split(/\s+/)[0] ?? "");
  const mobile = normaliseMobile(draft.mobile);
  const email = normaliseEmail(draft.email);
  let birthYear: number | null = null;
  if (draft.birthMode === "age") {
    const age = /^\d{1,3}$/.test(draft.age.trim()) ? Number(draft.age.trim()) : NaN;
    if (age >= 0 && age <= 120) birthYear = Number(today.slice(0, 4)) - age;
  } else {
    birthYear = parseBirthDate(draft.birthDate)?.year ?? null;
  }
  return {
    givenPrefix:
      firstGiven.length >= GIVEN_MIN_LETTERS ? firstGiven.slice(0, GIVEN_PREFIX_LETTERS) : null,
    phone: isValidMobile(mobile) ? mobileToTelecomValue(mobile) : null,
    email: email && isValidEmail(email) ? email : null,
    gender: draft.gender === "male" || draft.gender === "female" ? draft.gender : null,
    birthYear,
    estimated: draft.birthMode === "age",
  };
}

export type MatchReason = "phone" | "email" | "name";

export interface PossibleMatch {
  patient: FhirPatient & { id: string };
  /** Why it was offered, strongest first. */
  reasons: MatchReason[];
  /** "Same mobile — may be a family member's" etc.; null for a name match. */
  label: string | null;
}

export const REASON_LABELS: Record<Exclude<MatchReason, "name">, string> = {
  phone: "Same mobile — may be a family member's",
  email: "Same email — may be shared",
};

export interface MatchResults {
  byName?: FhirPatient[] | undefined;
  byPhone?: FhirPatient[] | undefined;
  byEmail?: FhirPatient[] | undefined;
}

/**
 * Birth years further apart than this are not the same person: ±1 year for exact dates, ±2 when
 * either side is an estimate (Age only, or a year-only date).
 */
export function birthYearWindow(draftEstimated: boolean, patient: FhirPatient): number {
  const precise = parseBirthDate(patient.birthDate)?.month != null;
  return draftEstimated || isBirthDateEstimated(patient) || !precise ? 2 : 1;
}

function birthYearGap(terms: MatchTerms, patient: FhirPatient): number | null {
  const year = parseBirthDate(patient.birthDate)?.year;
  if (terms.birthYear === null || year === undefined) return null;
  return Math.abs(year - terms.birthYear);
}

/** A name hit stays when its sex and birth year (when both sides have them) are compatible. */
function nameHitFits(terms: MatchTerms, patient: FhirPatient): boolean {
  if (terms.gender && (patient.gender === "male" || patient.gender === "female")) {
    if (patient.gender !== terms.gender) return false;
  }
  const gap = birthYearGap(terms, patient);
  return gap === null || gap <= birthYearWindow(terms.estimated, patient);
}

/** Letters the patient's given names share with the typed one, from the start (best of them). */
function sharedPrefix(typed: string, patient: FhirPatient): number {
  const names = (patient.name ?? []).flatMap((n) => n.given ?? []).map(lettersOf);
  let best = 0;
  for (const name of names) {
    let i = 0;
    while (i < name.length && i < typed.length && name[i] === typed[i]) i++;
    best = Math.max(best, i);
  }
  return best;
}

const RANK: Record<MatchReason, number> = { phone: 0, email: 1, name: 2 };

/**
 * Up to five possible existing patients. A mobile or email hit always shows and ranks first
 * (labelled as a hint). Name hits are filtered by sex and birth year, then ranked by how much of
 * the typed given name they share, then by how close the birth year is.
 */
export function rankMatches(
  draft: MatchDraft,
  results: MatchResults,
  today: string,
  limit = MAX_MATCHES,
): PossibleMatch[] {
  const terms = matchTerms(draft, today);
  const typed = lettersOf(draft.given.trim().split(/\s+/)[0] ?? "");
  const found = new Map<
    string,
    { patient: FhirPatient & { id: string }; reasons: MatchReason[] }
  >();
  const add = (patients: FhirPatient[] | undefined, reason: MatchReason) => {
    for (const p of patients ?? []) {
      if (!p.id) continue;
      if (reason === "name" && !nameHitFits(terms, p)) continue;
      const entry = found.get(p.id) ?? { patient: p as FhirPatient & { id: string }, reasons: [] };
      if (!entry.reasons.includes(reason)) entry.reasons.push(reason);
      found.set(p.id, entry);
    }
  };
  if (terms.phone) add(results.byPhone, "phone");
  if (terms.email) add(results.byEmail, "email");
  if (terms.givenPrefix) add(results.byName, "name");

  const collator = new Intl.Collator("en", { sensitivity: "base" });
  return [...found.values()]
    .map((m) => ({ ...m, reasons: [...m.reasons].sort((a, b) => RANK[a] - RANK[b]) }))
    .sort((a, b) => {
      const byReason = RANK[a.reasons[0]!] - RANK[b.reasons[0]!];
      if (byReason) return byReason;
      const byPrefix = sharedPrefix(typed, b.patient) - sharedPrefix(typed, a.patient);
      if (byPrefix) return byPrefix;
      const gap = (p: FhirPatient) => birthYearGap(terms, p) ?? Number.POSITIVE_INFINITY;
      const byYear = gap(a.patient) - gap(b.patient);
      if (byYear) return byYear;
      return collator.compare(patientDisplayName(a.patient), patientDisplayName(b.patient));
    })
    .slice(0, limit)
    .map(({ patient, reasons }) => {
      const strongest = reasons[0]!;
      return {
        patient,
        reasons,
        label: strongest === "name" ? null : REASON_LABELS[strongest],
      };
    });
}

/** "~75 y · Male" style summary for a match row. */
export function matchSummary(patient: FhirPatient, today: string): string {
  const age = ageInYears(patient.birthDate, today);
  const sex =
    patient.gender === "male"
      ? "Male"
      : patient.gender === "female"
        ? "Female"
        : patient.gender === "other"
          ? "Other"
          : null;
  const ageText = age === null ? null : `${isBirthDateEstimated(patient) ? "~" : ""}${age} y`;
  return [ageText, sex].filter(Boolean).join(" · ");
}

/**
 * The latest visit date per patient from one Encounter search sorted newest first (the first
 * Encounter seen for a patient is their latest).
 */
export function lastVisitDates(
  encounters: { subject?: { reference?: string }; period?: { start?: string } }[],
): Map<string, string> {
  const out = new Map<string, string>();
  for (const e of encounters) {
    const id = e.subject?.reference?.split("/").pop();
    const start = e.period?.start;
    if (id && start && !out.has(id)) out.set(id, start);
  }
  return out;
}
