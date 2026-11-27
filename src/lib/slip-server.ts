/**
 * The prescription slip, its signature and its audit trail, on the server (spec 08 D, E, F4, G).
 * Reads and writes FHIR with the server's token. Never import this from browser code.
 */
import { readSignature, type FhirPractitioner } from "./clinic-settings";
import { buildVisitRecordBatch } from "./fhir-client";
import { FhirServerError, fhirServerJson, type FhirServerConfig } from "./fhir-server";
import {
  RX_CODE_LENGTH,
  RX_CODE_MAX_LENGTH,
  buildSignatureProvenance,
  buildSlipAuditEvent,
  clinicStamp,
  formatRxCode,
  provenanceHmac,
  provenanceId,
  reprintLabel,
  rxCode,
  signatureState,
  signatureTargets,
  slipCanonical,
  type FhirProvenance,
} from "./rx-signature";
import { sessionClinicNow } from "./auth-server";
import { constantTimeEqual, hmacSha256, type SessionPayload, type SessionRole } from "./session";
import { toSlipRecord } from "./slip";
import { toClinicIso } from "./clinic-time";
import { toVisitRecord, type SlipSignature, type VisitRecord } from "./visit-record";
import { ID_SYSTEM } from "./visits";

type AnyResource = { resourceType?: string; id?: string; [key: string]: unknown };
type SearchBundle = { total?: number; entry?: { resource?: AnyResource }[] };

const resources = (b: SearchBundle | undefined) =>
  (b?.entry ?? []).flatMap((e) => (e.resource ? [e.resource] : []));

export interface LoadedVisit {
  record: VisitRecord;
  /** The visit note's DocumentReference id (a Provenance target). */
  noteId: string | null;
  /** The visit's latest signature Provenance, or null. */
  provenance: FhirProvenance | null;
  doctor: FhirPractitioner | null;
  /** PractitionerRoles by identifier value, and the clinic's Organization. */
  roles: Record<string, AnyResource>;
  organization: AnyResource | null;
  /** Print openings recorded before `now` (only when asked). */
  priorPrints: number | null;
}

/**
 * Everything the slip, signing and verifying need, in ONE batch: the visit record's seven searches,
 * the visit's latest signature Provenance, the doctor's Practitioner, the clinic's two
 * PractitionerRoles with the Organization, and (for a print) the slip openings so far.
 */
export async function loadVisit(
  config: FhirServerConfig,
  encounterId: string,
  opts: { countPrintsBefore?: string } = {},
): Promise<LoadedVisit | null> {
  const id = encodeURIComponent(encounterId);
  const batch = buildVisitRecordBatch(encounterId);
  const extra = [
    `Provenance?target=Encounter/${id}&_sort=-recorded&_count=1`,
    `Practitioner?identifier=${encodeURIComponent(`${ID_SYSTEM}|anu-darshini`)}`,
    `PractitionerRole?identifier=${encodeURIComponent(
      `${ID_SYSTEM}|anu-darshini-doctor,${ID_SYSTEM}|sheikh-rahman-frontdesk`,
    )}&_include=PractitionerRole:organization`,
    ...(opts.countPrintsBefore
      ? [
          `AuditEvent?entity=Encounter/${id}&type=110106&date=lt${encodeURIComponent(
            opts.countPrintsBefore,
          )}&_summary=count`,
        ]
      : []),
  ];
  const response = await fhirServerJson<{
    resourceType?: string;
    entry?: { resource?: SearchBundle; response?: { status?: string } }[];
  }>(config, "", {
    method: "POST",
    body: {
      ...batch,
      entry: [...batch.entry, ...extra.map((url) => ({ request: { method: "GET", url } }))],
    },
  });
  if (response.resourceType !== "Bundle") throw new FhirServerError(502, "No batch response.");
  const bundles = (response.entry ?? []).map((e, i) => {
    const status = Number.parseInt(e.response?.status ?? "200", 10);
    if (status >= 400) throw new FhirServerError(502, `Batch entry ${i + 1} failed (${status}).`);
    return e.resource;
  });
  const record = toVisitRecord(bundles.slice(0, 7).map(resources));
  if (!record) return null;
  const note = resources(bundles[1]).find(
    (r) => r.resourceType === "DocumentReference" && r["status"] !== "entered-in-error",
  );
  const roleResources = resources(bundles[9]);
  const roles: Record<string, AnyResource> = {};
  for (const r of roleResources) {
    if (r.resourceType !== "PractitionerRole") continue;
    const value = (r["identifier"] as { system?: string; value?: string }[] | undefined)?.find(
      (x) => x.system === ID_SYSTEM,
    )?.value;
    if (value) roles[value] = r;
  }
  return {
    record,
    noteId: note?.id ?? null,
    provenance:
      (resources(bundles[7]).find((r) => r.resourceType === "Provenance") as
        FhirProvenance | undefined) ?? null,
    doctor:
      (resources(bundles[8]).find((r) => r.resourceType === "Practitioner") as
        FhirPractitioner | undefined) ?? null,
    roles,
    organization: roleResources.find((r) => r.resourceType === "Organization") ?? null,
    priorPrints: opts.countPrintsBefore ? (bundles[10]?.total ?? 0) : null,
  };
}

export function readSigningSecret(): string | null {
  return process.env["SIGNING_SECRET"]?.trim() || null;
}

export function contentHmac(record: VisitRecord, secret: string): Promise<Uint8Array> {
  return hmacSha256(secret, slipCanonical(record));
}

const doctorRef = (doctor: FhirPractitioner | null) => ({
  reference: doctor?.id ? `Practitioner/${doctor.id}` : "Practitioner/unknown",
  display: "Dr. Anu Darshini",
});

/** The signature image as a data: URL (server token), or null when there is none. */
async function signatureImage(
  config: FhirServerConfig,
  doctor: FhirPractitioner | null,
): Promise<string | null> {
  const image = readSignature(doctor);
  if (!image) return null;
  try {
    const binary = await fhirServerJson<{ contentType?: string; data?: string }>(config, image.url);
    const type = binary.contentType ?? "";
    if (!binary.data || !["image/png", "image/jpeg", "image/webp"].includes(type)) return null;
    return `data:${type};base64,${binary.data}`;
  } catch {
    return null;
  }
}

/** The slip's signature block: the image only when the latest signature matches (E3, F4). */
export async function slipSignature(
  config: FhirServerConfig,
  visit: LoadedVisit,
  secret: string | null,
): Promise<SlipSignature> {
  if (!secret || !visit.provenance) return { state: "unsigned" };
  const state = signatureState(visit.provenance, await contentHmac(visit.record, secret));
  if (state !== "signed") return { state };
  const code = (visit.provenance.id ?? "").replace(/^rx-/, "");
  return {
    state: "signed",
    code: formatRxCode(code),
    signedAt: clinicStamp(visit.provenance.signature?.[0]?.when ?? visit.provenance.recorded),
    by: "Dr. Anu Darshini",
    image: await signatureImage(config, visit.doctor),
  };
}

/**
 * Records one opening of the slip for printing (D4) and returns the reprint label when it isn't
 * the first.
 */
export async function recordPrint(
  config: FhirServerConfig,
  visit: LoadedVisit,
  role: SessionRole,
  now: string,
): Promise<string | null> {
  const roleKey = role === "doctor" ? "anu-darshini-doctor" : "sheikh-rahman-frontdesk";
  const pr = visit.roles[roleKey];
  const org = visit.organization;
  await fhirServerJson(config, "AuditEvent", {
    method: "POST",
    body: buildSlipAuditEvent({
      encounterId: visit.record.encounter.id,
      role,
      agent: pr?.id
        ? {
            reference: `PractitionerRole/${pr.id}`,
            display: role === "doctor" ? "Dr. Anu Darshini" : "Mr. Sheikh Rahman",
          }
        : { reference: "PractitionerRole/unknown" },
      organization: org?.id
        ? { reference: `Organization/${org.id}`, display: String(org["name"] ?? "") }
        : undefined,
      now,
    }),
  });
  return (visit.priorPrints ?? 0) > 0 ? reprintLabel(now, role) : null;
}

/** The slip as the endpoint returns it. */
export async function buildSlip(
  config: FhirServerConfig,
  visit: LoadedVisit,
  role: SessionRole,
  opts: { print: boolean; now: string },
): Promise<VisitRecord> {
  const [signature, reprint] = await Promise.all([
    slipSignature(config, visit, readSigningSecret()),
    opts.print ? recordPrint(config, visit, role, opts.now) : Promise.resolve(null),
  ]);
  return { ...toSlipRecord(visit.record), signature, reprint };
}

/** Clinic time for the request's session (its demo clock when it has one, spec 12 0.1). */
export const nowIso = (session: SessionPayload | null) => toClinicIso(sessionClinicNow(session));

/**
 * Signs the visit's prescription (E2): a Provenance `rx-<code>` with the HMAC. The same unchanged
 * content signed again returns the code it already has; a collision (another visit's signature
 * under the same code) extends the code by two characters.
 */
export async function signVisit(
  config: FhirServerConfig,
  visit: LoadedVisit,
  secret: string,
  now: string,
): Promise<{ code: string; signedAt: string; created: boolean }> {
  const hmac = await contentHmac(visit.record, secret);
  if (visit.provenance && signatureState(visit.provenance, hmac) === "signed") {
    const code = (visit.provenance.id ?? "").replace(/^rx-/, "");
    return {
      code: formatRxCode(code),
      signedAt: clinicStamp(visit.provenance.signature?.[0]?.when ?? visit.provenance.recorded),
      created: false,
    };
  }
  for (let length = RX_CODE_LENGTH; length <= RX_CODE_MAX_LENGTH; length += 2) {
    const code = rxCode(hmac, length);
    let existing: FhirProvenance | null = null;
    try {
      existing = await fhirServerJson<FhirProvenance>(config, `Provenance/${provenanceId(code)}`);
    } catch (error) {
      if (!(error instanceof FhirServerError) || (error.status !== 404 && error.status !== 410)) {
        throw error;
      }
    }
    const same = existing ? provenanceHmac(existing) : null;
    if (existing && !(same && constantTimeEqual(same, hmac))) continue; // another signature
    // Free, or this very content signed before and changed since: (re)write it as the latest.
    await fhirServerJson(config, `Provenance/${provenanceId(code)}`, {
      method: "PUT",
      body: buildSignatureProvenance({
        code,
        hmac,
        targets: signatureTargets(visit.record, visit.noteId),
        doctor: doctorRef(visit.doctor),
        now,
      }),
    });
    return { code: formatRxCode(code), signedAt: clinicStamp(now), created: true };
  }
  throw new FhirServerError(409, "Couldn't find a free verification code.");
}
