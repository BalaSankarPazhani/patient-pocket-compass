import { createFileRoute } from "@tanstack/react-router";

import { otpResponse } from "@/lib/consent-server";

// Spec 10 D3: the demo OTP — start (the code for the patient view) and verify. Both roles.
export const Route = createFileRoute("/api/network/otp")({
  server: {
    handlers: {
      POST: ({ request }) => otpResponse(request),
    },
  },
});
