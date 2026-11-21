import { createFileRoute } from "@tanstack/react-router";

import { readAuthConfig } from "@/lib/auth-server";
import { readFhirConfig, fhirServerJson, jsonResponse } from "@/lib/fhir-server";
import { loginClinic, type LoginInfo } from "@/lib/login";
import { demoAccounts } from "@/lib/session";
import { ID_SYSTEM } from "@/lib/visits";

/** The clinic line changes rarely (Settings); one lookup per isolate per 5 minutes. */
const CLINIC_TTL_MS = 5 * 60_000;
let cachedClinic: { at: number; value: LoginInfo["clinic"] } | null = null;

async function clinicLine(): Promise<LoginInfo["clinic"]> {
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

/**
 * What the login page may show before anyone signs in (spec 08 A1): the clinic's name and
 * letterhead line, whether sign-in is configured, and — only with DEMO_SHOW_PASSWORDS=true —
 * the two demo accounts (name, username, password). Nothing else.
 */
export const Route = createFileRoute("/api/login-info")({
  server: {
    handlers: {
      GET: async () => {
        const auth = readAuthConfig();
        const info: LoginInfo = {
          configured: Boolean(auth),
          clinic: await clinicLine(),
          demoAccounts: auth?.showPasswords ? demoAccounts(auth.passwords) : null,
        };
        return jsonResponse(200, info);
      },
    },
  },
});
