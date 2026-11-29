/**
 * The patient's consent to share records from other facilities (spec 10 E, D-046): the choices
 * on the consent screen, the three presets, and the FHIR R4 `Consent` they become. Pure and
 * browser-safe (tested beside this file); `POST /api/consent` builds and writes the resource
 * with the server's token, and `/api/shared` reads it back with `readConsent`.
 *
 * scripts/lib/consent.mjs builds the same resource for the demo seed; consent-seed.test.ts keeps
 * the two identical.
 */
import { patientAbha } from "./abha";
import { formatBirthDate } from "./patient";
import { addDays, clinicDate, clinicDayBounds, toClinicIso } from "./clinic-time";

export const SHARE_CLASSES = [
  { key: "visits", label: "Visits", type: "Encounter" },
  { key: "conditions", label: "Conditions", type: "Condition" },
  { key: "medicines", label: "Medicines", type: "MedicationRequest" },
  { key: "labs", label: "Lab results", type: "Observation" },
  { key: "allergies", label: "Allergies", type: "AllergyIntolerance" },
  { key: "immunizations", label: "Immunizations", type: "Immunization" },
] as const;
export type ShareClass = (typeof SHARE_CLASSES)[number]["key"];

export const DETAIL_FIELDS = [
  { key: "name", label: "Name" },
  { key: "birthDate", label: "Date of birth" },
  { key: "gender", label: "Sex" },
  { key: "address", label: "Address" },
  { key: "phone", label: "Phone" },
] as const;
export type DetailField = (typeof DETAIL_FIELDS)[number]["key"];

export const DATA_FROM = [
  { key: "12m", label: "Last 12 months" },
  { key: "2y", label: "Last 2 years" },
  { key: "5y", label: "Last 5 years" },
  { key: "all", label: "All" },
] as const;
export type DataFrom = (typeof DATA_FROM)[number]["key"];

export const DURATIONS = [
  { key: "visit", label: "This visit only" },
  { key: "30d", label: "30 days" },
  { key: "1y", label: "1 year" },
] as const;
export type Duration = (typeof DURATIONS)[number]["key"];

export const RELATIONSHIPS = [
  { key: "parent", label: "Parent", code: "PRN", display: "parent" },
  { key: "child", label: "Son or daughter", code: "CHILD", display: "child" },
  { key: "spouse", label: "Spouse", code: "SPS", display: "spouse" },
  { key: "other", label: "Other", code: "O", display: "other" },
] as const;
export type Relationship = (typeof RELATIONSHIPS)[number]["key"];

export type AgreedBy =
  { kind: "patient" } | { kind: "guardian"; relationship: Relationship; name: string };

export type Preset = "all" | "recent" | "details";

export interface ConsentChoice {
  classes: ShareClass[];
  details: DetailField[];
  from: DataFrom;
  duration: Duration;
  leaveOutSensitive: boolean;
  agreedBy: AgreedBy;
  /** Which big button the patient chose, or none ("Choose in detail…"). */
  preset?: Preset;
}

const ALL_CLASSES = SHARE_CLASSES.map((c) => c.key);
const SAFE_DETAILS: DetailField[] = ["name", "birthDate", "gender"];

/**
 * The three big choices (Bala's design, spec 10 E1). All of them leave sensitive records out, last
 * 30 days, are for treatment and are agreed by the patient themself; none copies the address.
 */
export const PRESETS: Record<Preset, ConsentChoice & { title: string; hint: string }> = {
  all: {
    title: "Share all my records",
    hint: "Everything from other facilities, for 30 days",
    preset: "all",
    classes: [...ALL_CLASSES],
    details: [...SAFE_DETAILS],
    from: "all",
    duration: "30d",
    leaveOutSensitive: true,
    agreedBy: { kind: "patient" },
  },
  recent: {
    title: "Share recent records only",
    hint: "Records from the last 12 months, for 30 days",
    preset: "recent",
    classes: [...ALL_CLASSES],
    details: [...SAFE_DETAILS],
    from: "12m",
    duration: "30d",
    leaveOutSensitive: true,
    agreedBy: { kind: "patient" },
  },
  details: {
    title: "Share my details only",
    hint: "Name, date of birth and sex — no records",
    preset: "details",
    classes: [],
    details: [...SAFE_DETAILS],
    from: "all",
    duration: "30d",
    leaveOutSensitive: true,
    agreedBy: { kind: "patient" },
  },
};

/** The detailed screen starts from "Share all my records", address and phone unticked. */
export function detailedDefault(): ConsentChoice {
  const { title: _t, hint: _h, preset: _p, ...choice } = PRESETS.all;
  return { ...choice, classes: [...choice.classes], details: [...choice.details] };
}

const oneOf = <T extends string>(list: readonly { key: T }[], v: unknown): v is T =>
  typeof v === "string" && list.some((x) => x.key === v);

/** A choice sent by the browser, checked field by field; a message when it isn't valid. */
export function parseChoice(input: unknown): ConsentChoice | string {
  const c = (input ?? {}) as Record<string, unknown>;
  const classes = Array.isArray(c["classes"]) ? c["classes"] : null;
  const details = Array.isArray(c["details"]) ? c["details"] : null;
  if (!classes || !classes.every((x) => oneOf(SHARE_CLASSES, x))) return "Choose what to share.";
  if (!details || !details.every((x) => oneOf(DETAIL_FIELDS, x))) return "Choose the details.";
  if (classes.length === 0 && details.length === 0) return "Choose something to share.";
  if (!oneOf(DATA_FROM, c["from"])) return "Choose how far back to share.";
  if (!oneOf(DURATIONS, c["duration"])) return "Choose for how long.";
  if (typeof c["leaveOutSensitive"] !== "boolean") return "Choose about sensitive records.";
  const by = (c["agreedBy"] ?? {}) as Record<string, unknown>;
  let agreedBy: AgreedBy;
  if (by["kind"] === "patient") agreedBy = { kind: "patient" };
  else if (by["kind"] === "guardian") {
    const name = typeof by["name"] === "string" ? by["name"].trim().replace(/\s+/g, " ") : "";
    if (!oneOf(RELATIONSHIPS, by["relationship"])) return "Choose who agrees for the patient.";
    if (name.length < 2 || name.length > 100) return "Enter the name of the person who agrees.";
    agreedBy = { kind: "guardian", relationship: by["relationship"], name };
  } else return "Choose who agrees.";
  const preset = oneOf([{ key: "all" }, { key: "recent" }, { key: "details" }], c["preset"])
    ? (c["preset"] as Preset)
    : undefined;
  return {
    classes: [...new Set(classes as ShareClass[])],
    details: [...new Set(details as DetailField[])],
    from: c["from"] as DataFrom,
    duration: c["duration"] as Duration,
    leaveOutSensitive: c["leaveOutSensitive"] as boolean,
    agreedBy,
    ...(preset ? { preset } : {}),
  };
}

const DAY_MS = 24 * 60 * 60_000;

/** When sharing ends: the end of this clinic day (Asia/Kolkata), or 30 days / 1 year from now. */
export function consentEnd(now: Date, duration: Duration): string {
  if (duration === "visit") return clinicDayBounds(clinicDate(now)).end;
  return toClinicIso(new Date(now.getTime() + (duration === "30d" ? 30 : 365) * DAY_MS));
}

/** The earliest record date shared (YYYY-MM-DD), or null for all records. */
export function dataFromDate(now: Date, from: DataFrom): string | null {
  const today = clinicDate(now);
  if (from === "all") return null;
  if (from === "12m") return addDays(today, -365);
  return addDays(today, from === "2y" ? -730 : -1826);
}

export const CONSENT_POLICY_SYSTEM = "https://phoenix-clinic.lovable.app/policy";
export const CONSENT_POLICY_CODE = "network-share-demo";
export const VERIFICATION_METHOD_URL =
  "https://phoenix-clinic.lovable.app/fhir/StructureDefinition/consent-verification-method";
export const COUNTER_VERIFICATION = "approved at the clinic counter (assisted)";
export const RESOURCE_TYPES_SYSTEM = "http://hl7.org/fhir/resource-types";

type Ref = { reference: string; display?: string };
export interface DenyCode {
  system: string;
  code: string;
  display?: string;
}

/**
 * The R4 Consent for a choice: active, patient-privacy, LOINC 59284-0; a permit provision for the
 * treatment purpose, Swasthya as recipient, the ticked resource types (Patient when any detail is
 * copied), the data period and the access period; and a nested deny of the sensitive codes.
 */
export function buildConsent(input: {
  choice: ConsentChoice;
  patient: Ref;
  performer: Ref;
  organization: Ref;
  now: Date;
  denyCodes: DenyCode[];
  identifier?: { system: string; value: string };
}) {
  const { choice, now } = input;
  const at = toClinicIso(now);
  const from = dataFromDate(now, choice.from);
  const types = [
    ...(choice.details.length ? ["Patient"] : []),
    ...SHARE_CLASSES.filter((c) => choice.classes.includes(c.key)).map((c) => c.type),
  ];
  return {
    resourceType: "Consent" as const,
    ...(input.identifier ? { identifier: [{ ...input.identifier }] } : {}),
    status: "active" as const,
    scope: {
      coding: [
        {
          system: "http://terminology.hl7.org/CodeSystem/consentscope",
          code: "patient-privacy",
          display: "Privacy Consent",
        },
      ],
    },
    category: [
      {
        coding: [{ system: "http://loinc.org", code: "59284-0", display: "Patient Consent" }],
      },
    ],
    patient: { ...input.patient },
    dateTime: at,
    performer: [{ ...input.performer }],
    organization: [{ ...input.organization }],
    policyRule: {
      coding: [
        {
          system: CONSENT_POLICY_SYSTEM,
          code: CONSENT_POLICY_CODE,
          display: "Phoenix demo: records from other facilities, for treatment, by consent",
        },
      ],
    },
    verification: [
      {
        extension: [{ url: VERIFICATION_METHOD_URL, valueString: COUNTER_VERIFICATION }],
        verified: true,
        verifiedWith: { ...input.performer },
        verificationDate: at,
      },
    ],
    provision: {
      type: "permit" as const,
      period: { start: at, end: consentEnd(now, choice.duration) },
      actor: [
        {
          role: {
            coding: [
              {
                system: "http://terminology.hl7.org/CodeSystem/v3-ParticipationType",
                code: "IRCP",
                display: "information recipient",
              },
            ],
          },
          reference: { ...input.organization },
        },
      ],
      purpose: [
        {
          system: "http://terminology.hl7.org/CodeSystem/v3-ActReason",
          code: "TREAT",
          display: "treatment",
        },
      ],
      class: types.map((code) => ({ system: RESOURCE_TYPES_SYSTEM, code })),
      ...(from ? { dataPeriod: { start: from } } : {}),
      ...(choice.leaveOutSensitive && input.denyCodes.length
        ? {
            provision: [
              {
                type: "deny" as const,
                code: input.denyCodes.map((c) => ({
                  coding: [
                    {
                      system: c.system,
                      code: c.code,
                      ...(c.display ? { display: c.display } : {}),
                    },
                  ],
                })),
              },
            ],
          }
        : {}),
    },
  };
}

export type FhirConsent = ReturnType<typeof buildConsent> & { id?: string; meta?: unknown };

/** What a stored Consent allows, as Phoenix reads it back (spec 10 F1, G2). */
export interface ConsentTerms {
  id: string | null;
  status: string;
  /** Resource types permitted (`Patient` = details only). */
  types: string[];
  /** Earliest record date shared, or null for all. */
  dataFrom: string | null;
  start: string | null;
  end: string | null;
  /** "system|code" of every denied code. */
  denied: Set<string>;
  purposeTreat: boolean;
}

export function readConsent(consent: unknown): ConsentTerms {
  const c = (consent ?? {}) as {
    id?: string;
    status?: string;
    provision?: {
      type?: string;
      period?: { start?: string; end?: string };
      purpose?: { system?: string; code?: string }[];
      class?: { system?: string; code?: string }[];
      dataPeriod?: { start?: string };
      provision?: { type?: string; code?: { coding?: { system?: string; code?: string }[] }[] }[];
    };
  };
  const p = c.provision ?? {};
  const denied = new Set<string>();
  for (const sub of p.provision ?? []) {
    if (sub.type !== "deny") continue;
    for (const cc of sub.code ?? [])
      for (const x of cc.coding ?? []) denied.add(`${x.system}|${x.code}`);
  }
  return {
    id: c.id ?? null,
    status: c.status ?? "",
    types:
      p.type === "permit"
        ? (p.class ?? []).filter((x) => x.system === RESOURCE_TYPES_SYSTEM).map((x) => x.code ?? "")
        : [],
    dataFrom: p.dataPeriod?.start ?? null,
    start: p.period?.start ?? null,
    end: p.period?.end ?? null,
    denied,
    purposeTreat: (p.purpose ?? []).some((x) => x.code === "TREAT"),
  };
}

/**
 * Whether a Consent lets Swasthya see records now: active, for treatment, inside its period. A
 * period that starts later today (clinic date) counts as started: two devices' demo clocks can
 * differ by minutes, and a consent recorded at the desk must show to the doctor at once (spec 13).
 */
export function consentInForce(terms: ConsentTerms, now: Date): boolean {
  if (terms.status !== "active" || !terms.purposeTreat) return false;
  const start = terms.start ? Date.parse(terms.start) : NaN;
  const end = terms.end ? Date.parse(terms.end) : NaN;
  if (Number.isNaN(start) || Number.isNaN(end) || now.getTime() >= end) return false;
  return start <= now.getTime() || clinicDate(new Date(start)) === clinicDate(now);
}

/** "23 Dec 2026" for a FHIR instant, in clinic time. */
export function formatConsentDate(instant: string | null): string {
  if (!instant) return "";
  const t = Date.parse(instant);
  if (Number.isNaN(t)) return "";
  const [y, m, d] = clinicDate(new Date(t)).split("-");
  const MONTHS = [
    "Jan",
    "Feb",
    "Mar",
    "Apr",
    "May",
    "Jun",
    "Jul",
    "Aug",
    "Sep",
    "Oct",
    "Nov",
    "Dec",
  ];
  return `${Number(d)} ${MONTHS[Number(m) - 1]} ${y}`;
}

/**
 * The last moment of a Consent's access as the doctor reads it: "this visit only" ends at the
 * next clinic midnight, so show the day before it.
 */
export function formatConsentUntil(end: string | null): string {
  if (!end) return "";
  const t = Date.parse(end);
  return Number.isNaN(t) ? "" : formatConsentDate(new Date(t - 1).toISOString());
}

type Patientish = {
  name?: { use?: string; text?: string; given?: string[]; family?: string; prefix?: string[] }[];
  gender?: string;
  birthDate?: string;
  address?: unknown[];
  telecom?: { system?: string; value?: string; use?: string }[];
  link?: { other?: { reference?: string; display?: string }; type?: string }[];
  [key: string]: unknown;
};

/**
 * The local Patient after the patient agreed (spec 10 E2): linked (`seealso`) to the network
 * record, with only the ticked details copied. The local address and phone stay unless the
 * patient asked to copy theirs, and then they are added, never replaced.
 */
export function linkAndCopy<T extends Patientish>(
  local: T,
  network: Patientish,
  networkRef: string,
  details: DetailField[],
): T {
  const out: T = { ...local };
  delete out["meta"];
  delete out["text"];
  const links = (local.link ?? []).filter((l) => l.other?.reference !== networkRef);
  out.link = [...links, { other: { reference: networkRef }, type: "seealso" }];
  const name = network.name?.[0];
  if (details.includes("name") && name && (name.given?.length || name.family)) {
    const given = name.given ?? [];
    const copied = {
      use: "official",
      text: [...given, name.family ?? ""].join(" ").trim(),
      ...(given.length ? { given: [...given] } : {}),
      ...(name.family ? { family: name.family } : {}),
    };
    out.name = [copied, ...(local.name ?? []).slice(1)];
  }
  if (details.includes("birthDate") && network.birthDate) {
    out.birthDate = network.birthDate;
    delete out["_birthDate"];
  }
  if (details.includes("gender") && network.gender) out.gender = network.gender;
  if (details.includes("address") && network.address?.length) {
    const have = new Set((local.address ?? []).map((a) => JSON.stringify(a)));
    out.address = [
      ...(local.address ?? []),
      ...network.address.filter((a) => !have.has(JSON.stringify(a))),
    ];
  }
  if (details.includes("phone")) {
    const phones = (network.telecom ?? []).filter((t) => t.system === "phone" && t.value);
    const have = new Set((local.telecom ?? []).map((t) => t.value));
    const added = phones
      .filter((t) => !have.has(t.value))
      .map((t) => ({
        system: "phone",
        value: t.value!,
        use: t.use === "mobile" ? "mobile" : "home",
      }));
    if (added.length) out.telecom = [...(local.telecom ?? []), ...added];
  }
  return out;
}

/** The network Patient a local Patient is linked to, or null. */
export function linkedNetworkRef(patient: Patientish): string | null {
  return patient.link?.find((l) => l.type === "seealso")?.other?.reference ?? null;
}

const labelOf = <T extends string>(list: readonly { key: T; label: string }[], key: T) =>
  list.find((x) => x.key === key)?.label ?? key;

/** "Records from the last 12 months · …": what the desk confirms before "Patient agreed". */
export function choiceSummary(choice: ConsentChoice): string {
  const records = choice.classes.length
    ? choice.classes.length === SHARE_CLASSES.length
      ? "all record types"
      : choice.classes.map((c) => labelOf(SHARE_CLASSES, c).toLowerCase()).join(", ")
    : "no records";
  const from =
    choice.classes.length === 0
      ? null
      : choice.from === "all"
        ? "from any date"
        : `from the ${labelOf(DATA_FROM, choice.from).toLowerCase()}`;
  const details = choice.details.length
    ? `copies ${choice.details.map((d) => labelOf(DETAIL_FIELDS, d).toLowerCase()).join(", ")}`
    : "copies no details";
  const who =
    choice.agreedBy.kind === "patient"
      ? "agreed by the patient"
      : `agreed by ${choice.agreedBy.name} (${labelOf(RELATIONSHIPS, choice.agreedBy.relationship).toLowerCase()})`;
  return [
    [records, from].filter(Boolean).join(" "),
    details,
    choice.leaveOutSensitive ? "sensitive records left out" : "sensitive records included",
    labelOf(DURATIONS, choice.duration).toLowerCase(),
    who,
  ].join(" · ");
}

/** The detailed choices as the patient view lists them. */
export function choiceLines(choice: ConsentChoice) {
  return {
    details: choice.details.map((d) => labelOf(DETAIL_FIELDS, d)),
    records: choice.classes.map((c) => labelOf(SHARE_CLASSES, c)),
    sensitiveLeftOut: choice.leaveOutSensitive,
    from: labelOf(DATA_FROM, choice.from),
    duration: labelOf(DURATIONS, choice.duration),
    agreedBy:
      choice.agreedBy.kind === "patient"
        ? "You"
        : `${choice.agreedBy.name} (${labelOf(RELATIONSHIPS, choice.agreedBy.relationship).toLowerCase()})`,
  };
}

/**
 * Whether the patient page shows "From other facilities": only for a patient with a demo ABHA or a
 * link, so every other patient's page sends nothing new.
 */
export function hasOtherFacilities(
  patient: (Patientish & { identifier?: { system?: string; value?: string }[] }) | undefined,
): boolean {
  return Boolean(patient && (patientAbha(patient) || linkedNetworkRef(patient)));
}

// ---------------------------------------------------------------------------------------------
// Differences before linking (spec 12 A2, D-052)

const SEX_WORD: Record<string, string> = {
  male: "male",
  female: "female",
  other: "other",
  unknown: "sex not recorded",
};
const sexWord = (g: string | null | undefined) => (g ? (SEX_WORD[g] ?? g) : "sex not recorded");

/** One difference between the clinic's record and the record elsewhere, as shown side by side. */
export interface Difference {
  key: string;
  label: string;
  /** What Swasthya has ("Registered here"). */
  here: string;
  /** What the record elsewhere has ("In the record"). */
  record: string;
}

const norm = (s: string | null | undefined) =>
  (s ?? "").normalize("NFKD").replace(/[̀-ͯ]/g, "").trim().toLowerCase();

/**
 * Before the code is sent (spec 12 A2): the registered name, birth year and sex against the
 * network's minimal profile ("E. Nader", "1973", "male"). The name matches when the first given
 * name's initial and the family name agree (case and accents ignored).
 */
export function identityDifferences(
  local: Patientish,
  profile: { name: string; birthYear: string | null; gender: string | null },
): Difference[] {
  const out: Difference[] = [];
  const n = local.name?.[0];
  const given = n?.given?.[0] ?? "";
  const family = n?.family ?? "";
  const hereName =
    n?.text?.trim() || [...(n?.given ?? []), family].filter(Boolean).join(" ") || "no name";
  const m = /^\s*(\p{L})\.?\s+(.+?)\s*$/u.exec(profile.name);
  const sameName = m
    ? norm(given).startsWith(norm(m[1])) && norm(family) === norm(m[2])
    : norm(hereName) === norm(profile.name);
  if (!sameName) out.push({ key: "name", label: "Name", here: hereName, record: profile.name });
  const year = local.birthDate?.slice(0, 4) ?? null;
  if (profile.birthYear && year !== profile.birthYear) {
    out.push({
      key: "birthYear",
      label: "Born",
      here: year ? `born ${year}` : "no birth date",
      record: `born ${profile.birthYear}`,
    });
  }
  if (profile.gender && local.gender !== profile.gender) {
    out.push({
      key: "sex",
      label: "Sex",
      here: sexWord(local.gender),
      record: sexWord(profile.gender),
    });
  }
  return out;
}

const nameText = (p: Patientish) => {
  const n = p.name?.[0];
  return n?.text?.trim() || [...(n?.given ?? []), n?.family ?? ""].join(" ").trim();
};
const addressText = (value: unknown) => {
  const a = (value ?? {}) as { text?: string; line?: string[]; city?: string; postalCode?: string };
  return a.text?.trim() || [...(a.line ?? []), a.city, a.postalCode].filter(Boolean).join(", ");
};

/** One detail as it would change if copied: `record` is the new value (or what is added). */
export interface DetailChange extends Difference {
  key: DetailField;
  /** "replace" for name, birth date and sex; "add" for address and phone (never replaced). */
  kind: "replace" | "add";
}

/**
 * After the code (spec 12 A2): for each detail that copying would change, the clinic's value and
 * the record's — computed with linkAndCopy itself, so what is shown is what would be saved.
 */
export function detailChanges(local: Patientish, network: Patientish): DetailChange[] {
  const out: DetailChange[] = [];
  const after = (field: DetailField) =>
    linkAndCopy(local, network, "Patient/x", [field]) as typeof local;
  const label = (key: DetailField) => DETAIL_FIELDS.find((f) => f.key === key)!.label;
  const name = after("name");
  if (nameText(name) !== nameText(local)) {
    out.push({
      key: "name",
      label: label("name"),
      kind: "replace",
      here: nameText(local) || "no name",
      record: nameText(name),
    });
  }
  const born = after("birthDate");
  if (born.birthDate !== local.birthDate) {
    out.push({
      key: "birthDate",
      label: label("birthDate"),
      kind: "replace",
      here: local.birthDate ? formatBirthDate(local.birthDate) : "not recorded",
      record: formatBirthDate(born.birthDate),
    });
  }
  const sex = after("gender");
  if (sex.gender !== local.gender) {
    out.push({
      key: "gender",
      label: label("gender"),
      kind: "replace",
      here: sexWord(local.gender),
      record: sexWord(sex.gender),
    });
  }
  const addr = after("address");
  const added = (addr.address ?? []).slice((local.address ?? []).length);
  if (added.length) {
    out.push({
      key: "address",
      label: label("address"),
      kind: "add",
      here: (local.address ?? []).map(addressText).join("; ") || "none",
      record: added.map(addressText).join("; "),
    });
  }
  const phone = after("phone");
  const newPhones = (phone.telecom ?? []).slice((local.telecom ?? []).length);
  if (newPhones.length) {
    out.push({
      key: "phone",
      label: label("phone"),
      kind: "add",
      here:
        (local.telecom ?? [])
          .filter((t) => t.system === "phone")
          .map((t) => t.value)
          .join(", ") || "none",
      record: newPhones.map((t) => t.value).join(", "),
    });
  }
  return out;
}
