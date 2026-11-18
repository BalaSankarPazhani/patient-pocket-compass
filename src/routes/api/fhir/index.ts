import { createFileRoute } from "@tanstack/react-router";

import { proxyFhirRequest } from "@/lib/fhir-proxy";

// Base-URL requests (e.g. paging links like /api/fhir?_getpages=…) go to the FHIR server root.
export const Route = createFileRoute("/api/fhir/")({
  server: {
    handlers: {
      GET: ({ request }) => proxyFhirRequest(request, ""),
      POST: ({ request }) => proxyFhirRequest(request, ""),
    },
  },
});
