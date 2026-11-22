// Shared helpers for the operator scripts. Node built-ins only (global fetch, Node 18+).
// Reads FHIR_BASE_URL and FHIR_AUTH_TOKEN from the environment and never prints them.

export const ID_SYSTEM = "https://phoenix-clinic.lovable.app/id";
export const TOKEN_SYSTEM = "https://phoenix-clinic.lovable.app/token";
export const TAG_SYSTEM = "https://phoenix-clinic.lovable.app/tag";

function config() {
  const base = process.env.FHIR_BASE_URL?.trim().replace(/\/+$/, "");
  const token = process.env.FHIR_AUTH_TOKEN?.trim();
  if (!base || !token) {
    console.error(
      "Set FHIR_BASE_URL and FHIR_AUTH_TOKEN (e.g. set -a; source .env.local; set +a).",
    );
    process.exit(2);
  }
  return { base, auth: /^bearer\s/i.test(token) ? token : `Bearer ${token}` };
}

const GENERIC_SEGMENT = /^(fhir|r[345]|baser[345]|api|v\d+|default)$/i;

/** The tenant part of the base path (same rule as tenantSegments in src/lib/fhir-proxy.ts). */
export function tenantSegments(base) {
  let path;
  try {
    path = new URL(base).pathname;
  } catch {
    return [];
  }
  return path.split("/").filter((s) => s.length >= 8 && !GENERIC_SEGMENT.test(s));
}

/** Removes the server address and the bare tenant segment from text, for `base`. */
export function scrubWith(text, base) {
  const variants = [base, base.replace(/^https:/, "http:"), base.replace(/^http:/, "https:")];
  let out = String(text);
  for (const v of variants) out = out.split(v).join("<FHIR>");
  for (const segment of tenantSegments(base)) out = out.split(segment).join("<tenant>");
  return out;
}

/** Removes the server address and the tenant from text so errors can be printed safely. */
export function scrub(text) {
  const base = process.env.FHIR_BASE_URL?.trim().replace(/\/+$/, "");
  return base ? scrubWith(text, base) : String(text);
}

/**
 * Calls the FHIR server. `path` is relative to the base (e.g. "Patient/123").
 * Returns { status, headers, body }; throws with a scrubbed message on a non-2xx status.
 */
export async function fhir(method, path, { body, headers = {}, allowStatus = [] } = {}) {
  const { base, auth } = config();
  const response = await fetch(`${base}/${path}`, {
    method,
    headers: {
      authorization: auth,
      accept: "application/fhir+json",
      ...(body ? { "content-type": "application/fhir+json" } : {}),
      ...headers,
    },
    ...(body ? { body: JSON.stringify(body) } : {}),
  });
  const text = await response.text();
  let parsed = null;
  try {
    parsed = text ? JSON.parse(text) : null;
  } catch {
    parsed = null;
  }
  if (!response.ok && !allowStatus.includes(response.status)) {
    const detail = parsed?.issue?.map((i) => i.diagnostics).join(" ") ?? text.slice(0, 300);
    throw new Error(scrub(`${method} ${path.split("?")[0]} -> HTTP ${response.status}: ${detail}`));
  }
  return { status: response.status, headers: response.headers, body: parsed };
}

/**
 * Every resource of a search, following next links (capped). `headers` e.g. Cache-Control:
 * no-cache, so HAPI runs the search again instead of answering from its search cache.
 */
export async function searchAll(path, maxPages = 20, headers = {}) {
  const { base } = config();
  const out = [];
  let next = path;
  for (let page = 0; next && page < maxPages; page++) {
    const { body } = await fhir("GET", next, { headers });
    for (const e of body?.entry ?? []) if (e.resource) out.push(e.resource);
    const link = body?.link?.find((l) => l.relation === "next")?.url;
    next = null;
    if (link) {
      // Paging links are absolute and may use http even when the base is https.
      const rel = link.replace(/^https?:\/\//, "").replace(base.replace(/^https?:\/\//, ""), "");
      next = rel.replace(/^\/+/, "");
    }
  }
  return out;
}

/**
 * Conditional create: POST with If-None-Exist on the identifier. Returns
 * { outcome: "created" | "exists", resource }.
 */
export async function ensureByIdentifier(resource, system, value) {
  const { status, body } = await fhir("POST", resource.resourceType, {
    body: resource,
    headers: { "if-none-exist": `identifier=${system}|${value}`, prefer: "return=representation" },
  });
  let found = body;
  if (!found?.id) {
    // Some servers answer an existing match with an empty 200; read it back.
    const search = await fhir(
      "GET",
      `${resource.resourceType}?identifier=${encodeURIComponent(`${system}|${value}`)}`,
    );
    found = search.body?.entry?.[0]?.resource;
  }
  return { outcome: status === 201 ? "created" : "exists", resource: found };
}
