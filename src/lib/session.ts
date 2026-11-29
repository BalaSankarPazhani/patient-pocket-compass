/**
 * Sign-in sessions (spec 08 A). Pure functions on Web Crypto (HMAC-SHA-256), available in the
 * Workers runtime and Node 20; tested beside this file. The server routes read the secrets from
 * env and pass them in — nothing here reads env.
 *
 * Cookie value: base64url(JSON payload) + "." + base64url(HMAC-SHA-256(payload, SESSION_SECRET)).
 */

import {
  demoClockAnchor,
  readClockAnchor,
  reusableClockAnchor,
  type ClockAnchor,
} from "./clinic-time";

export const SESSION_COOKIE = "phoenix_session";
/**
 * The demo clinic clock's anchor, kept apart from the session so it survives sign-out and
 * sign-in in the same browser (spec 13): HttpOnly, signed, long-lived.
 */
export const CLOCK_COOKIE = "phoenix_clock";
export const CLOCK_TTL_SECONDS = 30 * 24 * 60 * 60;
/** Sessions last one clinic day. */
export const SESSION_TTL_SECONDS = 12 * 60 * 60;

export const SESSION_ROLES = ["doctor", "frontdesk"] as const;
export type SessionRole = (typeof SESSION_ROLES)[number];

/** Who each role is, as the login page and the shell show them. */
export const ROLE_PEOPLE: Record<SessionRole, { name: string; title: string }> = {
  doctor: { name: "Dr. Anu Darshini", title: "Doctor" },
  frontdesk: { name: "Mr. Sheikh Rahman", title: "Front desk" },
};

/**
 * The sign-in username of each account (spec 08b). Not secrets: the account decides the role,
 * the password (DOCTOR_PASSWORD / FRONTDESK_PASSWORD) proves it.
 */
export const ROLE_USERNAMES: Record<SessionRole, string> = {
  doctor: "anu",
  frontdesk: "sheikh",
};

/** The role whose username was typed (trimmed, case-insensitive), or null. */
export function roleForUsername(username: unknown): SessionRole | null {
  if (typeof username !== "string") return null;
  const typed = username.trim().toLowerCase();
  return SESSION_ROLES.find((role) => ROLE_USERNAMES[role] === typed) ?? null;
}

/** One account as the demo box on the login page lists it (DEMO_SHOW_PASSWORDS=true only). */
export interface DemoAccount {
  role: SessionRole;
  name: string;
  title: string;
  username: string;
  password: string;
}

export function demoAccounts(passwords: Record<SessionRole, string>): DemoAccount[] {
  return SESSION_ROLES.map((role) => ({
    role,
    ...ROLE_PEOPLE[role],
    username: ROLE_USERNAMES[role],
    password: passwords[role],
  }));
}

/** Compared against when the username is unknown, so that path hashes like a real one. */
const UNKNOWN_USER_PASSWORD = "\u0000no-such-account\u0000";

/**
 * The role these credentials sign in as, or null. Unknown usernames still compute and compare
 * SHA-256 digests (against a placeholder), so the timing doesn't reveal which usernames exist.
 */
export async function authenticate(
  username: unknown,
  password: unknown,
  passwords: Record<SessionRole, string>,
): Promise<SessionRole | null> {
  const role = roleForUsername(username);
  const typed = typeof password === "string" ? password : "";
  const ok = await passwordMatches(typed, role ? passwords[role] : UNKNOWN_USER_PASSWORD);
  return role && ok ? role : null;
}

export interface SessionPayload {
  role: SessionRole;
  /** Issued at, seconds since the epoch. */
  iat: number;
  /** Expires at, seconds since the epoch. */
  exp: number;
  /** The demo clinic clock's anchor (DEMO_CLOCK_START set at sign-in), spec 12 0.1. */
  clock?: ClockAnchor;
}

export function isSessionRole(value: unknown): value is SessionRole {
  return SESSION_ROLES.includes(value as SessionRole);
}

const encoder = new TextEncoder();

export function base64UrlEncode(bytes: Uint8Array): string {
  let binary = "";
  for (const b of bytes) binary += String.fromCharCode(b);
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

/** Null when the text isn't base64url. */
export function base64UrlDecode(text: string): Uint8Array | null {
  if (!/^[A-Za-z0-9_-]*$/.test(text)) return null;
  const b64 = text.replace(/-/g, "+").replace(/_/g, "/");
  try {
    const binary = atob(b64 + "=".repeat((4 - (b64.length % 4)) % 4));
    return Uint8Array.from(binary, (c) => c.charCodeAt(0));
  } catch {
    return null;
  }
}

async function hmacKey(secret: string): Promise<CryptoKey> {
  return crypto.subtle.importKey(
    "raw",
    encoder.encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign", "verify"],
  );
}

export async function hmacSha256(secret: string, text: string): Promise<Uint8Array> {
  const key = await hmacKey(secret);
  return new Uint8Array(await crypto.subtle.sign("HMAC", key, encoder.encode(text)));
}

/** Compares two byte strings in time that depends only on their length. */
export function constantTimeEqual(a: Uint8Array, b: Uint8Array): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a[i]! ^ b[i]!;
  return diff === 0;
}

/**
 * A new session for `role`, valid for 12 h from `now` (real time). With a demo clock start
 * ("11:00"), the session carries its clinic clock: the browser's `previous` anchor when it is for
 * today's clinic date, else that time on today's clinic date, from now.
 */
export function newSession(
  role: SessionRole,
  now: Date = new Date(),
  demoClockStart: string | null = null,
  previous: ClockAnchor | null = null,
): SessionPayload {
  const iat = Math.floor(now.getTime() / 1000);
  const session: SessionPayload = { role, iat, exp: iat + SESSION_TTL_SECONDS };
  if (demoClockStart) {
    session.clock = reusableClockAnchor(previous, now) ?? demoClockAnchor(demoClockStart, now);
  }
  return session;
}

/** The clock cookie's signature covers this prefix, so a session token never passes as one. */
const CLOCK_SIGNING_PREFIX = "clock.";

export async function signClock(anchor: ClockAnchor, secret: string): Promise<string> {
  if (!secret) throw new Error("SESSION_SECRET is not configured.");
  const body = base64UrlEncode(
    encoder.encode(JSON.stringify({ at: anchor.at, start: anchor.start })),
  );
  const sig = base64UrlEncode(await hmacSha256(secret, CLOCK_SIGNING_PREFIX + body));
  return `${body}.${sig}`;
}

/** The anchor in a clock cookie value, or null when it is malformed or its signature is wrong. */
export async function verifyClock(
  token: string | null | undefined,
  secret: string,
): Promise<ClockAnchor | null> {
  if (!token || !secret || token.length > 512) return null;
  const parts = token.split(".");
  if (parts.length !== 2) return null;
  const [body, sig] = parts as [string, string];
  const given = base64UrlDecode(sig);
  if (!given || !body) return null;
  const expected = await hmacSha256(secret, CLOCK_SIGNING_PREFIX + body);
  if (!constantTimeEqual(given, expected)) return null;
  const raw = base64UrlDecode(body);
  if (!raw) return null;
  try {
    return readClockAnchor(JSON.parse(new TextDecoder().decode(raw)));
  } catch {
    return null;
  }
}

export async function signSession(payload: SessionPayload, secret: string): Promise<string> {
  if (!secret) throw new Error("SESSION_SECRET is not configured.");
  const body = base64UrlEncode(encoder.encode(JSON.stringify(payload)));
  const sig = base64UrlEncode(await hmacSha256(secret, body));
  return `${body}.${sig}`;
}

/**
 * The session in a cookie value, or null when it is malformed, its signature doesn't match,
 * it has expired, or its role isn't one of ours.
 */
export async function verifySession(
  token: string | null | undefined,
  secret: string,
  now: Date = new Date(),
): Promise<SessionPayload | null> {
  if (!token || !secret || token.length > 1024) return null;
  const parts = token.split(".");
  if (parts.length !== 2) return null;
  const [body, sig] = parts as [string, string];
  const given = base64UrlDecode(sig);
  if (!given || !body) return null;
  const expected = await hmacSha256(secret, body);
  if (!constantTimeEqual(given, expected)) return null;
  const raw = base64UrlDecode(body);
  if (!raw) return null;
  let payload: unknown;
  try {
    payload = JSON.parse(new TextDecoder().decode(raw));
  } catch {
    return null;
  }
  const p = payload as Partial<SessionPayload> | null;
  if (!p || typeof p !== "object" || !isSessionRole(p.role)) return null;
  if (typeof p.iat !== "number" || typeof p.exp !== "number") return null;
  const nowSeconds = Math.floor(now.getTime() / 1000);
  if (p.exp <= nowSeconds || p.iat > nowSeconds + 60) return null;
  const clock = readClockAnchor(p.clock);
  return clock
    ? { role: p.role, iat: p.iat, exp: p.exp, clock }
    : { role: p.role, iat: p.iat, exp: p.exp };
}

/**
 * Whether the typed password is the configured one. Compares SHA-256 digests in constant time,
 * so neither the length nor a shared prefix shows in the timing. An empty configured password
 * never matches.
 */
export async function passwordMatches(given: string, configured: string): Promise<boolean> {
  if (!configured) return false;
  const [a, b] = await Promise.all([
    crypto.subtle.digest("SHA-256", encoder.encode(given)),
    crypto.subtle.digest("SHA-256", encoder.encode(configured)),
  ]);
  return constantTimeEqual(new Uint8Array(a), new Uint8Array(b));
}

/** The session cookie's value from a Cookie header, or null. */
export function readCookie(
  header: string | null | undefined,
  name = SESSION_COOKIE,
): string | null {
  if (!header) return null;
  for (const part of header.split(";")) {
    const i = part.indexOf("=");
    if (i < 0) continue;
    if (part.slice(0, i).trim() === name) return part.slice(i + 1).trim() || null;
  }
  return null;
}

/**
 * Whether cookies for this request may drop `Secure`: only plain http:// on localhost (CT110
 * dev). Everywhere else the cookie is Secure.
 */
export function allowsInsecureCookie(requestUrl: string): boolean {
  try {
    const url = new URL(requestUrl);
    return (
      url.protocol === "http:" &&
      (url.hostname === "localhost" || url.hostname === "127.0.0.1" || url.hostname === "[::1]")
    );
  } catch {
    return false;
  }
}

export function sessionCookie(value: string, requestUrl: string, maxAgeSeconds: number): string {
  const secure = allowsInsecureCookie(requestUrl) ? "" : "; Secure";
  return `${SESSION_COOKIE}=${value}; Max-Age=${maxAgeSeconds}; Path=/; HttpOnly; SameSite=Lax${secure}`;
}

export function clockCookie(value: string, requestUrl: string): string {
  const secure = allowsInsecureCookie(requestUrl) ? "" : "; Secure";
  return `${CLOCK_COOKIE}=${value}; Max-Age=${CLOCK_TTL_SECONDS}; Path=/; HttpOnly; SameSite=Lax${secure}`;
}

export function clearSessionCookie(requestUrl: string): string {
  return sessionCookie("", requestUrl, 0);
}

/**
 * Whether a state-changing request comes from this site: its Origin header must equal the
 * request's own origin (the URL's, or the Host header with the URL's scheme). A missing Origin
 * fails. On top of SameSite=Lax.
 */
export function isSameOrigin(request: Request): boolean {
  const origin = request.headers.get("origin");
  if (!origin) return false;
  let url: URL;
  try {
    url = new URL(request.url);
  } catch {
    return false;
  }
  if (origin === url.origin) return true;
  const host = request.headers.get("host");
  return Boolean(host) && origin === `${url.protocol}//${host}`;
}
