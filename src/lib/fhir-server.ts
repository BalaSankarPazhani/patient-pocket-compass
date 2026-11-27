/**
 * Server-side FHIR access with the server's own token: the proxy and the server endpoints
 * (/api/slip, /api/login-info) use it. Environment variables are read per call, inside handlers.
 * Never import this from browser code.
 */

export interface FhirServerConfig {
  /** The FHIR base without a trailing slash (secret: carries the tenant). */
  baseUrl: string;
  /** The Authorization header value. */
  authorization: string;
}

export type FhirConfigResult =
  { ok: true; config: FhirServerConfig } | { ok: false; message: string };

export function readFhirConfig(): FhirConfigResult {
  const rawBase = process.env["FHIR_BASE_URL"]?.trim();
  const rawToken = process.env["FHIR_AUTH_TOKEN"]?.trim();
  if (!rawBase) {
    return { ok: false, message: "The FHIR server address (FHIR_BASE_URL) is not configured." };
  }
  if (!rawToken) {
    return { ok: false, message: "The FHIR access token (FHIR_AUTH_TOKEN) is not configured." };
  }
  let base: URL;
  try {
    base = new URL(rawBase);
  } catch {
    return { ok: false, message: "FHIR_BASE_URL is not a valid web address." };
  }
  if (base.protocol !== "https:" && base.protocol !== "http:") {
    return { ok: false, message: "FHIR_BASE_URL must start with http:// or https://." };
  }
  return {
    ok: true,
    config: {
      baseUrl: `${base.origin}${base.pathname}`.replace(/\/+$/, ""),
      authorization: /^bearer\s/i.test(rawToken) ? rawToken : `Bearer ${rawToken}`,
    },
  };
}

export class FhirServerError extends Error {
  constructor(
    public readonly status: number,
    message: string,
  ) {
    super(message);
    this.name = "FhirServerError";
  }
}

const TIMEOUT_MS = 30_000;

/**
 * A JSON request to the FHIR server with the server's token. `path` is relative to the base
 * ("" for the base itself). Throws FhirServerError on a non-OK answer; the message never
 * contains the base URL.
 */
export async function fhirServerJson<T>(
  config: FhirServerConfig,
  path: string,
  init: {
    method?: "GET" | "POST" | "PUT";
    body?: unknown;
    /** Ask HAPI to run the search again, not answer from its search cache. */
    noCache?: boolean;
    /** Optimistic locking for a PUT, e.g. `W/"3"`. */
    ifMatch?: string;
    /** Conditional create for a POST, e.g. `identifier=<system>|<value>`. */
    ifNoneExist?: string;
  } = {},
): Promise<T> {
  const url = path ? `${config.baseUrl}/${path}` : config.baseUrl;
  let response: Response;
  try {
    response = await fetch(url, {
      method: init.method ?? "GET",
      headers: {
        accept: "application/fhir+json",
        authorization: config.authorization,
        ...(init.body !== undefined ? { "content-type": "application/fhir+json" } : {}),
        ...(init.noCache ? { "cache-control": "no-cache" } : {}),
        ...(init.ifMatch ? { "if-match": init.ifMatch } : {}),
        ...(init.ifNoneExist ? { "if-none-exist": init.ifNoneExist } : {}),
      },
      ...(init.body !== undefined ? { body: JSON.stringify(init.body) } : {}),
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
  } catch {
    throw new FhirServerError(502, "Could not reach the FHIR server.");
  }
  if (!response.ok) {
    throw new FhirServerError(response.status, `The FHIR server answered ${response.status}.`);
  }
  return (await response.json()) as T;
}

export function jsonResponse(status: number, body: unknown, headers: HeadersInit = {}): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      "content-type": "application/json; charset=utf-8",
      "cache-control": "no-store",
      ...headers,
    },
  });
}
