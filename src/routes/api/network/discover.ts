import { createFileRoute } from "@tanstack/react-router";

import { discoverResponse } from "@/lib/network-server";

// Spec 10 A3: does this ABHA have records at other facilities? Both roles; audited.
export const Route = createFileRoute("/api/network/discover")({
  server: {
    handlers: {
      POST: ({ request }) => discoverResponse(request),
    },
  },
});
