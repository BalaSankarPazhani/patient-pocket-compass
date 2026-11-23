import { createFileRoute } from "@tanstack/react-router";

import { sharedResponse } from "@/lib/consent-server";

// Spec 10 F1: the doctor's "From other facilities" — re-checks the Consent and filters on the server.
export const Route = createFileRoute("/api/shared/$patientId")({
  server: {
    handlers: {
      GET: ({ request, params }) => sharedResponse(request, params.patientId),
    },
  },
});
