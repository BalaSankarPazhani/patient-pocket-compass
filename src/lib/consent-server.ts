/**
 * The consent endpoints on the server (spec 10 D3, E2, E3, F1, G, D-046): the demo OTP, recording
 * or declining the patient's consent, withdrawing it, its status, and the doctor's shared view.
 * All FHIR access uses the server's token; the proxy keeps refusing direct Consent writes and
 * every read of a network patient. Never import this from browser code.
 */
import { patientAbha } from "./abha";
import { readAuthConfig, sessionClinicNow } from "./auth-server";
import { toClinicIso } from "./clinic-time";
import {
  RELATIONSHIPS,
  buildConsent,
  consentInForce,
  detailChanges,
  formatConsentUntil,
  linkAndCopy,
  linkedNetworkRef,
  parseChoice,
  readConsent,
  type ConsentChoice,
  type ConsentTerms,
} from "./consent";
import {
  FhirServerError,
  fhirServerJson,
  jsonResponse,
  type FhirServerConfig,
} from "./fhir-server";
import {
  NETWORK_FACILITY,
  findNetworkPatient,
  isNetworkPatient,
  networkIdOfReference,
  sensitiveCodes,
} from "./network";
import { readJsonBody, requireSession, writeNetworkAudit } from "./network-server";
import { AUDIT_SUBTYPE_SYSTEM } from "./network";
import {
  LINK_PROOF_TTL_SECONDS,
  OTP_TRIES,
  OTP_TTL_SECONDS,
  cleanCode,
  codeDigest,
  newChallengeId,
  newOtpCode,
  signNetworkToken,
  verifyNetworkToken,
} from "./network-token";
import { buildSharedBatch, pickConsent, toSharedGroups, type SharedGroup } from "./shared-records";
import { ID_SYSTEM } from "./visits";

const LOCAL_ID = /^[A-Za-z0-9\-.]{1,64}$/;
const CLINIC_ORG_SEARCH = `Organization?identifier=${encodeURIComponent(`${ID_SYSTEM}|swasthya-clinic`)}&_elements=name`;

type AnyResource = { resourceType?: string; id?: string; [key: string]: unknown };
type Bundle = { entry?: { resource?: AnyResource & { entry?: { resource?: AnyResource }[] } }[] };

const resourcesOf = (b: AnyResource | undefined) =>
  ((b as { entry?: { resource?: AnyResource }[] } | undefined)?.entry ?? []).flatMap((e) =>
    e.resource ? [e.resource] : [],
  );

const fail = (status: number, error: string) => jsonResponse(status, { error });

function serverFailure(error: unknown, what: string): Response {
  console.error(`${what}:`, error instanceof Error ? error.message : "failed");
  const status = error instanceof FhirServerError ? error.status : 502;
  if (status === 409 || status === 412) {
    return fail(409, "The patient's record changed meanwhile. Reload the page and try again.");
  }
  return fail(502, "Couldn't reach the clinic's records. Try again.");
}

/** A local (never a network) Patient, read with the server's token; null when there's none. */
async function readLocalPatient(
  config: FhirServerConfig,
  id: unknown,
): Promise<AnyResource | null> {
  if (typeof id !== "string" || !LOCAL_ID.test(id) || isNetworkPatient(id)) return null;
  try {
    const p = await fhirServerJson<AnyResource>(config, `Patient/${id}`);
    return p.resourceType === "Patient" ? p : null;
  } catch (error) {
    if (error instanceof FhirServerError && (error.status === 404 || error.status === 410)) {
      return null;
    }
    throw error;
  }
}

const signingSecret = () => readAuthConfig()?.sessionSecret ?? "";

// ---------------------------------------------------------------------------------------------
// The demo OTP (spec 10 D3)

/**
 * POST /api/network/otp `{ action: "start", patientId }` → `{ challenge, code, expiresAt }`. The
 * patient must be a local patient whose saved ABHA is in the network. The code goes to the patient
 * view (counter screen) only; the staff screen never renders it. Never sent by SMS.
 *
 * `{ action: "verify", challenge, code }` → `{ proof }` (the ABHA is the patient's), 400 wrong
 * code (`triesLeft`), 410 expired, 429 after 3 wrong codes — start again.
 */
export async function otpResponse(request: Request): Promise<Response> {
  const ready = await requireSession(request, { write: true });
  if (ready instanceof Response) return ready;
  const { session, config } = ready;
  const secret = signingSecret();
  if (!secret) return fail(503, "Sign-in is not configured on this server.");
  const body = await readJsonBody(request);
  // Clinic time (the OTP's expiry shows on the counter screen, which runs on the same clock).
  const now = sessionClinicNow(session);

  if (body["action"] === "start") {
    try {
      const patient = await readLocalPatient(config, body["patientId"]);
      if (!patient?.id) return fail(404, "There's no such patient in the clinic's register.");
      const abha = patientAbha(patient as { identifier?: { system?: string; value?: string }[] });
      if (!abha || !findNetworkPatient(abha)) {
        return fail(404, "No records at other facilities for this ABHA.");
      }
      const code = newOtpCode();
      const c = newChallengeId();
      const exp = Math.floor(now.getTime() / 1000) + OTP_TTL_SECONDS;
      const challenge = await signNetworkToken(
        { k: "otp", c, p: patient.id, a: abha, h: await codeDigest(secret, c, code), exp },
        secret,
      );
      return jsonResponse(200, { challenge, code, expiresAt: new Date(exp * 1000).toISOString() });
    } catch (error) {
      return serverFailure(error, "otp start");
    }
  }

  if (body["action"] === "verify") {
    const check = await verifyNetworkToken(body["challenge"], secret, "otp", now);
    if (!check.ok) {
      return check.expired
        ? fail(410, "The code has expired. Start again.")
        : fail(400, "Start again: this request isn't valid.");
    }
    const { c, p, a, h } = check.payload;
    const code = cleanCode(body["code"]);
    try {
      const wrongSoFar = await countWrongCodes(config, c);
      if (wrongSoFar >= OTP_TRIES) return fail(429, "Wrong code 3 times. Start again.");
      const right = code !== null && (await codeDigest(secret, c, code)) === h;
      await writeNetworkAudit(config, {
        subtype: "otp",
        session,
        outcome: right ? "0" : "4",
        outcomeDesc: right ? "Right code" : "Wrong code",
        entities: [{ reference: `Patient/${p}` }],
        entityName: c,
      });
      if (!right) {
        const left = OTP_TRIES - wrongSoFar - 1;
        return left > 0
          ? jsonResponse(400, {
              error: `That isn't the code. ${left} ${left === 1 ? "try" : "tries"} left.`,
              triesLeft: left,
            })
          : fail(429, "Wrong code 3 times. Start again.");
      }
      const proof = await signNetworkToken(
        { k: "link", p, a, exp: Math.floor(now.getTime() / 1000) + LINK_PROOF_TTL_SECONDS },
        secret,
      );
      // Now the patient has shown the ABHA is theirs: what copying their details would change,
      // old → new (spec 12 A2), so the desk sees it before asking.
      const networkId = findNetworkPatient(a)?.id;
      const [local, network] = await Promise.all([
        readLocalPatient(config, p),
        networkId ? fhirServerJson<AnyResource>(config, `Patient/${networkId}`) : null,
      ]);
      const changes = local && network ? detailChanges(local, network) : [];
      return jsonResponse(200, { proof, changes });
    } catch (error) {
      return serverFailure(error, "otp verify");
    }
  }
  return fail(400, "Unknown action.");
}

/** Wrong codes already entered for a challenge (the OTP AuditEvents, read fresh). */
async function countWrongCodes(config: FhirServerConfig, challengeId: string): Promise<number> {
  const url =
    `AuditEvent?subtype=${encodeURIComponent(`${AUDIT_SUBTYPE_SYSTEM}|otp`)}` +
    `&entity-name=${encodeURIComponent(challengeId)}&outcome=4&_summary=count`;
  const result = await fhirServerJson<{ total?: number }>(config, url, { noCache: true });
  return result.total ?? 0;
}

/** POST /api/network/not-this-person `{ patientId }`: the desk says the found records aren't theirs. */
export async function notThisPersonResponse(request: Request): Promise<Response> {
  const ready = await requireSession(request, { write: true });
  if (ready instanceof Response) return ready;
  const body = await readJsonBody(request);
  const id = typeof body["patientId"] === "string" && LOCAL_ID.test(body["patientId"]);
  await writeNetworkAudit(ready.config, {
    subtype: "not-this-person",
    session: ready.session,
    outcome: "4",
    outcomeDesc: "Not this person: nothing linked",
    entities: id ? [{ reference: `Patient/${body["patientId"] as string}` }] : [],
  });
  return jsonResponse(200, { ok: true });
}

// ---------------------------------------------------------------------------------------------
// Recording the patient's decision (spec 10 E2, E3)

/**
 * POST /api/consent, both roles:
 * - `{ patientId, declined: true }` → only an AuditEvent; `{ declined: true }`.
 * - `{ patientId, proof?, choice }` → ONE transaction: the Consent, a RelatedPerson for a guardian,
 *   the local Patient linked (`seealso`) with the ticked details copied (If-Match), the AuditEvent.
 *   A `proof` (right OTP) is needed unless the patient is already linked ("Ask to share again").
 */
export async function recordConsentResponse(request: Request): Promise<Response> {
  const ready = await requireSession(request, { write: true });
  if (ready instanceof Response) return ready;
  const { session, config } = ready;
  const body = await readJsonBody(request);
  const now = sessionClinicNow(session);
  try {
    const local = await readLocalPatient(config, body["patientId"]);
    if (!local?.id) return fail(404, "There's no such patient in the clinic's register.");
    const localRef = `Patient/${local.id}`;

    if (body["declined"] === true) {
      await writeNetworkAudit(config, {
        subtype: "consent-declined",
        session,
        outcomeDesc: "Patient declined to share",
        entities: [{ reference: localRef }],
      });
      return jsonResponse(200, { declined: true });
    }

    const choice = parseChoice(body["choice"]);
    if (typeof choice === "string") return fail(400, choice);

    // Which network record: proven now by the OTP, or linked before.
    let networkId: string | null = null;
    const secret = signingSecret();
    if (body["proof"] !== undefined) {
      const check = await verifyNetworkToken(body["proof"], secret, "link", now);
      if (!check.ok) {
        return fail(403, check.expired ? "The check has expired. Start again." : "Start again.");
      }
      if (check.payload.p !== local.id) return fail(403, "Start again.");
      networkId = findNetworkPatient(check.payload.a)?.id ?? null;
    } else {
      const linked = linkedNetworkRef(local as Parameters<typeof linkedNetworkRef>[0]);
      networkId = linked ? networkIdOfReference(linked) : null;
    }
    if (!networkId) {
      return fail(403, "The patient must confirm their ABHA first (the code on their phone).");
    }

    const [org, network] = await Promise.all([
      fhirServerJson<Bundle>(config, CLINIC_ORG_SEARCH),
      fhirServerJson<AnyResource>(config, `Patient/${networkId}`),
    ]);
    const organization = resourcesOf(org as AnyResource).find(
      (r) => r.resourceType === "Organization",
    );
    if (!organization?.id) return fail(503, "The clinic's records aren't set up yet.");
    const transaction = buildConsentTransaction({
      choice,
      local,
      network,
      networkId,
      organization: {
        reference: `Organization/${organization.id}`,
        display: String(organization["name"] ?? "Swasthya Clinic"),
      },
      role: session.role,
      now,
    });
    const result = await fhirServerJson<Bundle>(config, "", {
      method: "POST",
      body: transaction.bundle,
    });
    const location = (result as { entry?: { response?: { location?: string } }[] }).entry?.find(
      (e) => e.response?.location?.startsWith("Consent/"),
    )?.response?.location;
    const consentId = location?.split("/")[1] ?? null;
    return jsonResponse(201, { consentId, until: formatConsentUntil(transaction.end) });
  } catch (error) {
    return serverFailure(error, "consent");
  }
}

/** The transaction for an agreed consent (pure; exported for tests). */
export function buildConsentTransaction(input: {
  choice: ConsentChoice;
  local: AnyResource;
  network: AnyResource;
  networkId: string;
  organization: { reference: string; display?: string };
  role: "doctor" | "frontdesk";
  now: Date;
}) {
  const { choice, local, now } = input;
  const localRef = { reference: `Patient/${local.id}` };
  const guardianUrl = "urn:uuid:" + crypto.randomUUID();
  const consentUrl = "urn:uuid:" + crypto.randomUUID();
  const guardian =
    choice.agreedBy.kind === "guardian"
      ? (() => {
          const by = choice.agreedBy;
          const rel = RELATIONSHIPS.find((r) => r.key === by.relationship)!;
          return {
            resourceType: "RelatedPerson" as const,
            active: true,
            patient: localRef,
            relationship: [
              {
                coding: [
                  {
                    system: "http://terminology.hl7.org/CodeSystem/v3-RoleCode",
                    code: rel.code,
                    display: rel.display,
                  },
                ],
                text: rel.label,
              },
            ],
            name: [{ text: by.name }],
          };
        })()
      : null;
  const consent = buildConsent({
    choice,
    patient: localRef,
    performer: guardian ? { reference: guardianUrl, display: guardian.name[0]!.text } : localRef,
    organization: input.organization,
    now,
    denyCodes: sensitiveCodes(),
  });
  const version = (local["meta"] as { versionId?: string } | undefined)?.versionId;
  const linked = linkAndCopy(
    local as Parameters<typeof linkAndCopy>[0],
    input.network as Parameters<typeof linkAndCopy>[1],
    `Patient/${input.networkId}`,
    choice.details,
  );
  const audit = {
    resourceType: "AuditEvent" as const,
    type: {
      system: "http://terminology.hl7.org/CodeSystem/audit-event-type",
      code: "rest",
      display: "RESTful Operation",
    },
    subtype: [
      {
        system: AUDIT_SUBTYPE_SYSTEM,
        code: "consent",
        display: "Patient's consent to share recorded",
      },
    ],
    action: "C",
    recorded: toClinicIso(now),
    outcome: "0",
    outcomeDesc: choice.preset
      ? `Consent recorded (${choice.preset})`
      : "Consent recorded (in detail)",
    agent: [
      {
        type: { text: input.role === "doctor" ? "Doctor" : "Front desk" },
        who:
          input.role === "doctor"
            ? {
                identifier: { system: ID_SYSTEM, value: "anu-darshini-doctor" },
                display: "Dr. Anu Darshini",
              }
            : {
                identifier: { system: ID_SYSTEM, value: "sheikh-rahman-frontdesk" },
                display: "Mr. Sheikh Rahman",
              },
        requestor: true,
      },
    ],
    source: { site: "Phoenix", observer: { display: "Phoenix" } },
    entity: [{ what: localRef }, { what: { reference: consentUrl } }],
  };
  const entry = [
    ...(guardian
      ? [
          {
            fullUrl: guardianUrl,
            resource: guardian,
            request: { method: "POST", url: "RelatedPerson" },
          },
        ]
      : []),
    { fullUrl: consentUrl, resource: consent, request: { method: "POST", url: "Consent" } },
    {
      fullUrl: `Patient/${local.id}`,
      resource: { ...linked, resourceType: "Patient", id: local.id },
      request: {
        method: "PUT",
        url: `Patient/${local.id}`,
        ...(version ? { ifMatch: `W/"${version}"` } : {}),
      },
    },
    { resource: audit, request: { method: "POST", url: "AuditEvent" } },
  ];
  return {
    bundle: { resourceType: "Bundle" as const, type: "transaction" as const, entry },
    /** When the access ends. */
    end: consent.provision.period.end,
  };
}

// ---------------------------------------------------------------------------------------------
// Withdrawal and status (spec 10 G)

/** POST /api/consent/<id>/withdraw, both roles: status inactive, the period ends now. */
export async function withdrawConsentResponse(
  request: Request,
  consentId: string,
): Promise<Response> {
  const ready = await requireSession(request, { write: true });
  if (ready instanceof Response) return ready;
  const { session, config } = ready;
  if (!LOCAL_ID.test(consentId)) return fail(400, "Invalid consent.");
  const now = sessionClinicNow(session);
  try {
    const consent = await fhirServerJson<
      AnyResource & { provision?: { period?: { end?: string } } }
    >(config, `Consent/${consentId}`);
    const terms = readConsent(consent);
    if (consent.resourceType !== "Consent" || !terms.purposeTreat) {
      return fail(404, "There's no such sharing to withdraw.");
    }
    if (terms.status !== "active") return jsonResponse(200, { withdrawn: true, already: true });
    const version = (consent["meta"] as { versionId?: string } | undefined)?.versionId;
    const end = Date.parse(consent.provision?.period?.end ?? "");
    const updated = {
      ...consent,
      status: "inactive",
      provision: {
        ...(consent["provision"] as object),
        period: {
          ...(consent.provision?.period ?? {}),
          end:
            !Number.isNaN(end) && end < now.getTime()
              ? consent.provision!.period!.end
              : toClinicIso(now),
        },
      },
    };
    delete (updated as { meta?: unknown }).meta;
    await fhirServerJson(config, `Consent/${consentId}`, {
      method: "PUT",
      body: updated,
      ...(version ? { ifMatch: `W/"${version}"` } : {}),
    });
    const patientRef = (consent["patient"] as { reference?: string } | undefined)?.reference;
    await writeNetworkAudit(config, {
      subtype: "consent-withdrawn",
      session,
      outcomeDesc: "Sharing withdrawn",
      entities: [
        { reference: `Consent/${consentId}` },
        ...(patientRef ? [{ reference: patientRef }] : []),
      ],
    });
    return jsonResponse(200, { withdrawn: true });
  } catch (error) {
    if (error instanceof FhirServerError && (error.status === 404 || error.status === 410)) {
      return fail(404, "There's no such sharing to withdraw.");
    }
    return serverFailure(error, "withdraw");
  }
}

export interface SharingStatus {
  linked: boolean;
  /** The newest consent in force, else the newest one; null when none. */
  consent: {
    id: string | null;
    inForce: boolean;
    status: string;
    /** "23 Dec 2026": the last day of access (in force) or the day it ended. */
    until: string;
    classes: string[];
  } | null;
}

function statusOf(local: AnyResource, consents: unknown[], now: Date): SharingStatus {
  const linked = Boolean(linkedNetworkRef(local as Parameters<typeof linkedNetworkRef>[0]));
  const picked = pickConsent(consents, now, consentInForce);
  return {
    linked,
    consent: picked
      ? {
          id: picked.terms.id,
          inForce: picked.inForce,
          status: picked.terms.status,
          until: formatConsentUntil(picked.terms.end),
          classes: picked.terms.types,
        }
      : null,
  };
}

const consentSearch = (patientId: string) =>
  `Consent?patient=Patient/${patientId}&_sort=-date&_count=10`;

/** GET /api/consent?patient=<id>, both roles: is the patient linked, and is sharing in force? */
export async function consentStatusResponse(request: Request): Promise<Response> {
  const ready = await requireSession(request, { write: false });
  if (ready instanceof Response) return ready;
  const id = new URL(request.url).searchParams.get("patient");
  if (!id || !LOCAL_ID.test(id) || isNetworkPatient(id)) return fail(400, "Invalid patient.");
  try {
    const batch = await fhirServerJson<Bundle>(ready.config, "", {
      method: "POST",
      body: {
        resourceType: "Bundle",
        type: "batch",
        entry: [
          { request: { method: "GET", url: `Patient/${id}` } },
          { request: { method: "GET", url: consentSearch(id) } },
        ],
      },
    });
    const [patient, consents] = (batch.entry ?? []).map((e) => e.resource);
    if (patient?.resourceType !== "Patient") return fail(404, "There's no such patient.");
    return jsonResponse(
      200,
      statusOf(patient, resourcesOf(consents), sessionClinicNow(ready.session)),
    );
  } catch (error) {
    return serverFailure(error, "consent status");
  }
}

// ---------------------------------------------------------------------------------------------
// The doctor's shared view (spec 10 F1)

export type SharedResponse =
  | { state: "none"; linked: boolean }
  | { state: "ended"; endedOn: string; linked: true }
  | {
      state: "active";
      facility: string;
      until: string;
      consentId: string | null;
      detailsOnly: boolean;
      dataFrom: string | null;
      groups: SharedGroup[];
    };

/**
 * GET /api/shared/<localPatientId>, doctor only. Re-checks the Consent on every call, then reads
 * only what it permits (classes, data period) for the linked network patient and drops denied
 * codes, all on the server. Each call that returns records writes an AuditEvent (purpose TREAT).
 */
export async function sharedResponse(request: Request, patientId: string): Promise<Response> {
  const ready = await requireSession(request, { write: false });
  if (ready instanceof Response) return ready;
  const { session, config } = ready;
  if (session.role !== "doctor") {
    return fail(403, "Records from other facilities are shown to the doctor only.");
  }
  if (!LOCAL_ID.test(patientId) || isNetworkPatient(patientId))
    return fail(400, "Invalid patient.");
  const now = sessionClinicNow(session);
  try {
    const first = await fhirServerJson<Bundle>(config, "", {
      method: "POST",
      body: {
        resourceType: "Bundle",
        type: "batch",
        entry: [
          { request: { method: "GET", url: `Patient/${patientId}` } },
          { request: { method: "GET", url: consentSearch(patientId) } },
        ],
      },
    });
    const [patient, consents] = (first.entry ?? []).map((e) => e.resource);
    if (patient?.resourceType !== "Patient") return fail(404, "There's no such patient.");
    const linkedRef = linkedNetworkRef(patient as Parameters<typeof linkedNetworkRef>[0]);
    const networkId = linkedRef ? networkIdOfReference(linkedRef) : null;
    const picked = pickConsent(resourcesOf(consents), now, consentInForce);
    if (!networkId || !picked) {
      return jsonResponse(200, {
        state: "none",
        linked: Boolean(networkId),
      } satisfies SharedResponse);
    }
    if (!picked.inForce) {
      return jsonResponse(200, {
        state: "ended",
        endedOn: formatConsentUntil(picked.terms.end),
        linked: true,
      } satisfies SharedResponse);
    }
    const terms: ConsentTerms = picked.terms;
    const { classes, bundle } = buildSharedBatch(networkId, terms);
    const answers = classes.length
      ? (
          (await fhirServerJson<Bundle>(config, "", { method: "POST", body: bundle })).entry ?? []
        ).map((e) => e.resource)
      : [];
    await writeNetworkAudit(config, {
      subtype: "shared-read",
      session,
      purposeTreat: true,
      outcomeDesc: "Records from other facilities opened for treatment",
      entities: [
        { reference: `Patient/${patientId}` },
        ...(terms.id ? [{ reference: `Consent/${terms.id}` }] : []),
      ],
    });
    return jsonResponse(200, {
      state: "active",
      facility: NETWORK_FACILITY,
      until: formatConsentUntil(terms.end),
      consentId: terms.id,
      detailsOnly: classes.length === 0,
      dataFrom: terms.dataFrom,
      groups: toSharedGroups(classes, answers, terms),
    } satisfies SharedResponse);
  } catch (error) {
    return serverFailure(error, "shared");
  }
}
