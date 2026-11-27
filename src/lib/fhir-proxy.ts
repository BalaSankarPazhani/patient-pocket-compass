/**
 * Server-side FHIR proxy. Forwards browser requests made to /api/fhir/* on to the
 * configured FHIR R4 server and attaches the Authorization header from the
 * FHIR_AUTH_TOKEN secret, so the token never reaches the browser.
 * Environment variables are read inside the handler only.
 *
 * Spec 08: only a signed-in session gets through; state-changing requests must come from this
 * site (Origin); each role's allow-list (src/lib/access-policy.ts) is checked on the request and,
 * for the front desk, on the response.
 */
import {
  checkRequest,
  deskPhotoDeletes,
  filterResponse,
  isPhotoOf,
  isRestricted,
} from "./access-policy";
import { ABHA_SYSTEM } from "./abha";
import { abhaClaims, alreadyRegisteredText, otherHolder } from "./abha-unique";
import { NOT_CONFIGURED, isSameOrigin, readAuthConfig, requestSession } from "./auth-server";
import { readFhirConfig } from "./fhir-server";
import { assignMrns } from "./mrn-server";
import { findNetworkPatient, mentionsNetworkPatient } from "./network";
import type { FhirPatient } from "./patient";

export const PROXY_BASE = "/api/fhir";

const ALLOWED_METHODS = new Set(["GET", "POST", "PUT", "DELETE"]);
const FORWARDED_REQUEST_HEADERS = [
  "accept",
  "content-type",
  "prefer",
  "if-match",
  "if-none-match",
  "if-none-exist",
  "cache-control",
];
const FORWARDED_RESPONSE_HEADERS = [
  "content-type",
  "location",
  "content-location",
  "etag",
  "last-modified",
];
const MAX_BODY_BYTES = 1_000_000;
const UPSTREAM_TIMEOUT_MS = 30_000;
const SAFE_PATH = /^[A-Za-z0-9\-._$/]*$/;
/** A single Binary read: the only path whose response may be raw bytes (spec 07 F3). */
const BINARY_READ = /^Binary\/[A-Za-z0-9\-.]{1,64}$/;
/** The only image types served raw. Never SVG (script inside an image). */
export const RAW_IMAGE_TYPES = new Set(["image/png", "image/jpeg", "image/webp"]);

export const JSON_CONTENT_TYPE = "application/json; charset=utf-8";
const FHIR_JSON_TYPES = new Set([
  "application/fhir+json",
  "application/json+fhir",
  "application/json",
]);

/**
 * The Content-Type the browser gets (D-038). FHIR JSON goes out as plain `application/json`: the
 * host's edge gzips `application/json` but passes `application/fhir+json` through uncompressed,
 * and the host forbids compressing inside a route (src/server.ts: the body gets encoded twice).
 * The body is the same FHIR JSON. Anything else (raw images) keeps its type.
 */
export function clientContentType(upstream: string | null): string | null {
  if (!upstream) return upstream;
  const type = upstream.split(";")[0]!.trim().toLowerCase();
  return FHIR_JSON_TYPES.has(type) ? JSON_CONTENT_TYPE : upstream;
}

/** Returns a cleaned relative FHIR path, or null when the path is unsafe. */
export function sanitizeFhirPath(splat: string | undefined): string | null {
  const path = (splat ?? "").replace(/^\/+/, "").replace(/\/+$/, "");
  if (path.length > 512) return null;
  if (!SAFE_PATH.test(path)) return null;
  if (path.includes("//")) return null;
  if (path.split("/").some((segment) => segment === "." || segment === "..")) return null;
  return path;
}

/** Points absolute FHIR server URLs in a response (paging links, fullUrl…) at the proxy. */
export function rewriteBaseUrls(text: string, baseUrl: string, proxyBase = PROXY_BASE): string {
  const variants = new Set([baseUrl]);
  if (baseUrl.startsWith("https://")) variants.add(`http://${baseUrl.slice(8)}`);
  if (baseUrl.startsWith("http://")) variants.add(`https://${baseUrl.slice(7)}`);
  let out = text;
  for (const variant of variants) out = out.split(variant).join(proxyBase);
  return out;
}

/** Path words that name a FHIR endpoint, not a tenant, and are safe to leave in text. */
const GENERIC_SEGMENT = /^(fhir|r[345]|baser[345]|api|v\d+|default)$/i;

/**
 * The tenant part of the FHIR base: path segments that aren't generic words. HAPI names the
 * bare tenant in its own error text (`… in tenant "<id>"`), which the base-URL rewrite misses.
 * Short segments are left alone so ordinary words in records are never touched.
 */
export function tenantSegments(baseUrl: string): string[] {
  let path: string;
  try {
    path = new URL(baseUrl).pathname;
  } catch {
    return [];
  }
  return path.split("/").filter((s) => s.length >= 8 && !GENERIC_SEGMENT.test(s));
}

export const TENANT_PLACEHOLDER = "[tenant]";

/**
 * Everything the proxy passes on or logs: absolute FHIR URLs point at the proxy, and the bare
 * tenant segment never leaves the server.
 */
export function scrubFhirText(text: string, baseUrl: string, proxyBase = PROXY_BASE): string {
  let out = rewriteBaseUrls(text, baseUrl, proxyBase);
  for (const segment of tenantSegments(baseUrl)) out = out.split(segment).join(TENANT_PLACEHOLDER);
  return out;
}

function operationOutcome(status: number, diagnostics: string): Response {
  return new Response(
    JSON.stringify({
      resourceType: "OperationOutcome",
      issue: [{ severity: "error", code: "processing", diagnostics }],
    }),
    { status, headers: { "content-type": JSON_CONTENT_TYPE } },
  );
}

/**
 * The front desk may delete an image only if it is the current photo of a Patient the same Bundle
 * updates (reads those Patients with the server token). Null when allowed.
 */
async function checkDeskPhotoDeletes(
  body: unknown,
  baseUrl: string,
  authorization: string,
): Promise<string | null> {
  const { binaryIds, patientIds } = deskPhotoDeletes(body);
  if (binaryIds.length === 0) return null;
  const patients = await Promise.all(
    patientIds.map(async (id) => {
      try {
        const response = await fetch(`${baseUrl}/Patient/${encodeURIComponent(id)}`, {
          headers: { accept: "application/fhir+json", authorization },
          signal: AbortSignal.timeout(UPSTREAM_TIMEOUT_MS),
        });
        return response.ok ? ((await response.json()) as unknown) : null;
      } catch {
        return null;
      }
    }),
  );
  const stray = binaryIds.find((id) => !patients.some((p) => isPhotoOf(p, id)));
  return stray ? "The front desk can delete only the photo of the patient it is saving." : null;
}

/**
 * One ABHA, one patient (spec 12 0.3): every ABHA a Patient write saves must not be on another
 * patient — by either of its forms (address and number). One search per claimed ABHA, only when a
 * write carries one. Returns the refusal, or null.
 */
export async function checkAbhaClaims(
  method: string,
  path: string,
  body: unknown,
  baseUrl: string,
  authorization: string,
): Promise<string | null> {
  for (const claim of abhaClaims(method, path, body)) {
    const network = findNetworkPatient(claim.abha);
    const forms = [
      ...new Set([claim.abha, ...(network ? [network.abha, network.abhaNumber] : [])]),
    ];
    const params = new URLSearchParams({
      identifier: forms.map((f) => `${ABHA_SYSTEM}|${f}`).join(","),
      _elements: "name,identifier",
      _count: "5",
    });
    let holders: FhirPatient[] = [];
    try {
      const response = await fetch(`${baseUrl}/Patient?${params.toString()}`, {
        headers: { accept: "application/fhir+json", authorization, "cache-control": "no-cache" },
        signal: AbortSignal.timeout(UPSTREAM_TIMEOUT_MS),
      });
      if (!response.ok) return "Couldn't check whether this ABHA is already registered.";
      const bundle = (await response.json()) as { entry?: { resource?: FhirPatient }[] };
      holders = (bundle.entry ?? []).flatMap((e) =>
        e.resource?.resourceType === "Patient" ? [e.resource] : [],
      );
    } catch {
      return "Couldn't check whether this ABHA is already registered.";
    }
    const other = otherHolder(holders, claim.patientId);
    if (other) return `${alreadyRegisteredText(other)}. An ABHA belongs to one patient.`;
  }
  return null;
}

function decodeBase64(text: string): Uint8Array | null {
  try {
    return Uint8Array.from(atob(text), (c) => c.charCodeAt(0));
  } catch {
    return null;
  }
}

export async function proxyFhirRequest(request: Request, splat: string | undefined) {
  const method = request.method.toUpperCase();
  if (!ALLOWED_METHODS.has(method)) {
    return operationOutcome(405, `The FHIR proxy does not allow ${method} requests.`);
  }

  // Signed in, or nothing is forwarded (spec 08 B1). Fails closed when sign-in isn't configured.
  const auth = readAuthConfig();
  if (!auth) return operationOutcome(503, NOT_CONFIGURED);
  const session = await requestSession(request, auth);
  if (!session) return operationOutcome(401, "Sign in to use the clinic's records.");
  if (method !== "GET" && !isSameOrigin(request)) {
    return operationOutcome(403, "Cross-site request refused.");
  }

  const fhir = readFhirConfig();
  if (!fhir.ok) return operationOutcome(500, fhir.message);
  const { baseUrl, authorization } = fhir.config;

  const path = sanitizeFhirPath(splat);
  if (path === null) return operationOutcome(400, "Invalid FHIR resource path.");

  const search = new URL(request.url).search;
  const target = `${baseUrl}${path ? `/${path}` : ""}${search}`;

  const headers = new Headers();
  for (const name of FORWARDED_REQUEST_HEADERS) {
    const value = request.headers.get(name);
    if (value) headers.set(name, value);
  }
  if (!headers.has("accept")) headers.set("accept", "application/fhir+json");
  headers.set("authorization", authorization);
  // A Binary is always read as FHIR JSON first: its meta.security says whether it is restricted
  // (the doctor's signature, spec 08 F3). An <img> (non-JSON Accept) then gets the decoded bytes.
  const binaryRead = method === "GET" && BINARY_READ.test(path);
  const accept = request.headers.get("accept") ?? "";
  const wantsRawImage = binaryRead && accept !== "" && !/json/i.test(accept);
  if (binaryRead) headers.set("accept", "application/fhir+json");

  let body: string | undefined;
  let parsedBody: unknown;
  if (method === "POST" || method === "PUT") {
    body = await request.text();
    if (new TextEncoder().encode(body).byteLength > MAX_BODY_BYTES) {
      return operationOutcome(413, "The request body is too large.");
    }
    try {
      parsedBody = JSON.parse(body);
    } catch {
      return operationOutcome(400, "The request body isn't valid FHIR JSON.");
    }
    if (!headers.has("content-type")) headers.set("content-type", "application/fhir+json");
  }

  // What this role may do (spec 08 B2, B3): every request, every entry of a Bundle.
  const verdict = checkRequest(session.role, {
    method,
    path,
    params: new URL(request.url).searchParams,
    ...(parsedBody !== undefined ? { body: parsedBody } : {}),
  });
  if (!verdict.allow) return operationOutcome(verdict.status, verdict.reason);
  if (session.role !== "doctor" && path === "" && method === "POST") {
    const refusal = await checkDeskPhotoDeletes(parsedBody, baseUrl, authorization);
    if (refusal) return operationOutcome(403, refusal);
  }
  if (method === "POST" || method === "PUT") {
    const taken = await checkAbhaClaims(method, path, parsedBody, baseUrl, authorization);
    // 422, not 409: the client reads 409 as "changed by someone else".
    if (taken) return operationOutcome(422, taken);
  }
  // Every patient created here gets the next MRN, assigned by the server (spec 12 A1, D-051).
  if (method === "POST") {
    try {
      const stamped = await assignMrns(fhir.config, method, path, parsedBody);
      if (stamped.count) body = JSON.stringify(stamped.body);
    } catch (error) {
      console.error(
        "MRN:",
        error instanceof Error ? scrubFhirText(error.message, baseUrl) : "failed",
      );
      return operationOutcome(503, "Couldn't give the patient a clinic number (MRN). Try again.");
    }
  }

  // fetch() itself asks the FHIR server for gzip and hands back decoded text, so scrubbing and
  // filtering see plain JSON. The browser's Accept-Encoding is never forwarded, and the upstream
  // Content-Encoding/Content-Length never come back: the edge compresses for the browser (D-038).
  let upstream: Response;
  try {
    upstream = await fetch(target, {
      method,
      headers,
      ...(body !== undefined ? { body } : {}),
      signal: AbortSignal.timeout(UPSTREAM_TIMEOUT_MS),
    });
  } catch (error) {
    const timedOut = error instanceof Error && error.name === "TimeoutError";
    const detail = error instanceof Error ? `${error.name}: ${error.message}` : "failed";
    const cause =
      error instanceof Error && error.cause instanceof Error ? ` (${error.cause.message})` : "";
    console.error("FHIR proxy upstream error", scrubFhirText(detail + cause, baseUrl));
    return operationOutcome(
      timedOut ? 504 : 502,
      timedOut
        ? "The FHIR server took too long to respond."
        : "Could not reach the FHIR server. Check that FHIR_BASE_URL is correct and the server is online.",
    );
  }

  const responseHeaders = new Headers();
  for (const name of FORWARDED_RESPONSE_HEADERS) {
    const value = upstream.headers.get(name);
    if (value) {
      responseHeaders.set(
        name,
        name === "location" || name === "content-location"
          ? scrubFhirText(value, baseUrl)
          : name === "content-type"
            ? clientContentType(value)!
            : value,
      );
    }
  }
  responseHeaders.set("cache-control", "no-store");

  if (upstream.status === 204 || upstream.status === 304) {
    return new Response(null, { status: upstream.status, headers: responseHeaders });
  }

  if (binaryRead && upstream.ok) {
    let binary: { contentType?: string; data?: string; meta?: unknown };
    try {
      binary = (await upstream.clone().json()) as typeof binary;
    } catch {
      return operationOutcome(502, "The FHIR server sent a response that isn't valid JSON.");
    }
    const restricted = isRestricted(binary);
    if (restricted && session.role !== "doctor") {
      return operationOutcome(403, "The front desk can't read this record.");
    }
    if (wantsRawImage) {
      // Only PNG, JPEG or WebP, never as text, never URL-rewritten. A Binary is never edited
      // (replacing makes a new id), so it can be cached — except a restricted one.
      const type = (binary.contentType ?? "").split(";")[0]!.trim().toLowerCase();
      if (!RAW_IMAGE_TYPES.has(type)) {
        return operationOutcome(415, "Only PNG, JPEG and WebP images are served.");
      }
      const bytes = decodeBase64(binary.data ?? "");
      if (!bytes) return operationOutcome(502, "The stored image couldn't be read.");
      return new Response(bytes.buffer as ArrayBuffer, {
        status: 200,
        headers: {
          "content-type": type,
          "x-content-type-options": "nosniff",
          "cache-control": restricted
            ? "private, no-store"
            : "private, max-age=31536000, immutable",
          ...(upstream.headers.get("etag") ? { etag: upstream.headers.get("etag")! } : {}),
        },
      });
    }
  }
  let text = await upstream.text();
  // Nobody receives a network patient's records (spec 10 C1), and the front desk nothing it
  // can't read, even if a request slipped through. The doctor's responses are parsed only when
  // they mention a network patient at all.
  if (text && (session.role !== "doctor" || mentionsNetworkPatient(text))) {
    let json: unknown;
    try {
      json = JSON.parse(text);
    } catch {
      return operationOutcome(502, "The FHIR server sent a response that isn't valid JSON.");
    }
    const filtered = filterResponse(session.role, json);
    if (filtered.forbidden) return operationOutcome(403, filtered.reason);
    if (filtered.body !== json) text = JSON.stringify(filtered.body);
  }
  return new Response(scrubFhirText(text, baseUrl), {
    status: upstream.status,
    headers: responseHeaders,
  });
}
