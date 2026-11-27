/**
 * The clinic's name line (name, letterhead line, city) for pages rendered before the browser has
 * fetched anything: the login page (/api/login-info) and the app shell's first render (spec 12
 * B3). Server only: reads FHIR with the server's token.
 */
import { fhirServerJson, readFhirConfig } from "./fhir-server";
import { loginClinic, type LoginInfo } from "./login";
import { ID_SYSTEM } from "./visits";

/** The clinic line changes rarely (Settings); one lookup per isolate per 5 minutes. */
const CLINIC_TTL_MS = 5 * 60_000;
let cachedClinic: { at: number; value: LoginInfo["clinic"] } | null = null;

export async function clinicLine(): Promise<LoginInfo["clinic"]> {
  if (cachedClinic && Date.now() - cachedClinic.at < CLINIC_TTL_MS) return cachedClinic.value;
  const fhir = readFhirConfig();
  if (!fhir.ok) return null;
  try {
    const params = new URLSearchParams({
      identifier: `${ID_SYSTEM}|anu-darshini-doctor`,
      _include: "PractitionerRole:organization",
    });
    const bundle = await fhirServerJson<{ entry?: { resource?: unknown }[] }>(
      fhir.config,
      `PractitionerRole?${params.toString()}`,
    );
    const value = loginClinic((bundle.entry ?? []).map((e) => e.resource));
    cachedClinic = { at: Date.now(), value };
    return value;
  } catch {
    return null;
  }
}
