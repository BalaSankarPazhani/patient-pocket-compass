/**
 * The server's view of sign-in (spec 08 A): the secrets from env, and the session on a request.
 * Fails closed: when SESSION_SECRET or either password is missing, nobody is signed in and the
 * proxy answers 503. Never import this from browser code.
 */
import { clinicNowFrom, parseDemoClockStart } from "./clinic-time";
import { jsonResponse } from "./fhir-server";
import {
  ROLE_PEOPLE,
  SESSION_TTL_SECONDS,
  SIGNED_OUT_TTL_SECONDS,
  authenticate,
  clearSessionCookie,
  isSameOrigin,
  newSession,
  readCookie,
  readCookieClock,
  sessionCookie,
  signSession,
  signSignedOut,
  verifySession,
  type SessionPayload,
  type SessionRole,
} from "./session";

export interface AuthConfig {
  sessionSecret: string;
  passwords: Record<SessionRole, string>;
  /** DEMO_SHOW_PASSWORDS=true: the login page shows both passwords (judges). */
  showPasswords: boolean;
  /**
   * DEMO_CLOCK_START ("11:00"): a browser's clinic clock starts there on its first sign-in of the
   * clinic day and keeps running across sign-out and sign-in (spec 12 0.1, spec 13, D-048a).
   */
  demoClockStart: string | null;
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
    demoClockStart: parseDemoClockStart(process.env["DEMO_CLOCK_START"]),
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

/**
 * "Now in the clinic" for a request's session: its demo clock when it has one, real time
 * otherwise. Session expiry, token expiry and caches stay on real time.
 */
export function sessionClinicNow(session: SessionPayload | null, real: Date = new Date()): Date {
  return clinicNowFrom(session?.clock, real);
}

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
  // The browser's earlier anchor, from its session or signed-out cookie (one cookie, spec 13).
  const previous = config.demoClockStart
    ? await readCookieClock(readCookie(request.headers.get("cookie")), config.sessionSecret)
    : null;
  const session = newSession(role, new Date(), config.demoClockStart, previous);
  const token = await signSession(session, config.sessionSecret);
  return jsonResponse(
    200,
    {
      role,
      name: ROLE_PEOPLE[role].name,
      clock: session.clock ?? null,
      // Demo mode, as GET /api/session says it: "Show me" right after signing in (spec 12 A7).
      demo: config.showPasswords,
    },
    { "set-cookie": sessionCookie(token, request.url, SESSION_TTL_SECONDS) },
  );
}

/**
 * DELETE /api/session: signs out with one Set-Cookie. With a demo clock the session becomes a
 * signed-out cookie carrying only the anchor (no role), so a sign-in here later today continues
 * the clock; otherwise the cookie is cleared.
 */
export async function signOutResponse(request: Request, config: AuthConfig): Promise<Response> {
  if (!isSameOrigin(request)) return jsonResponse(403, { error: "Cross-site request refused" });
  const clock = config.demoClockStart
    ? await readCookieClock(readCookie(request.headers.get("cookie")), config.sessionSecret)
    : null;
  const cookie = clock
    ? sessionCookie(
        await signSignedOut(clock, config.sessionSecret),
        request.url,
        SIGNED_OUT_TTL_SECONDS,
      )
    : clearSessionCookie(request.url);
  return jsonResponse(200, { signedOut: true }, { "set-cookie": cookie });
}
