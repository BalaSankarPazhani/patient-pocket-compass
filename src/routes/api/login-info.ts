import { createFileRoute } from "@tanstack/react-router";

import { readAuthConfig } from "@/lib/auth-server";
import { clinicLine } from "@/lib/clinic-line-server";
import { jsonResponse } from "@/lib/fhir-server";
import type { LoginInfo } from "@/lib/login";
import { demoAccounts } from "@/lib/session";

/**
 * What the login page may show before anyone signs in (spec 08 A1): the clinic's name and
 * letterhead line, whether sign-in is configured, and — only with DEMO_SHOW_PASSWORDS=true —
 * the two demo accounts (name, username, password). Nothing else.
 */
export const Route = createFileRoute("/api/login-info")({
  server: {
    handlers: {
      GET: async () => {
        const auth = readAuthConfig();
        const info: LoginInfo = {
          configured: Boolean(auth),
          clinic: await clinicLine(),
          demoAccounts: auth?.showPasswords ? demoAccounts(auth.passwords) : null,
        };
        return jsonResponse(200, info);
      },
    },
  },
});
