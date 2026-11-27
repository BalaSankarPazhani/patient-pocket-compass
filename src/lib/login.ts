/**
 * Signing in from the browser (spec 08 A): the session query, sign in / out, and the login
 * page's public info. Pure helpers are tested beside this file.
 */
import { queryOptions } from "@tanstack/react-query";

import { TAGLINE_URL } from "./clinic-settings";
import { readClockAnchor, setClinicClock, type ClockAnchor } from "./clinic-time";
import type { DemoAccount, SessionRole } from "./session";

export interface LoginInfo {
  /** False when the server lacks SESSION_SECRET or a password: nobody can sign in. */
  configured: boolean;
  /** The clinic's name and letterhead line; null when the server couldn't read it. */
  clinic: { name: string; tagline: string; city: string; shortName?: string } | null;
  /** Only with DEMO_SHOW_PASSWORDS=true. */
  demoAccounts: DemoAccount[] | null;
}

export interface SessionInfo {
  role: SessionRole;
  name: string;
  /** Expiry, seconds since the epoch. */
  exp: number;
  /** The demo clinic clock's anchor; null on real time (spec 12 0.1). */
  clock: ClockAnchor | null;
  /** Demo mode (DEMO_SHOW_PASSWORDS=true): "Show me" in the header (spec 12 A7). */
  demo?: boolean;
}

type AnyResource = { resourceType?: string; [key: string]: unknown } | null | undefined;

/** The clinic line for the login page, from the Organization in a PractitionerRole search. */
export function loginClinic(resources: unknown[]): LoginInfo["clinic"] {
  const org = (resources as AnyResource[]).find((r) => r?.resourceType === "Organization");
  if (!org) return null;
  const name = typeof org["name"] === "string" ? org["name"] : "";
  if (!name) return null;
  const ext = (org["extension"] as { url?: string; valueString?: string }[] | undefined) ?? [];
  const address = (org["address"] as { city?: string }[] | undefined)?.[0];
  return {
    name,
    tagline: ext.find((e) => e.url === TAGLINE_URL)?.valueString ?? "",
    city: address?.city ?? "",
    ...(typeof (org["alias"] as unknown[] | undefined)?.[0] === "string"
      ? { shortName: (org["alias"] as string[])[0] }
      : {}),
  };
}

/**
 * Where to go after signing in: only a path on this site ("/patients?x=1"), never another site
 * ("//evil.example", "https://…") or the login page itself. Anything else goes to the queue.
 */
export function safeNext(next: unknown): string {
  if (typeof next !== "string" || !next.startsWith("/") || next.startsWith("//")) return "/";
  if (next.includes("\\") || [...next].some((c) => c.charCodeAt(0) < 0x20)) return "/";
  if (next === "/login" || next.startsWith("/login?") || next.startsWith("/login/")) return "/";
  return next.length > 512 ? "/" : next;
}

/** Paths anyone may open without signing in. */
export function isPublicPath(pathname: string): boolean {
  return (
    pathname === "/login" ||
    pathname === "/tour" ||
    pathname.startsWith("/counter") ||
    pathname === "/verify" ||
    pathname.startsWith("/verify/")
  );
}

export class SessionError extends Error {
  constructor(
    public readonly status: number,
    message: string,
  ) {
    super(message);
    this.name = "SessionError";
  }
}

async function readError(response: Response): Promise<string> {
  try {
    const body = (await response.json()) as { error?: unknown };
    if (typeof body.error === "string") return body.error;
  } catch {
    // fall through
  }
  return `The request failed (HTTP ${response.status}).`;
}

export const SESSION_KEY = ["session"] as const;

/**
 * Who is signed in: one small request per page load, then cached for the session. Null when
 * nobody is (401); throws SessionError(503) when sign-in isn't configured.
 */
export const sessionQuery = queryOptions({
  queryKey: SESSION_KEY,
  staleTime: Infinity,
  gcTime: Infinity,
  queryFn: async (): Promise<SessionInfo | null> => {
    const response = await fetch("/api/session", { headers: { accept: "application/json" } });
    if (response.status === 401) {
      setClinicClock(null);
      return null;
    }
    if (!response.ok) throw new SessionError(response.status, await readError(response));
    const body = (await response.json()) as SessionInfo;
    const session = { ...body, clock: readClockAnchor(body.clock) };
    // Set before any screen reads the session, so the first render already runs on clinic time.
    setClinicClock(session.clock);
    return session;
  },
});

export const loginInfoQuery = queryOptions({
  queryKey: ["login-info"],
  staleTime: 5 * 60_000,
  queryFn: async (): Promise<LoginInfo> => {
    const response = await fetch("/api/login-info", { headers: { accept: "application/json" } });
    if (!response.ok) throw new SessionError(response.status, await readError(response));
    return (await response.json()) as LoginInfo;
  },
});

/** The body of POST /api/session (spec 08b): the account decides the role. */
export function signInBody(username: string, password: string): string {
  return JSON.stringify({ username: username.trim(), password });
}

export async function signIn(username: string, password: string): Promise<SessionInfo> {
  let response: Response;
  try {
    response = await fetch("/api/session", {
      method: "POST",
      headers: { "content-type": "application/json", accept: "application/json" },
      body: signInBody(username, password),
    });
  } catch {
    throw new SessionError(0, "Couldn't reach the server. Check your connection and try again.");
  }
  if (!response.ok) throw new SessionError(response.status, await readError(response));
  const body = (await response.json()) as {
    role: SessionRole;
    name: string;
    clock?: unknown;
    demo?: boolean;
  };
  const clock = readClockAnchor(body.clock);
  setClinicClock(clock);
  return { role: body.role, name: body.name, exp: 0, clock, demo: body.demo === true };
}

export async function signOut(): Promise<void> {
  setClinicClock(null);
  await fetch("/api/session", { method: "DELETE" }).catch(() => undefined);
}
