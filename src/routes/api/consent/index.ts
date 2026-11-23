import { createFileRoute } from "@tanstack/react-router";

import { consentStatusResponse, recordConsentResponse } from "@/lib/consent-server";

// Spec 10 E2, E3, G: is sharing in force (GET ?patient=), and record the patient's decision (POST).
export const Route = createFileRoute("/api/consent/")({
  server: {
    handlers: {
      GET: ({ request }) => consentStatusResponse(request),
      POST: ({ request }) => recordConsentResponse(request),
    },
  },
});
