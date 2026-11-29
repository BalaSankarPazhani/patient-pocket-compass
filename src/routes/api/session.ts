import { createFileRoute } from "@tanstack/react-router";

import {
  NOT_CONFIGURED,
  isSameOrigin,
  readAuthConfig,
  requestSession,
  signInResponse,
  signOutResponse,
} from "@/lib/auth-server";
import { jsonResponse } from "@/lib/fhir-server";
import { ROLE_PEOPLE, clearSessionCookie } from "@/lib/session";

/**
 * Sign in (POST { username, password }, src/lib/auth-server.ts), who am I (GET) and sign out
 * (DELETE). The session is an HttpOnly cookie signed with SESSION_SECRET (src/lib/session.ts).
 */
export const Route = createFileRoute("/api/session")({
  server: {
    handlers: {
      GET: async ({ request }) => {
        const config = readAuthConfig();
        if (!config) return jsonResponse(503, { error: NOT_CONFIGURED });
        const session = await requestSession(request, config);
        if (!session) return jsonResponse(401, { error: "Not signed in" });
        return jsonResponse(200, {
          role: session.role,
          name: ROLE_PEOPLE[session.role].name,
          exp: session.exp,
          clock: session.clock ?? null,
          // Demo mode (DEMO_SHOW_PASSWORDS=true): the "Show me" videos (spec 12 A7).
          demo: config.showPasswords,
        });
      },
      POST: async ({ request }) => {
        const config = readAuthConfig();
        if (!config) return jsonResponse(503, { error: NOT_CONFIGURED });
        return signInResponse(request, config);
      },
      DELETE: async ({ request }) => {
        const config = readAuthConfig();
        if (!config) {
          if (!isSameOrigin(request))
            return jsonResponse(403, { error: "Cross-site request refused" });
          return jsonResponse(
            200,
            { signedOut: true },
            { "set-cookie": clearSessionCookie(request.url) },
          );
        }
        // One Set-Cookie: the cleared session, or (demo clock) the anchor alone (D-048a).
        return signOutResponse(request, config);
      },
    },
  },
});
