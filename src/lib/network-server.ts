/**
 * The network endpoints on the server (spec 10 A3): discover a patient's records at other
 * facilities by the ABHA the patient gives, with the server's token. Every call is audited.
 * Never import this from browser code.
 */
import {
  NOT_CONFIGURED,
  isSameOrigin,
  readAuthConfig,
  requestSession,
  sessionClinicNow,
  sleep,
} from "./auth-server";
import { toClinicIso } from "./clinic-time";
import { FhirServerError, fhirServerJson, jsonResponse, readFhirConfig } from "./fhir-server";
import type { FhirServerConfig } from "./fhir-server";
import {
  buildDiscoverBatch,
  buildNetworkAuditEvent,
  findNetworkPatient,
  toProfile,
  type NetworkAuditSubtype,
  type NetworkProfile,
} from "./network";
import type { SessionPayload, SessionRole } from "./session";

/** Every discover answers after at least this long, found or not (spec 10 A3). */
export const DISCOVER_MIN_MS = 300;

export const NOT_FOUND_MESSAGE = "No records found for this ABHA";

const LOCAL_ID = /^[A-Za-z0-9\-.]{1,64}$/;

/** The network patient's minimal profile, or null when the ABHA isn't in the network. */
export async function discover(
  config: FhirServerConfig,
  abha: string,
): Promise<{ id: string; profile: NetworkProfile } | null> {
  const match = findNetworkPatient(abha);
  if (!match) return null;
  const response = await fhirServerJson<Parameters<typeof toProfile>[0]>(config, "", {
    method: "POST",
    body: buildDiscoverBatch(match.id),
  });
  const profile = toProfile(response);
  return profile ? { id: match.id, profile } : null;
}

/** Writes one network AuditEvent; a failure is logged, never shown (the action itself stands). */
export async function writeNetworkAudit(
  config: FhirServerConfig,
  input: { subtype: NetworkAuditSubtype; session: SessionPayload } & Partial<
    Omit<Parameters<typeof buildNetworkAuditEvent>[0], "role" | "now">
  >,
): Promise<void> {
  const { session, ...event } = input;
  try {
    await fhirServerJson(config, "AuditEvent", {
      method: "POST",
      // `recorded` is clinic time: the session's demo clock when it has one (spec 12 0.1).
      body: buildNetworkAuditEvent({
        ...event,
        role: session.role,
        now: toClinicIso(sessionClinicNow(session)),
      }),
    });
  } catch (error) {
    console.error("network audit:", error instanceof Error ? error.message : "failed");
  }
}

/** The checks every network/consent endpoint starts with. Returns the session or a Response. */
export async function requireSession(
  request: Request,
  opts: { write: boolean },
): Promise<{ session: SessionPayload; config: FhirServerConfig } | Response> {
  const auth = readAuthConfig();
  if (!auth) return jsonResponse(503, { error: NOT_CONFIGURED });
  const session = await requestSession(request, auth);
  if (!session) return jsonResponse(401, { error: "Sign in to use the clinic's records." });
  if (opts.write && !isSameOrigin(request)) {
    return jsonResponse(403, { error: "Cross-site request refused." });
  }
  const fhir = readFhirConfig();
  if (!fhir.ok) return jsonResponse(500, { error: fhir.message });
  return { session, config: fhir.config };
}

/** A small JSON body (≤ 8 KB), or {} when missing or unreadable. */
export async function readJsonBody(request: Request): Promise<Record<string, unknown>> {
  try {
    const text = await request.text();
    if (text.length > 8192) return {};
    const parsed = JSON.parse(text) as unknown;
    return parsed && typeof parsed === "object" ? (parsed as Record<string, unknown>) : {};
  } catch {
    return {};
  }
}

/**
 * POST /api/network/discover, both roles: `{ abha, patientId? }` → `{ profile }` or 404
 * "No records found for this ABHA". Never answers in under DISCOVER_MIN_MS.
 */
export async function discoverResponse(
  request: Request,
  minMs = DISCOVER_MIN_MS,
): Promise<Response> {
  const ready = await requireSession(request, { write: true });
  if (ready instanceof Response) return ready;
  const { session, config } = ready;
  const body = await readJsonBody(request);
  const abha = typeof body["abha"] === "string" ? body["abha"] : "";
  const patientId =
    typeof body["patientId"] === "string" && LOCAL_ID.test(body["patientId"])
      ? body["patientId"]
      : null;
  const floor = sleep(minMs);
  try {
    const found = abha ? await discover(config, abha) : null;
    await writeNetworkAudit(config, {
      subtype: "discover",
      session,
      outcome: found ? "0" : "4",
      outcomeDesc: found ? "Records found" : "No records found",
      entities: patientId ? [{ reference: `Patient/${patientId}` }] : [],
    });
    await floor;
    return found
      ? jsonResponse(200, { profile: found.profile })
      : jsonResponse(404, { error: NOT_FOUND_MESSAGE });
  } catch (error) {
    console.error("discover:", error instanceof Error ? error.message : "failed");
    await floor;
    const status = error instanceof FhirServerError && error.status < 500 ? error.status : 502;
    return jsonResponse(status, { error: "Couldn't reach the health network. Try again." });
  }
}
