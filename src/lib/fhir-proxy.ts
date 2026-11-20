/**
 * Server-side FHIR proxy. Forwards browser requests made to /api/fhir/* on to the
 * configured FHIR R4 server and attaches the Authorization header from the
 * FHIR_AUTH_TOKEN secret, so the token never reaches the browser.
 * Environment variables are read inside the handler only.
 */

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

function operationOutcome(status: number, diagnostics: string): Response {
  return new Response(
    JSON.stringify({
      resourceType: "OperationOutcome",
      issue: [{ severity: "error", code: "processing", diagnostics }],
    }),
    { status, headers: { "content-type": "application/fhir+json; charset=utf-8" } },
  );
}

export async function proxyFhirRequest(request: Request, splat: string | undefined) {
  const method = request.method.toUpperCase();
  if (!ALLOWED_METHODS.has(method)) {
    return operationOutcome(405, `The FHIR proxy does not allow ${method} requests.`);
  }

  const rawBase = process.env["FHIR_BASE_URL"]?.trim();
  const rawToken = process.env["FHIR_AUTH_TOKEN"]?.trim();
  if (!rawBase) {
    return operationOutcome(500, "The FHIR server address (FHIR_BASE_URL) is not configured.");
  }
  if (!rawToken) {
    return operationOutcome(500, "The FHIR access token (FHIR_AUTH_TOKEN) is not configured.");
  }

  let base: URL;
  try {
    base = new URL(rawBase);
  } catch {
    return operationOutcome(500, "FHIR_BASE_URL is not a valid web address.");
  }
  if (base.protocol !== "https:" && base.protocol !== "http:") {
    return operationOutcome(500, "FHIR_BASE_URL must start with http:// or https://.");
  }
  const baseUrl = `${base.origin}${base.pathname}`.replace(/\/+$/, "");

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
  headers.set("authorization", /^bearer\s/i.test(rawToken) ? rawToken : `Bearer ${rawToken}`);

  let body: string | undefined;
  if (method === "POST" || method === "PUT") {
    body = await request.text();
    if (new TextEncoder().encode(body).byteLength > MAX_BODY_BYTES) {
      return operationOutcome(413, "The request body is too large.");
    }
    if (!headers.has("content-type")) headers.set("content-type", "application/fhir+json");
  }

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
    console.error("FHIR proxy upstream error", error);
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
          ? rewriteBaseUrls(value, baseUrl)
          : value,
      );
    }
  }
  responseHeaders.set("cache-control", "no-store");

  if (upstream.status === 204 || upstream.status === 304) {
    return new Response(null, { status: upstream.status, headers: responseHeaders });
  }

  // GET Binary/<id> with a non-FHIR Accept: HAPI answers with the raw bytes (e.g. an <img> asking
  // for image/*). Pass them through untouched — never as text, never URL-rewritten — and only for
  // PNG, JPEG or WebP. A Binary is never edited (replacing makes a new id), so it can be cached.
  const contentType = (upstream.headers.get("content-type") ?? "")
    .split(";")[0]!
    .trim()
    .toLowerCase();
  if (method === "GET" && upstream.ok && BINARY_READ.test(path) && !contentType.includes("json")) {
    if (!RAW_IMAGE_TYPES.has(contentType)) {
      return operationOutcome(415, "Only PNG, JPEG and WebP images are served.");
    }
    const bytes = await upstream.arrayBuffer();
    return new Response(bytes, {
      status: 200,
      headers: {
        "content-type": contentType,
        "x-content-type-options": "nosniff",
        "cache-control": "private, max-age=31536000, immutable",
        ...(upstream.headers.get("etag") ? { etag: upstream.headers.get("etag")! } : {}),
      },
    });
  }
  const text = await upstream.text();
  return new Response(rewriteBaseUrls(text, baseUrl), {
    status: upstream.status,
    headers: responseHeaders,
  });
}
