/**
 * The server's view of sign-in (spec 08 A): the secrets from env, and the session on a request.
 * Fails closed: when SESSION_SECRET or either password is missing, nobody is signed in and the
 * proxy answers 503. Never import this from browser code.
 */
import { jsonResponse } from "./fhir-server";
import {
  ROLE_PEOPLE,
  SESSION_TTL_SECONDS,
  authenticate,
  isSameOrigin,
  newSession,
  readCookie,
  sessionCookie,
  signSession,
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

/** A failed sign-in waits this long before answering (slows guessing, spec 08 A2). */
export const SIGN_IN_FAILURE_DELAY_MS = 500;

/** The one answer to every failed sign-in: unknown user and wrong password look the same. */
export const SIGN_IN_FAILED = "Wrong username or password";

/**
 * POST /api/session (spec 08b): { username, password } → the account's role in a signed
 * session cookie. An unknown username and a wrong password get the same 401, after the same
 * delay, with the same digest work done.
 */
export async function signInResponse(
  request: Request,
  config: AuthConfig,
  failureDelayMs = SIGN_IN_FAILURE_DELAY_MS,
): Promise<Response> {
  if (!isSameOrigin(request)) return jsonResponse(403, { error: "Cross-site request refused" });
  let input: { username?: unknown; password?: unknown } = {};
  try {
    const text = await request.text();
    if (text.length <= 4096) input = (JSON.parse(text) as typeof input | null) ?? {};
  } catch {
    input = {};
  }
  const role = await authenticate(input.username, input.password, config.passwords);
  if (!role) {
    await sleep(failureDelayMs);
    return jsonResponse(401, { error: SIGN_IN_FAILED });
  }
  const token = await signSession(newSession(role), config.sessionSecret);
  return jsonResponse(
    200,
    { role, name: ROLE_PEOPLE[role].name },
    { "set-cookie": sessionCookie(token, request.url, SESSION_TTL_SECONDS) },
  );
}
