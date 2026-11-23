import { createFileRoute } from "@tanstack/react-router";

import { notThisPersonResponse } from "@/lib/consent-server";

// Spec 10 D2: the found records aren't this patient's — stop, and log it.
export const Route = createFileRoute("/api/network/not-this-person")({
  server: {
    handlers: {
      POST: ({ request }) => notThisPersonResponse(request),
    },
  },
});
