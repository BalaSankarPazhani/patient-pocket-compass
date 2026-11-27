/** Server half of shell.ts (spec 12 B3). Never import this from browser code. */
import { getRequest } from "@tanstack/react-start/server";

import { readAuthConfig, requestSession } from "./auth-server";
import { clinicLine } from "./clinic-line-server";
import { ROLE_PEOPLE } from "./session";
import type { ShellInfo } from "./shell";

/** The clinic line may not hold up the page: after this, the header fills it in itself. */
const CLINIC_WAIT_MS = 600;

export async function readShell(): Promise<ShellInfo> {
  const request = getRequest();
  const auth = readAuthConfig();
  const session = auth ? await requestSession(request, auth) : null;
  const clinic = await Promise.race([
    clinicLine(),
    new Promise<null>((resolve) => setTimeout(() => resolve(null), CLINIC_WAIT_MS)),
  ]);
  return {
    session:
      session && auth
        ? {
            role: session.role,
            name: ROLE_PEOPLE[session.role].name,
            exp: session.exp,
            clock: session.clock ?? null,
            demo: auth.showPasswords,
          }
        : null,
    clinic,
  };
}
