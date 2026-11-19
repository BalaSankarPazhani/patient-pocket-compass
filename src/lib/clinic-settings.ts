/**
 * Clinic settings (spec 05 E), stored as extensions on the clinic's Organization. Privacy by
 * default: Phoenix records no payments unless the clinic chooses to. Pure functions, tested
 * beside this file.
 */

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
