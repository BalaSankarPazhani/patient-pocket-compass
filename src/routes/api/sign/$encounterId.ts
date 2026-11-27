import { createFileRoute } from "@tanstack/react-router";

import { NOT_CONFIGURED, isSameOrigin, readAuthConfig, requestSession } from "@/lib/auth-server";
import { FhirServerError, jsonResponse, readFhirConfig } from "@/lib/fhir-server";
import { ENCOUNTER_ID, UNFINISHED_SLIP_MESSAGE } from "@/lib/slip";
import { loadVisit, nowIso, readSigningSecret, signVisit } from "@/lib/slip-server";

/**
 * Signs a finished visit's prescription (spec 08 E2): doctor only. Writes a Provenance whose id
 * is the verification code; the same unchanged content signed again returns the same code.
 */
export const Route = createFileRoute("/api/sign/$encounterId")({
  server: {
    handlers: {
      POST: async ({ request, params }) => {
        const auth = readAuthConfig();
        if (!auth) return jsonResponse(503, { error: NOT_CONFIGURED });
        const session = await requestSession(request, auth);
        if (!session) return jsonResponse(401, { error: "Sign in to use the clinic's records." });
        if (!isSameOrigin(request))
          return jsonResponse(403, { error: "Cross-site request refused." });
        if (session.role !== "doctor") {
          return jsonResponse(403, { error: "Only the doctor signs prescriptions." });
        }
        const secret = readSigningSecret();
        if (!secret) {
          return jsonResponse(503, { error: "Signing is not configured on this server." });
        }
        const encounterId = params.encounterId;
        if (!ENCOUNTER_ID.test(encounterId))
          return jsonResponse(400, { error: "Invalid visit id." });
        const fhir = readFhirConfig();
        if (!fhir.ok) return jsonResponse(500, { error: fhir.message });
        try {
          const visit = await loadVisit(fhir.config, encounterId);
          if (!visit) return jsonResponse(404, { error: "There's no visit with this id." });
          if (visit.record.encounter.status !== "finished") {
            return jsonResponse(409, { error: UNFINISHED_SLIP_MESSAGE });
          }
          const signed = await signVisit(fhir.config, visit, secret, nowIso(session));
          return jsonResponse(signed.created ? 201 : 200, signed);
        } catch (error) {
          console.error("sign:", error instanceof Error ? error.message : "failed");
          const status = error instanceof FhirServerError ? error.status : 502;
          return jsonResponse(status >= 500 ? 502 : status, {
            error: "Couldn't sign the prescription. Try again.",
          });
        }
      },
    },
  },
});
