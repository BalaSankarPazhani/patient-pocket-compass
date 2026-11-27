/**
 * Clinic settings (spec 05 E), stored as extensions on the clinic's Organization. Privacy by
 * default: Phoenix records no payments unless the clinic chooses to. Pure functions, tested
 * beside this file.
 */

import {
  WEEKDAYS_FHIR,
  clinicDate,
  formatClinicTime,
  hhmmMinutes,
  parseInstant,
  type OpeningHours,
  type Session,
  type Weekday,
} from "./clinic-time";

const BASE = "https://phoenix-clinic.lovable.app/StructureDefinition/";
export const PAYMENT_RECORDING_URL = `${BASE}payment-recording`;
export const DEFAULT_FEE_URL = `${BASE}default-fee`;

/** off (default) · paid-flag ("Mark as paid only") · amounts ("Record amounts"). */
export type PaymentMode = "off" | "paid-flag" | "amounts";
export const PAYMENT_MODES: { value: PaymentMode; label: string; hint: string }[] = [
  { value: "off", label: "Off", hint: "Nothing about payment is recorded." },
  {
    value: "paid-flag",
    label: "Mark as paid only",
    hint: "Checkout has a Paid switch. No amounts are stored.",
  },
  {
    value: "amounts",
    label: "Record amounts",
    hint: "Checkout records the fee and Cash or UPI; the front desk sees today's total.",
  },
];

interface Extension {
  url?: string;
  valueCode?: string;
  valueMoney?: { value?: number; currency?: string };
  [key: string]: unknown;
}

export interface FhirOrganization {
  resourceType: "Organization";
  id?: string;
  meta?: { versionId?: string; [key: string]: unknown };
  extension?: Extension[];
  [key: string]: unknown;
}

export interface ClinicSettings {
  paymentMode: PaymentMode;
  /** Whole rupees; null when not set. */
  defaultFee: number | null;
}

export const DEFAULT_SETTINGS: ClinicSettings = { paymentMode: "off", defaultFee: null };

const isMode = (v: unknown): v is PaymentMode =>
  v === "off" || v === "paid-flag" || v === "amounts";

/** The settings on the Organization; anything missing or unknown reads as the default (off). */
export function readClinicSettings(org: FhirOrganization | null | undefined): ClinicSettings {
  const ext = (url: string) => org?.extension?.find((e) => e.url === url);
  const code = ext(PAYMENT_RECORDING_URL)?.valueCode;
  const fee = ext(DEFAULT_FEE_URL)?.valueMoney?.value;
  return {
    paymentMode: isMode(code) ? code : "off",
    defaultFee: typeof fee === "number" && fee > 0 ? fee : null,
  };
}

/** The Organization with these settings; every other extension and field is kept. */
export function withClinicSettings(
  org: FhirOrganization,
  settings: ClinicSettings,
): FhirOrganization {
  const others = (org.extension ?? []).filter(
    (e) => e.url !== PAYMENT_RECORDING_URL && e.url !== DEFAULT_FEE_URL,
  );
  const extension: Extension[] = [
    ...others,
    { url: PAYMENT_RECORDING_URL, valueCode: settings.paymentMode },
    ...(settings.defaultFee !== null
      ? [{ url: DEFAULT_FEE_URL, valueMoney: { value: settings.defaultFee, currency: "INR" } }]
      : []),
  ];
  return { ...org, extension };
}

// ---------------------------------------------------------------------------------------------
// Clinic identity: letterhead and opening hours (spec 07 D). Standard FHIR elements first:
// Organization name/alias/address/telecom, the doctor's Practitioner qualification/identifier,
// the OPD Location's hoursOfOperation; extensions only where FHIR has no element (tagline).

export const TAGLINE_URL = `${BASE}tagline`;
export const REGISTRATION_SYSTEM = "https://phoenix-clinic.lovable.app/id/registration";
export const REGISTRATION_TYPE = "Medical council registration";
export const TAGLINE_MAX = 60;
export const LINK_MAX = 200;
export const SOCIAL_MAX = 4;

interface ContactPoint {
  system?: string;
  value?: string;
  use?: string;
  rank?: number;
  [key: string]: unknown;
}
interface Address {
  use?: string;
  text?: string;
  line?: string[];
  city?: string;
  district?: string;
  state?: string;
  postalCode?: string;
  country?: string;
  [key: string]: unknown;
}

export interface FhirPractitioner {
  resourceType: "Practitioner";
  id?: string;
  meta?: { versionId?: string; [key: string]: unknown };
  name?: { use?: string; text?: string; prefix?: string[]; given?: string[]; family?: string }[];
  identifier?: { system?: string; value?: string; type?: { text?: string } }[];
  qualification?: { code: { text?: string; [key: string]: unknown }; [key: string]: unknown }[];
  [key: string]: unknown;
}

export interface FhirHoursOfOperation {
  daysOfWeek?: string[];
  allDay?: boolean;
  openingTime?: string;
  closingTime?: string;
}

export interface FhirLocation {
  resourceType: "Location";
  id?: string;
  meta?: { versionId?: string; [key: string]: unknown };
  name?: string;
  hoursOfOperation?: FhirHoursOfOperation[];
  availabilityExceptions?: string;
  [key: string]: unknown;
}

/** The clinic's own resources, loaded together in one request (visit-queries.ts). */
export interface ClinicProfile {
  organization: FhirOrganization;
  doctor: FhirPractitioner | null;
  location: FhirLocation | null;
}

export type SocialPlatform =
  "Instagram" | "Facebook" | "YouTube" | "X" | "LinkedIn" | "WhatsApp" | "Google Maps";

const PLATFORM_HOSTS: [RegExp, SocialPlatform][] = [
  [/(^|\.)instagram\.com$/, "Instagram"],
  [/(^|\.)(facebook\.com|fb\.com|fb\.me)$/, "Facebook"],
  [/(^|\.)(youtube\.com|youtu\.be)$/, "YouTube"],
  [/(^|\.)(x\.com|twitter\.com)$/, "X"],
  [/(^|\.)linkedin\.com$/, "LinkedIn"],
  [/(^|\.)(whatsapp\.com|wa\.me)$/, "WhatsApp"],
  [/^(maps\.google\.[a-z.]+|maps\.app\.goo\.gl)$/, "Google Maps"],
];

/** The platform a social link belongs to, from its host; null for any other site. */
export function platformOf(url: string): SocialPlatform | null {
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return null;
  }
  const host = parsed.hostname.toLowerCase();
  if (/(^|\.)google\.[a-z.]+$/.test(host) && parsed.pathname.startsWith("/maps")) {
    return "Google Maps";
  }
  if (host === "goo.gl" && parsed.pathname.startsWith("/maps")) return "Google Maps";
  return PLATFORM_HOSTS.find(([re]) => re.test(host))?.[1] ?? null;
}

/** What a link is called on screen: its platform, or the bare host for any other site. */
export function linkLabel(url: string): string {
  const platform = platformOf(url);
  if (platform) return platform;
  try {
    return new URL(url).hostname.replace(/^www\./, "");
  } catch {
    return url;
  }
}

/** A link as printed: host and path, without https:// or a trailing slash. */
export function printLink(url: string): string {
  try {
    const u = new URL(url);
    const path = `${u.pathname}${u.search}`.replace(/\/$/, "");
    return `${u.hostname.replace(/^www\./, "")}${path}`;
  } catch {
    return url;
  }
}

/** Null when the link is fine; otherwise why not. Only full https:// URLs, ≤ 200 characters. */
export function checkLink(value: string): string | null {
  const v = value.trim();
  if (!v) return null;
  if (v.length > LINK_MAX) return `Keep the link to ${LINK_MAX} characters or fewer.`;
  if (!/^https:\/\//i.test(v)) return "Enter the full link, starting with https://";
  try {
    const u = new URL(v);
    if (u.protocol !== "https:" || !u.hostname.includes(".") || u.username || u.password) {
      return "Enter the full link, starting with https://";
    }
  } catch {
    return "That doesn't look like a link.";
  }
  return null;
}

export interface Letterhead {
  name: string;
  shortName: string;
  tagline: string;
  addressLines: string[];
  city: string;
  postalCode: string;
  state: string;
  phone: string;
  email: string;
  website: string;
  /** Up to four https:// links, in order. */
  social: string[];
  doctorName: string;
  qualifications: string[];
  registration: string;
}

const telecom = (org: FhirOrganization) => (org["telecom"] as ContactPoint[] | undefined) ?? [];

function practitionerName(p: FhirPractitioner | null): string {
  const n = p?.name?.find((x) => x.use === "official") ?? p?.name?.[0];
  if (!n) return "";
  if (n.text) return n.text;
  return [...(n.prefix ?? []), ...(n.given ?? []), n.family ?? ""].filter(Boolean).join(" ");
}

/** The letterhead as stored; missing parts read as empty. */
export function readLetterhead(profile: ClinicProfile | null | undefined): Letterhead {
  const org = profile?.organization;
  const address = (org?.["address"] as Address[] | undefined)?.[0];
  const tel = org ? telecom(org) : [];
  const urls = tel
    .filter((t) => t.system === "url" && t.value)
    .sort((a, b) => (a.rank ?? 1) - (b.rank ?? 1));
  const website = urls.find((t) => (t.rank ?? 1) <= 1)?.value ?? "";
  const doctor = profile?.doctor ?? null;
  return {
    name: (org?.["name"] as string | undefined) ?? "",
    shortName: (org?.["alias"] as string[] | undefined)?.[0] ?? "",
    tagline:
      (org?.extension?.find((e) => e.url === TAGLINE_URL)?.["valueString"] as string | undefined) ??
      "",
    addressLines: address?.line ?? (address?.text && !address.city ? [address.text] : []),
    city: address?.city ?? "",
    postalCode: address?.postalCode ?? "",
    state: address?.state ?? "",
    phone: tel.find((t) => t.system === "phone")?.value ?? "",
    email: tel.find((t) => t.system === "email")?.value ?? "",
    website,
    social: urls
      .filter((t) => (t.rank ?? 1) >= 2)
      .map((t) => t.value!)
      .slice(0, SOCIAL_MAX),
    doctorName: practitionerName(doctor),
    qualifications: (doctor?.qualification ?? []).map((q) => q.code.text ?? "").filter(Boolean),
    registration: doctor?.identifier?.find((i) => i.system === REGISTRATION_SYSTEM)?.value ?? "",
  };
}

/** "7, Kolam Street (demo), White Town, Puducherry 605001". */
export function addressLine(l: Pick<Letterhead, "addressLines" | "city" | "postalCode">): string {
  const place = [l.city, l.postalCode].filter(Boolean).join(" ");
  return [...l.addressLines, place].filter(Boolean).join(", ");
}

/** "Dr. Anu Darshini, MBBS, MD (General Medicine)". */
export function doctorLine(l: Pick<Letterhead, "doctorName" | "qualifications">): string {
  return [l.doctorName, ...l.qualifications].filter(Boolean).join(", ");
}

/** Under the signature (spec 12 A4): "MBBS, MD (General Medicine) · Reg. No. DEMO-0001". */
export function credentialsLine(l: Pick<Letterhead, "qualifications" | "registration">): string {
  return [
    l.qualifications.filter(Boolean).join(", "),
    l.registration ? `Reg. No. ${l.registration}` : "",
  ]
    .filter(Boolean)
    .join(" · ");
}

export type LetterheadErrors = Partial<Record<keyof Letterhead | `social.${number}`, string>>;

/** Field errors for the Settings form; empty when it can be saved. */
export function checkLetterhead(l: Letterhead): LetterheadErrors {
  const errors: LetterheadErrors = {};
  if (!l.name.trim()) errors.name = "Enter the clinic's name.";
  if (l.tagline.trim().length > TAGLINE_MAX) {
    errors.tagline = `Keep the tagline to ${TAGLINE_MAX} characters or fewer.`;
  }
  if (l.email.trim() && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(l.email.trim())) {
    errors.email = "Enter an email like name@example.com.";
  }
  if (l.phone.trim() && !/^\+?[\d\s-]{6,20}$/.test(l.phone.trim())) {
    errors.phone = "Enter digits, spaces or dashes only.";
  }
  if (l.postalCode.trim() && !/^\d{6}$/.test(l.postalCode.trim())) {
    errors.postalCode = "A PIN code has six digits.";
  }
  const web = checkLink(l.website);
  if (web) errors.website = web;
  l.social.forEach((s, i) => {
    const e = checkLink(s);
    if (e) errors[`social.${i}`] = e;
  });
  if (l.social.filter((s) => s.trim()).length > SOCIAL_MAX) {
    errors.social = `Up to ${SOCIAL_MAX} links.`;
  }
  return errors;
}

/** The Organization with this letterhead; every other field and extension is kept. */
export function withLetterhead(org: FhirOrganization, l: Letterhead): FhirOrganization {
  const {
    alias: _alias,
    address: oldAddress,
    telecom: oldTelecom,
    extension: oldExtension,
    ...rest
  } = org;
  const keptTelecom = ((oldTelecom as ContactPoint[] | undefined) ?? []).filter(
    (t) => t.system !== "phone" && t.system !== "email" && t.system !== "url",
  );
  const links = [l.website, ...l.social].map((s) => s.trim());
  const contact: ContactPoint[] = [
    ...keptTelecom,
    ...(l.phone.trim() ? [{ system: "phone", value: l.phone.trim(), use: "work" }] : []),
    ...(l.email.trim() ? [{ system: "email", value: l.email.trim(), use: "work" }] : []),
    ...(links[0] ? [{ system: "url", value: links[0], rank: 1 }] : []),
    ...links
      .slice(1)
      .filter(Boolean)
      .slice(0, SOCIAL_MAX)
      .map((value, i) => ({ system: "url", value, rank: i + 2 })),
  ];
  const lines = l.addressLines.map((s) => s.trim()).filter(Boolean);
  const old = (oldAddress as Address[] | undefined)?.[0];
  // The old free-text address gives way to the structured parts.
  const { text: _text, ...oldParts } = old ?? {};
  const address: Record<string, unknown> = {
    ...oldParts,
    use: "work",
    line: lines.length ? lines : undefined,
    city: l.city.trim() || undefined,
    postalCode: l.postalCode.trim() || undefined,
    state: l.state.trim() || undefined,
    country: old?.country ?? "IN",
  };
  const cleanAddress = Object.fromEntries(
    Object.entries(address).filter(([, v]) => v !== undefined),
  ) as Address;
  const extension = [
    ...(oldExtension ?? []).filter((e) => e.url !== TAGLINE_URL),
    ...(l.tagline.trim() ? [{ url: TAGLINE_URL, valueString: l.tagline.trim() }] : []),
  ];
  return {
    ...rest,
    resourceType: "Organization",
    name: l.name.trim(),
    ...(l.shortName.trim() ? { alias: [l.shortName.trim()] } : {}),
    ...(contact.length ? { telecom: contact } : {}),
    address: [cleanAddress],
    ...(extension.length ? { extension } : {}),
  };
}

/** The doctor's Practitioner with these qualifications (in order) and registration number. */
export function withDoctorDetails(
  p: FhirPractitioner,
  l: Pick<Letterhead, "qualifications" | "registration">,
): FhirPractitioner {
  const quals = l.qualifications.map((q) => q.trim()).filter(Boolean);
  const reg = l.registration.trim();
  const identifier = [
    ...(p.identifier ?? []).filter((i) => i.system !== REGISTRATION_SYSTEM),
    ...(reg
      ? [{ system: REGISTRATION_SYSTEM, value: reg, type: { text: REGISTRATION_TYPE } }]
      : []),
  ];
  const { qualification: _q, ...rest } = p;
  return {
    ...rest,
    identifier,
    ...(quals.length ? { qualification: quals.map((text) => ({ code: { text } })) } : {}),
  };
}

// --- Opening hours ----------------------------------------------------------------------------

/** Mon–Sat 09:00–13:00 and 17:00–20:00, Sunday 09:00–13:00: the seeded default (spec 12). */
export const DEFAULT_HOURS: OpeningHours = (() => {
  const both = [
    { start: "09:00", end: "13:00" },
    { start: "17:00", end: "20:00" },
  ];
  return {
    mon: both,
    tue: both,
    wed: both,
    thu: both,
    fri: both,
    sat: both,
    sun: [both[0]!],
  };
})();

const toFhirTime = (hhmm: string) => `${hhmm}:00`;
const fromFhirTime = (t: string | undefined) => (t ?? "").slice(0, 5);

/**
 * The clinic's week from Location.hoursOfOperation; null when the Location has none (then
 * clinic-time's SESSIONS apply). An allDay entry reads as 00:00–23:59.
 */
export function readHours(location: FhirLocation | null | undefined): OpeningHours | null {
  const entries = location?.hoursOfOperation;
  if (!entries?.length) return null;
  const week = Object.fromEntries(WEEKDAYS_FHIR.map((d) => [d, [] as Session[]])) as OpeningHours;
  for (const e of entries) {
    const start = e.allDay ? "00:00" : fromFhirTime(e.openingTime);
    const end = e.allDay ? "23:59" : fromFhirTime(e.closingTime);
    if (!(hhmmMinutes(start) < hhmmMinutes(end))) continue;
    for (const day of e.daysOfWeek ?? []) {
      if ((WEEKDAYS_FHIR as readonly string[]).includes(day)) {
        week[day as Weekday].push({ start, end });
      }
    }
  }
  for (const d of WEEKDAYS_FHIR) {
    week[d].sort((a, b) => hhmmMinutes(a.start) - hhmmMinutes(b.start));
  }
  return week;
}

/**
 * Location.hoursOfOperation for a week: one entry per distinct session, listing every day that
 * has it (Mon–Sat 09:00–13:00 is one entry, not six).
 */
export function toHoursOfOperation(hours: OpeningHours): FhirHoursOfOperation[] {
  const bySession = new Map<string, Weekday[]>();
  for (const day of WEEKDAYS_FHIR) {
    for (const s of hours[day]) {
      const key = `${s.start}-${s.end}`;
      bySession.set(key, [...(bySession.get(key) ?? []), day]);
    }
  }
  return [...bySession.entries()]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([key, days]) => {
      const [start, end] = key.split("-") as [string, string];
      return { daysOfWeek: days, openingTime: toFhirTime(start), closingTime: toFhirTime(end) };
    });
}

/** Errors per weekday: sessions on 15-minute steps, start before end, two at most, no overlap. */
export function checkHours(hours: OpeningHours): Partial<Record<Weekday, string>> {
  const errors: Partial<Record<Weekday, string>> = {};
  for (const day of WEEKDAYS_FHIR) {
    const sessions = hours[day];
    if (sessions.length > 2) {
      errors[day] = "Two sessions at most.";
      continue;
    }
    let prevEnd = -1;
    for (const s of sessions) {
      const a = hhmmMinutes(s.start);
      const b = hhmmMinutes(s.end);
      if (Number.isNaN(a) || Number.isNaN(b) || a % 15 || b % 15) {
        errors[day] = "Use times on the quarter hour.";
      } else if (a >= b) {
        errors[day] = "Each session must end after it starts.";
      } else if (a < prevEnd) {
        errors[day] = "The second session must start after the first ends.";
      }
      prevEnd = b;
    }
  }
  return errors;
}

/** The Location with these hours and "also closed" line; everything else kept. */
export function withHours(
  location: FhirLocation,
  hours: OpeningHours,
  alsoClosed: string,
): FhirLocation {
  const { availabilityExceptions: _a, hoursOfOperation: _h, ...rest } = location;
  const entries = toHoursOfOperation(hours);
  return {
    ...rest,
    ...(entries.length ? { hoursOfOperation: entries } : {}),
    ...(alsoClosed.trim() ? { availabilityExceptions: alsoClosed.trim() } : {}),
  };
}

const SHORT_DAY: Record<Weekday, string> = {
  mon: "Mon",
  tue: "Tue",
  wed: "Wed",
  thu: "Thu",
  fri: "Fri",
  sat: "Sat",
  sun: "Sun",
};

/** "9", "1", "9:30" — a 12-hour clock without am/pm, for the compact line. */
function shortTime(hhmm: string): string {
  const m = hhmmMinutes(hhmm);
  const h = Math.floor(m / 60) % 12 || 12;
  const min = m % 60;
  return min ? `${h}:${String(min).padStart(2, "0")}` : String(h);
}

/** "Mon–Sat 9–1, 5–8 · Sun closed": consecutive days with the same sessions are grouped. */
export function hoursLine(hours: OpeningHours): string {
  const sig = (d: Weekday) =>
    hours[d].length
      ? hours[d].map((s) => `${shortTime(s.start)}–${shortTime(s.end)}`).join(", ")
      : "closed";
  const groups: { from: Weekday; to: Weekday; text: string }[] = [];
  for (const d of WEEKDAYS_FHIR) {
    const text = sig(d);
    const last = groups[groups.length - 1];
    if (last && last.text === text) last.to = d;
    else groups.push({ from: d, to: d, text });
  }
  return groups
    .map((g) => `${SHORT_DAY[g.from]}${g.from === g.to ? "" : `–${SHORT_DAY[g.to]}`} ${g.text}`)
    .join(" · ");
}

// --- Saving -----------------------------------------------------------------------------------

/** JSON with object keys sorted and undefined dropped: the server may return keys in any order. */
function canonical(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonical).join(",")}]`;
  if (value && typeof value === "object") {
    return `{${Object.keys(value)
      .filter((k) => (value as Record<string, unknown>)[k] !== undefined)
      .sort()
      .map((k) => `${JSON.stringify(k)}:${canonical((value as Record<string, unknown>)[k])}`)
      .join(",")}}`;
  }
  return JSON.stringify(value);
}

/** True when two versions of a resource say the same thing (key order and meta ignored). */
export function sameResource(a: object, b: object): boolean {
  const { meta: _a, ...restA } = a as { meta?: unknown };
  const { meta: _b, ...restB } = b as { meta?: unknown };
  return canonical(restA) === canonical(restB);
}

interface PutEntry {
  fullUrl: string;
  resource: { resourceType: string; id?: string; meta?: { versionId?: string } };
  request: { method: "PUT"; url: string; ifMatch?: string };
}

/**
 * One transaction that saves the changed clinic resources, each a PUT with ifMatch on the version
 * that was loaded, so a change made elsewhere meanwhile fails the whole save (409).
 */
export function buildClinicSaveTransaction(
  changed: { resourceType: string; id?: string; meta?: { versionId?: string } }[],
): { resourceType: "Bundle"; type: "transaction"; entry: PutEntry[] } {
  return {
    resourceType: "Bundle",
    type: "transaction",
    entry: changed.map((r) => {
      if (!r.id) throw new Error(`The clinic's ${r.resourceType} has no id.`);
      const version = r.meta?.versionId;
      return {
        fullUrl: `${r.resourceType}/${r.id}`,
        resource: r,
        request: {
          method: "PUT",
          url: `${r.resourceType}/${r.id}`,
          ...(version ? { ifMatch: `W/"${version}"` } : {}),
        },
      };
    }),
  };
}

// --- Clinic images: payment QR and letterhead banner (spec 07 C, D) -----------------------------

export const PAYMENT_QR_URL = `${BASE}payment-qr`;
export const LETTERHEAD_BANNER_URL = `${BASE}letterhead-banner`;
export type ClinicImageExtension = typeof PAYMENT_QR_URL | typeof LETTERHEAD_BANNER_URL;

/** A stored clinic image: the Organization extension's valueAttachment. */
export interface ClinicImage {
  /** "Binary/<id>". */
  url: string;
  contentType: string;
  title: string;
  /** When it was uploaded (FHIR dateTime); shown as "last changed" for the QR. */
  creation: string;
}

/** The image an extension points at; null when absent or not a plain Binary reference. */
export function readClinicImage(
  org: FhirOrganization | null | undefined,
  extUrl: ClinicImageExtension,
): ClinicImage | null {
  const att = org?.extension?.find((e) => e.url === extUrl)?.["valueAttachment"] as
    Partial<ClinicImage> | undefined;
  if (!att?.url || !/^Binary\/[A-Za-z0-9\-.]{1,64}$/.test(att.url)) return null;
  return {
    url: att.url,
    contentType: att.contentType ?? "",
    title: att.title ?? "",
    creation: att.creation ?? "",
  };
}

type TxEntry = {
  fullUrl?: string;
  resource?: Record<string, unknown>;
  request: { method: "POST" | "PUT" | "DELETE"; url: string; ifMatch?: string };
};

function orgPut(org: FhirOrganization): TxEntry {
  if (!org.id) throw new Error("The clinic's Organization has no id.");
  const version = org.meta?.versionId;
  return {
    fullUrl: `Organization/${org.id}`,
    resource: org as Record<string, unknown>,
    request: {
      method: "PUT",
      url: `Organization/${org.id}`,
      ...(version ? { ifMatch: `W/"${version}"` } : {}),
    },
  };
}

/**
 * Upload (or replace) a clinic image in ONE transaction: POST the Binary (urn:uuid placeholder,
 * which the server resolves inside the attachment url too), PUT the Organization with the
 * extension and ifMatch, and DELETE the Binary it replaces. Other extensions are kept.
 */
export function buildClinicImageTransaction(
  org: FhirOrganization,
  extUrl: ClinicImageExtension,
  image: { contentType: string; base64: string; title: string },
  now: string,
  placeholder: string,
) {
  const old = readClinicImage(org, extUrl);
  const binaryUrl = `urn:uuid:${placeholder}`;
  const extension = [
    ...(org.extension ?? []).filter((e) => e.url !== extUrl),
    {
      url: extUrl,
      valueAttachment: {
        contentType: image.contentType,
        url: binaryUrl,
        title: image.title,
        creation: now,
      },
    },
  ];
  const entry: TxEntry[] = [
    {
      fullUrl: binaryUrl,
      resource: { resourceType: "Binary", contentType: image.contentType, data: image.base64 },
      request: { method: "POST", url: "Binary" },
    },
    orgPut({ ...org, extension }),
    ...(old ? [{ request: { method: "DELETE" as const, url: old.url } }] : []),
  ];
  return { resourceType: "Bundle" as const, type: "transaction" as const, entry };
}

/** Remove a clinic image in ONE transaction: PUT the Organization without it, DELETE the Binary. */
export function buildRemoveClinicImageTransaction(
  org: FhirOrganization,
  extUrl: ClinicImageExtension,
) {
  const old = readClinicImage(org, extUrl);
  const { extension: exts, ...rest } = org;
  const kept = (exts ?? []).filter((e) => e.url !== extUrl);
  const entry: TxEntry[] = [
    orgPut({ ...rest, ...(kept.length ? { extension: kept } : {}) } as FhirOrganization),
    ...(old ? [{ request: { method: "DELETE" as const, url: old.url } }] : []),
  ];
  return { resourceType: "Bundle" as const, type: "transaction" as const, entry };
}

// ---------------------------------------------------------------------------------------------
// The doctor's signature image (spec 08 F): a restricted Binary on the doctor's Practitioner

/** Practitioner extension: valueAttachment → the signature image ("Binary/<id>"). */
export const SIGNATURE_URL = `${BASE}signature`;

/** The doctor's signature image as stored, or null when none is uploaded. */
export function readSignature(
  practitioner: FhirPractitioner | null | undefined,
): ClinicImage | null {
  const extensions = (practitioner?.["extension"] ?? []) as {
    url?: string;
    valueAttachment?: Partial<ClinicImage>;
  }[];
  const att = extensions.find((e) => e.url === SIGNATURE_URL)?.valueAttachment;
  if (!att?.url || !/^Binary\/[A-Za-z0-9\-.]{1,64}$/.test(att.url)) return null;
  return {
    url: att.url,
    contentType: att.contentType ?? "",
    title: att.title ?? "",
    creation: att.creation ?? "",
  };
}

function practitionerPut(p: FhirPractitioner): TxEntry {
  if (!p.id) throw new Error("The doctor's Practitioner has no id.");
  const version = p.meta?.versionId;
  return {
    fullUrl: `Practitioner/${p.id}`,
    resource: p as Record<string, unknown>,
    request: {
      method: "PUT",
      url: `Practitioner/${p.id}`,
      ...(version ? { ifMatch: `W/"${version}"` } : {}),
    },
  };
}

/**
 * Upload (or replace) the doctor's signature in ONE transaction: POST the Binary marked
 * restricted (`meta.security` R, `securityContext` → the Practitioner) so the proxy never serves
 * it to the front desk, PUT the Practitioner with the extension (ifMatch), DELETE the old Binary.
 */
export function buildSignatureTransaction(
  practitioner: FhirPractitioner,
  image: { contentType: string; base64: string },
  now: string,
  placeholder: string,
) {
  if (!practitioner.id) throw new Error("The doctor's Practitioner has no id.");
  const old = readSignature(practitioner);
  const binaryUrl = `urn:uuid:${placeholder}`;
  const extensions = (practitioner["extension"] ?? []) as { url?: string }[];
  const entry: TxEntry[] = [
    {
      fullUrl: binaryUrl,
      resource: {
        resourceType: "Binary",
        meta: {
          security: [
            {
              system: "http://terminology.hl7.org/CodeSystem/v3-Confidentiality",
              code: "R",
              display: "restricted",
            },
          ],
        },
        securityContext: { reference: `Practitioner/${practitioner.id}` },
        contentType: image.contentType,
        data: image.base64,
      },
      request: { method: "POST", url: "Binary" },
    },
    practitionerPut({
      ...practitioner,
      extension: [
        ...extensions.filter((e) => e.url !== SIGNATURE_URL),
        {
          url: SIGNATURE_URL,
          valueAttachment: {
            contentType: image.contentType,
            url: binaryUrl,
            title: "Signature",
            creation: now,
          },
        },
      ],
    }),
    ...(old ? [{ request: { method: "DELETE" as const, url: old.url } }] : []),
  ];
  return { resourceType: "Bundle" as const, type: "transaction" as const, entry };
}

/** Remove the doctor's signature in ONE transaction: PUT the Practitioner without it, DELETE the Binary. */
export function buildRemoveSignatureTransaction(practitioner: FhirPractitioner) {
  const old = readSignature(practitioner);
  const { extension, ...rest } = practitioner;
  const kept = ((extension ?? []) as { url?: string }[]).filter((e) => e.url !== SIGNATURE_URL);
  const entry: TxEntry[] = [
    practitionerPut({ ...rest, ...(kept.length ? { extension: kept } : {}) } as FhirPractitioner),
    ...(old ? [{ request: { method: "DELETE" as const, url: old.url } }] : []),
  ];
  return { resourceType: "Bundle" as const, type: "transaction" as const, entry };
}

const MONTHS_SHORT = [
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

/** "20 Nov, 4:10 pm" (clinic time) for the QR's "last changed" line; "" when unknown. */
export function lastChangedText(creation: string): string {
  const d = parseInstant(creation);
  if (!d) return "";
  const [, m, day] = clinicDate(d).split("-").map(Number) as [number, number, number];
  return `${day} ${MONTHS_SHORT[m - 1]}, ${formatClinicTime(d)}`;
}
