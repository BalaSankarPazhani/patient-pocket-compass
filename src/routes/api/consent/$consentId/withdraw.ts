import { createFileRoute } from "@tanstack/react-router";

import { withdrawConsentResponse } from "@/lib/consent-server";

// Spec 10 G1: withdraw sharing (desk or doctor). The link stays; the access ends now.
export const Route = createFileRoute("/api/consent/$consentId/withdraw")({
  server: {
    handlers: {
      POST: ({ request, params }) => withdrawConsentResponse(request, params.consentId),
    },
  },
});
