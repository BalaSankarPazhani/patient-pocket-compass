/**
 * The server's view of sign-in (spec 08 A): the secrets from env, and the session on a request.
 * Fails closed: when SESSION_SECRET or either password is missing, nobody is signed in and the
 * proxy answers 503. Never import this from browser code.
 */
import {
  isSameOrigin,
  readCookie,
  verifySession,
  type SessionPayload,
  type SessionRole,
} from "./session";

export interface AuthConfig {
  sessionSecret: string;
  passwords: Record<SessionRole, string>;
  /** DEMO_SHOW_PASSWORDS=true: the login page shows both passwords (judges). */
  showPasswords: boolean;
}

/** Null when sign-in isn't configured on this server. */
export function readAuthConfig(): AuthConfig | null {
  const sessionSecret = process.env["SESSION_SECRET"]?.trim() ?? "";
  const doctor = process.env["DOCTOR_PASSWORD"] ?? "";
  const frontdesk = process.env["FRONTDESK_PASSWORD"] ?? "";
  if (!sessionSecret || !doctor || !frontdesk) return null;
  return {
    sessionSecret,
    passwords: { doctor, frontdesk },
    showPasswords: process.env["DEMO_SHOW_PASSWORDS"]?.trim().toLowerCase() === "true",
  };
}

export const NOT_CONFIGURED = "Sign-in is not configured on this server — ask the administrator";

/** The request's valid session, or null. */
export async function requestSession(
  request: Request,
  config: AuthConfig,
): Promise<SessionPayload | null> {
  return verifySession(readCookie(request.headers.get("cookie")), config.sessionSecret);
}

export { isSameOrigin };

export const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));
