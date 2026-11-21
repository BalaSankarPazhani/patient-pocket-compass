import { createFileRoute } from "@tanstack/react-router";

import { sleep } from "@/lib/auth-server";
import { FhirServerError, fhirServerJson, jsonResponse, readFhirConfig } from "@/lib/fhir-server";
import {
  clinicStamp,
  initials,
  parseRxCode,
  provenanceHmac,
  provenanceId,
  type FhirProvenance,
  type VerifyAnswer,
} from "@/lib/rx-signature";
import { constantTimeEqual } from "@/lib/session";
import { contentHmac, loadVisit, readSigningSecret } from "@/lib/slip-server";

/** Every lookup answers no sooner than this, found or not (spec 08 G4). */
const ANSWER_AFTER_MS = 300;

async function lookup(input: string | null): Promise<VerifyAnswer> {
  const code = parseRxCode(input);
  const secret = readSigningSecret();
  const fhir = readFhirConfig();
  if (!code || !secret || !fhir.ok) return { result: "unknown" };
  let provenance: FhirProvenance;
  try {
    provenance = await fhirServerJson<FhirProvenance>(
      fhir.config,
      `Provenance/${provenanceId(code)}`,
    );
  } catch (error) {
    if (error instanceof FhirServerError && (error.status === 404 || error.status === 410)) {
      return { result: "unknown" };
    }
    throw error;
  }
  const encounterId = /^Encounter\/([A-Za-z0-9\-.]{1,64})$/.exec(
    provenance.target?.find((t) => t.reference?.startsWith("Encounter/"))?.reference ?? "",
  )?.[1];
  const signed = provenanceHmac(provenance);
  if (!encounterId || !signed) return { result: "unknown" };
  const visit = await loadVisit(fhir.config, encounterId);
  if (!visit) return { result: "changed" };
  const now = await contentHmac(visit.record, secret);
  if (!constantTimeEqual(signed, now)) return { result: "changed" };
  const when = provenance.signature?.[0]?.when ?? provenance.recorded;
  return {
    result: "valid",
    issued: clinicStamp(when).replace(/ \d{1,2}:\d{2} [ap]m$/, ""),
    doctor: provenance.agent?.[0]?.who?.display ?? "the clinic's doctor",
    clinic: String(visit.organization?.["name"] ?? "the clinic"),
    patient: initials(visit.record.patient?.name?.[0]),
    medicines: visit.record.medicines.length,
  };
}

/**
 * Public check of a printed prescription's code (spec 08 G): valid, changed after signing, or
 * unknown — never anything clinical (no medicine names, no diagnosis, no ids; initials only).
 */
export const Route = createFileRoute("/api/verify")({
  server: {
    handlers: {
      GET: async ({ request }) => {
        const started = Date.now();
        let answer: VerifyAnswer;
        let status = 200;
        try {
          answer = await lookup(new URL(request.url).searchParams.get("code"));
        } catch (error) {
          console.error("verify:", error instanceof Error ? error.message : "failed");
          answer = { result: "unknown" };
          status = 502;
        }
        await sleep(Math.max(0, ANSWER_AFTER_MS - (Date.now() - started)));
        return jsonResponse(
          status,
          status === 200 ? answer : { error: "Couldn't check the code. Try again." },
          {
            "x-robots-tag": "noindex",
          },
        );
      },
    },
  },
});
