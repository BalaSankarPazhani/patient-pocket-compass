import { createFileRoute } from "@tanstack/react-router";

import { proxyFhirRequest } from "@/lib/fhir-proxy";

// Proxies /api/fhir/<path>?<query> to the FHIR server with the Authorization header added.
export const Route = createFileRoute("/api/fhir/$")({
  server: {
    handlers: {
      GET: ({ request, params }) => proxyFhirRequest(request, params._splat),
      POST: ({ request, params }) => proxyFhirRequest(request, params._splat),
      PUT: ({ request, params }) => proxyFhirRequest(request, params._splat),
      DELETE: ({ request, params }) => proxyFhirRequest(request, params._splat),
    },
  },
});
