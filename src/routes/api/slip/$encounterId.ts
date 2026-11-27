import { createFileRoute } from "@tanstack/react-router";

import { NOT_CONFIGURED, readAuthConfig, requestSession } from "@/lib/auth-server";
import { FhirServerError, fhirServerJson, jsonResponse, readFhirConfig } from "@/lib/fhir-server";
import {
  ENCOUNTER_ID,
  OLDER_SLIP_MESSAGE,
  UNFINISHED_SLIP_MESSAGE,
  firstEncounterId,
  latestFinishedSearch,
  patientIdOf,
} from "@/lib/slip";
import { buildSlip, loadVisit, nowIso } from "@/lib/slip-server";

/**
 * The prescription slip of one finished visit (spec 08 D), built with the server's token: the
 * front desk can't read diagnoses or medicines through the proxy, so this is the one door to them,
 * and it opens only for the slip. The doctor may open any finished visit; the front desk only the
 * patient's latest finished one, whatever its date. With `?print=1` (the print page) the opening
 * is recorded as an AuditEvent and every opening after the first is labelled a reprint (D4). The
 * signature block appears only when the latest signature matches the content now (E3).
 */
export const Route = createFileRoute("/api/slip/$encounterId")({
  server: {
    handlers: {
      GET: async ({ request, params }) => {
        const auth = readAuthConfig();
        if (!auth) return jsonResponse(503, { error: NOT_CONFIGURED });
        const session = await requestSession(request, auth);
        if (!session) return jsonResponse(401, { error: "Sign in to use the clinic's records." });
        const encounterId = params.encounterId;
        if (!ENCOUNTER_ID.test(encounterId))
          return jsonResponse(400, { error: "Invalid visit id." });
        const fhir = readFhirConfig();
        if (!fhir.ok) return jsonResponse(500, { error: fhir.message });
        const print = new URL(request.url).searchParams.get("print") === "1";
        const now = nowIso(session);

        try {
          const visit = await loadVisit(
            fhir.config,
            encounterId,
            print ? { countPrintsBefore: now } : {},
          );
          if (!visit) return jsonResponse(404, { error: "There's no visit with this id." });
          if (visit.record.encounter.status !== "finished") {
            return jsonResponse(409, { error: UNFINISHED_SLIP_MESSAGE });
          }
          if (session.role !== "doctor") {
            const patientId = patientIdOf(visit.record);
            const latest = patientId
              ? firstEncounterId(await fhirServerJson(fhir.config, latestFinishedSearch(patientId)))
              : null;
            if (latest !== encounterId) return jsonResponse(403, { error: OLDER_SLIP_MESSAGE });
          }
          return jsonResponse(
            200,
            await buildSlip(fhir.config, visit, session.role, { print, now }),
          );
        } catch (error) {
          console.error("slip:", error instanceof Error ? error.message : "failed");
          const status = error instanceof FhirServerError ? error.status : 502;
          return jsonResponse(status >= 500 ? 502 : status, {
            error: "Couldn't load this visit from the FHIR server.",
          });
        }
      },
    },
  },
});
