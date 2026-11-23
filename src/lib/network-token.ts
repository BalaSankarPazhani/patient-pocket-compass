/**
 * The demo OTP (spec 10 D3) without server memory: the server signs short-lived tokens with
 * SESSION_SECRET (HMAC-SHA-256, its own "network:" domain), so it needs no store between calls.
 *
 * - An **OTP challenge** carries the local patient, the ABHA, a random challenge id and a digest
 *   of the 6-digit code (never the code), valid 5 minutes. Wrong tries are counted on the server
 *   (AuditEvents for the challenge id), so replaying an old token gains nothing.
 * - A **link proof** says "this patient proved this ABHA" and lets POST /api/consent link the
 *   records, valid 15 minutes.
 *
 * Pure and tested beside this file; the endpoints are in consent-server.ts.
 */
import { base64UrlDecode, base64UrlEncode, constantTimeEqual, hmacSha256 } from "./session";

export const OTP_TTL_SECONDS = 5 * 60;
export const OTP_TRIES = 3;
export const LINK_PROOF_TTL_SECONDS = 15 * 60;

export interface OtpChallenge {
  k: "otp";
  /** Random challenge id (the tries are counted against it). */
  c: string;
  /** The local Patient's id. */
  p: string;
  /** The ABHA, as stored. */
  a: string;
  /** Digest of the code. */
  h: string;
  exp: number;
}

export interface LinkProof {
  k: "link";
  p: string;
  a: string;
  exp: number;
}

type NetworkToken = OtpChallenge | LinkProof;

const encoder = new TextEncoder();
const decoder = new TextDecoder();

const mac = async (secret: string, body: string) =>
  base64UrlEncode(await hmacSha256(secret, `network:${body}`));

export async function signNetworkToken(payload: NetworkToken, secret: string): Promise<string> {
  const body = base64UrlEncode(encoder.encode(JSON.stringify(payload)));
  return `${body}.${await mac(secret, body)}`;
}

export type TokenCheck<T> = { ok: true; payload: T } | { ok: false; expired: boolean };

/** The token's payload when its signature is right and it is of this kind and unexpired. */
export async function verifyNetworkToken<K extends NetworkToken["k"]>(
  token: unknown,
  secret: string,
  kind: K,
  now: Date = new Date(),
): Promise<TokenCheck<Extract<NetworkToken, { k: K }>>> {
  const bad = { ok: false as const, expired: false };
  if (typeof token !== "string" || token.length > 2048) return bad;
  const [body, sig, extra] = token.split(".");
  if (!body || !sig || extra !== undefined) return bad;
  const expected = base64UrlDecode(await mac(secret, body));
  const given = base64UrlDecode(sig);
  if (!expected || !given || !constantTimeEqual(expected, given)) return bad;
  const bytes = base64UrlDecode(body);
  if (!bytes) return bad;
  let payload: NetworkToken;
  try {
    payload = JSON.parse(decoder.decode(bytes)) as NetworkToken;
  } catch {
    return bad;
  }
  if (payload?.k !== kind || typeof payload.exp !== "number") return bad;
  if (payload.exp * 1000 <= now.getTime()) return { ok: false, expired: true };
  return { ok: true, payload: payload as Extract<NetworkToken, { k: K }> };
}

/** The digest of a code for one challenge (the code itself never goes into a token). */
export async function codeDigest(secret: string, challengeId: string, code: string) {
  return base64UrlEncode(await hmacSha256(secret, `otp:${challengeId}:${code}`));
}

/** A uniformly random 6-digit code, "000000"–"999999". */
export function newOtpCode(): string {
  const buf = new Uint32Array(1);
  const limit = Math.floor(0xffffffff / 1_000_000) * 1_000_000;
  do crypto.getRandomValues(buf);
  while (buf[0]! >= limit);
  return String(buf[0]! % 1_000_000).padStart(6, "0");
}

/** A random challenge id (16 bytes, base64url). */
export function newChallengeId(): string {
  return base64UrlEncode(crypto.getRandomValues(new Uint8Array(16)));
}

/** A typed code: 6 digits, spaces allowed ("123 456"). */
export function cleanCode(typed: unknown): string | null {
  if (typeof typed !== "string") return null;
  const digits = typed.replace(/\s/g, "");
  return /^\d{6}$/.test(digits) ? digits : null;
}
