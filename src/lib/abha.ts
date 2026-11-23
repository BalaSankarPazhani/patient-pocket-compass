/**
 * Demo ABHA formats (spec 10 D): what the desk may type as a patient's ABHA address or number.
 * Browser-safe and pure — the network's index (which ABHA belongs to whom) lives only on the
 * server (src/lib/network.ts).
 *
 * Demo formats only: an address ends in ABDM's sandbox suffix `@sbx`; a number is 14 digits
 * starting 91-0000- (not a real range). Real-looking `@abdm` addresses are refused.
 */

/** Never the real ABDM system URI: this demo identifier is Phoenix's own. */
export const ABHA_SYSTEM = "https://phoenix-clinic.lovable.app/id/abha-demo";

export const ABHA_FORMAT_MESSAGE =
  "Enter an ABHA address like name@sbx, or a 14-digit number starting 91-0000-.";
export const ABHA_REAL_MESSAGE = "Demo: use name@sbx";

const ADDRESS = /^[a-z0-9][a-z0-9._]{2,31}@sbx$/;
const NUMBER_DIGITS = /^910000\d{8}$/;

export type AbhaParse =
  { ok: true; kind: "address" | "number"; value: string } | { ok: false; message: string };

/**
 * The stored form of a typed ABHA: an address lower-cased ("eliseo.nader@sbx"), a number as
 * "91-0000-0000-0001" (spaces and dashes optional when typed).
 */
export function parseAbha(input: string): AbhaParse {
  const text = input.trim().toLowerCase();
  if (text.includes("@")) {
    if (/@abdm$/.test(text)) return { ok: false, message: ABHA_REAL_MESSAGE };
    return ADDRESS.test(text)
      ? { ok: true, kind: "address", value: text }
      : { ok: false, message: ABHA_FORMAT_MESSAGE };
  }
  const digits = text.replace(/[\s-]/g, "");
  if (!/^\d+$/.test(digits) || !NUMBER_DIGITS.test(digits)) {
    return { ok: false, message: ABHA_FORMAT_MESSAGE };
  }
  return {
    ok: true,
    kind: "number",
    value: `${digits.slice(0, 2)}-${digits.slice(2, 6)}-${digits.slice(6, 10)}-${digits.slice(10)}`,
  };
}

/** The patient's demo ABHA (address or number) as stored, or null. */
export function patientAbha(patient: {
  identifier?: { system?: string; value?: string }[];
}): string | null {
  return patient.identifier?.find((i) => i.system === ABHA_SYSTEM)?.value ?? null;
}
