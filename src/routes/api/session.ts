import { createFileRoute } from "@tanstack/react-router";

import {
  NOT_CONFIGURED,
  isSameOrigin,
  readAuthConfig,
  requestSession,
  sleep,
} from "@/lib/auth-server";
import { jsonResponse } from "@/lib/fhir-server";
import {
  ROLE_PEOPLE,
  SESSION_TTL_SECONDS,
  clearSessionCookie,
  isSessionRole,
  newSession,
  passwordMatches,
  sessionCookie,
  signSession,
} from "@/lib/session";

/** A failed sign-in waits this long before answering (slows guessing, spec 08 A2). */
const FAILURE_DELAY_MS = 500;

/**
 * Sign in (POST { role, password }), who am I (GET) and sign out (DELETE). The session is an
 * HttpOnly cookie signed with SESSION_SECRET (src/lib/session.ts).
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
        });
      },
      POST: async ({ request }) => {
        const config = readAuthConfig();
        if (!config) return jsonResponse(503, { error: NOT_CONFIGURED });
        if (!isSameOrigin(request))
          return jsonResponse(403, { error: "Cross-site request refused" });
        let input: { role?: unknown; password?: unknown } = {};
        try {
          const text = await request.text();
          if (text.length <= 4096) input = JSON.parse(text) as typeof input;
        } catch {
          input = {};
        }
        const role = isSessionRole(input.role) ? input.role : null;
        const password = typeof input.password === "string" ? input.password : "";
        // Always compare (with an impossible password for an unknown role), so timing is the same.
        const ok = await passwordMatches(password, role ? config.passwords[role] : "");
        if (!role || !ok) {
          await sleep(FAILURE_DELAY_MS);
          return jsonResponse(401, { error: "Wrong password" });
        }
        const token = await signSession(newSession(role), config.sessionSecret);
        return jsonResponse(
          200,
          { role, name: ROLE_PEOPLE[role].name },
          { "set-cookie": sessionCookie(token, request.url, SESSION_TTL_SECONDS) },
        );
      },
      DELETE: ({ request }) => {
        if (!isSameOrigin(request))
          return jsonResponse(403, { error: "Cross-site request refused" });
        return jsonResponse(
          200,
          { signedOut: true },
          { "set-cookie": clearSessionCookie(request.url) },
        );
      },
    },
  },
});
