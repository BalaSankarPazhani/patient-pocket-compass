# 09b — Compressed FHIR responses

Branch `stage9b-compression` from `github/main` (0.12.0). Brief from Claudio, 22 Nov 2026.

**Finding (live app):** `/api/fhir` responses are not compressed in production. `Content-Type:
application/fhir+json`, no `Content-Encoding`, transferSize ≈ decodedBodySize (`Patient?_count=20`: 48.1 KB transferred
for 47.8 KB). The 30-day practice view transfers 3,460 KB live (276 KB on CT110), first chart 3.3 s. Cloudflare
apparently doesn't compress `application/fhir+json` from the Worker.

1. Make the proxy (and `/api/slip`, `/api/session`, `/api/verify`) return compressed bodies when the request's
   Accept-Encoding allows: prefer gzip via CompressionStream in the route, with `Content-Encoding: gzip` and
   `Vary: Accept-Encoding`; never compress image bytes (Binary) or 204/304. Keep Content-Type as it is unless you show
   that switching to `application/json` alone makes Cloudflare compress — then say which you chose and why.
2. The upstream fetch to HAPI still asks for and transparently decodes gzip (no double encoding), and tenant scrubbing
   still runs on the decoded text.
3. Tests for the header logic (gzip accepted / not accepted / image / empty). Measure on the dev server, then write
   exactly what Bala should look for on the live app after publishing.

Docs: CHANGELOG, fhir-api.md / architecture.md performance notes, decisions.md (D-038).

## Codio report

### Choice: `application/json`, not CompressionStream (D-038)

- **The host forbids compressing inside a route.** `src/server.ts` (from the Lovable template, commit `4dd2bc6`):
  *"Hosting compresses every response at the edge. Never compress a body (gzip, brotli, CompressionStream) or set
  content-encoding here or in a server route: the body gets encoded twice and renders garbled."* On a Worker, a
  response that names a `Content-Encoding` is compressed again by the runtime unless built with
  `encodeBody: "manual"`. That failure would only show after publishing, so I didn't take the risk.
- **The same Worker's `application/json` is compressed by the edge.** Probed live on 22 Nov with
  `Accept-Encoding: gzip, br`:

  | Path | Content-Type | Body | Live answer |
  |---|---|---|---|
  | `/api/login-info` | `application/json` | 360 B | **`content-encoding: gzip`**, 236 B |
  | `/`, `/login` | `text/html` | — | `content-encoding: gzip` |
  | `/api/fhir/Patient` (401) | `application/fhir+json` | 139 B | none |
  | `/api/verify`, `/api/session` (401) | `application/json` | 20–25 B | none (too small) |

  With Claudio's 48 KB `Patient?_count=20` uncompressed, the edge compresses by type and `application/fhir+json`
  isn't on its list. A `br`-only request gets no encoding, so the edge offers gzip only here.
- **Limit of the evidence:** I couldn't probe a large `application/json` answer from `/api/fhir` itself before
  publishing, because every proxy answer needs a session. The table proves "same Worker, same zone, application/json
  → gzip". Publishing proves the rest (checks below).

### What changed

- `src/lib/fhir-proxy.ts`: `clientContentType()` maps `application/fhir+json`, `application/json+fhir` and
  `application/json` to `application/json; charset=utf-8`; anything else (raw images) is unchanged. It applies to every
  forwarded answer and to the OperationOutcomes the proxy writes itself. The body is the same FHIR JSON. The client
  reads bodies with `.json()` and never looks at the response type. The browser still sends
  `Accept: application/fhir+json`, and HAPI still gets it.
- The route doesn't compress and doesn't set `Content-Encoding` or `Vary`. The edge sets both when it compresses.
  The upstream `Content-Encoding` and `Content-Length` were never forwarded, and still aren't (now tested).
- `/api/slip`, `/api/session`, `/api/verify` (and `/api/sign`, `/api/login-info`) already answer
  `application/json` through `jsonResponse`, so nothing changed there. Their larger answers (`/api/slip`) get
  compressed the same way `/api/login-info` does today.
- `src/server.ts` only checks `application/json` 5xx answers for the h3 "swallowed error" body. Proxy 5xx answers
  now go through that check too, which costs one small clone and parse on an error, and they pass through unchanged.

### Criteria

1. **Compressed bodies when Accept-Encoding allows:** done through the edge rather than in the route, as explained
   above. Never images: raw Binary keeps `image/png|jpeg|webp`, which the edge doesn't compress and the route never
   encodes (tested). Never 204/304: there's no body, and no encoding is set (tested).
2. **Upstream gzip, no double encoding, scrubbing on decoded text:** verified on CT110 against the tenant with a probe
   that prints header values and sizes only. Plain `fetch()` (what the proxy uses) answered with upstream
   `content-encoding: gzip`, 49,206 decoded characters, valid JSON. A raw request of the same
   `Patient?_count=20` with `accept-encoding: gzip` moved **5,923 bytes**, and with `identity` 49,206. The proxy
   doesn't forward the browser's `Accept-Encoding` (tested: `fetch()` negotiates on its own), so it can't double
   encode. `upstream.text()` is decoded, and `scrubFhirText` and the front desk's filter run on it unchanged. The
   existing tenant-scrubbing tests still pass.
3. **Tests** (`src/lib/fhir-proxy.test.ts`, "compression by the edge (D-038)"): type mapping; gzip accepted (plain
   body, `application/json`, no `Content-Encoding`/`Content-Length`, browser's Accept-Encoding not forwarded); gzip
   not accepted (the same answer); image (raw bytes, image type, never encoded); empty (204 and 304: no body, no
   encoding); proxy-written errors are `application/json`. The existing 415 test now expects `application/json`.
   `bun run test` 596/596, `tsc` clean, `bun run build` OK, lint 23 errors (baseline 23), and the changed files are
   prettier-clean.
4. **Measured on the dev server** (headless Chromium over CDP, signed in as the doctor at `http://localhost:8080`,
   `/practice` 30-day view, second load after the Vite warm-up): **9 `/api/fhir` requests, every one
   `content-type: application/json; charset=utf-8`**, no `Content-Encoding` (Vite dev doesn't compress, as
   expected). Decoded **3,457 KB**, which matches Claudio's live 3,460 KB. Gzip -6 of the same bodies is
   **264 KB (92 % smaller)**:

   | Search | n | JSON | gzip |
   |---|---|---|---|
   | Encounter | 2 | 1,511 KB | 139 KB |
   | Condition | 2 | 1,220 KB | 76 KB |
   | Invoice | 1 | 472 KB | 28 KB |
   | Appointment | 1 | 184 KB | 15 KB |
   | Patient | 1 | 64 KB | 4 KB |
   | PractitionerRole | 1 | 5.5 KB | 1.7 KB |
   | batch (counts) | 1 | 1.5 KB | 0.4 KB |

### What to look for on the live app after publishing

DevTools → Network, filter `api/fhir`, "Disable cache" on, signed in as the doctor:

1. **Response headers** of any `/api/fhir/…` search: `content-type: application/json; charset=utf-8` **and**
   `content-encoding: gzip`, plus `vary: accept-encoding` (added by the edge). If the type changed but there's still
   no `content-encoding`, the edge isn't compressing it. Tell me, and the fallback is in D-038.
2. **Size column**: transferred is a fraction of the resource size. Expect `Patient?_count=20` about 6 KB for 48 KB,
   and on `/practice` (30 days) about **260–280 KB transferred for about 3.4 MB of resources** across 9 requests
   (was 3,460 KB). From a script: `performance.getEntriesByType("resource").filter(e => e.name.includes("/api/fhir"))`,
   where `transferSize` ≪ `decodedBodySize`.
3. **Responses render**: the queue, a patient chart and `/practice` all load normally, and the Response tab shows
   readable JSON, not garbled bytes. That would mean double encoding, which this change avoids by never setting
   `Content-Encoding` in the route.
4. **Images**: the patient photo or clinic QR (`/api/fhir/Binary/…` as an `<img>`) is still `image/webp|png|jpeg`
   with no `content-encoding`, and still displays.
5. **First chart on `/practice`**: should drop from 3.3 s toward the CT110 figure (about 1.5–2.1 s), since about 3.2 MB
   less crosses the network.
6. `curl -sI` without a session still shows the 401 as `application/json` with no encoding, which is expected
   because the edge doesn't compress 139 bytes.

### Skipped / deviations

- **Not CompressionStream in the route**, and no `Vary` set by the route. That's the host rule above, and the brief
  allowed this branch.
- I didn't edit `/api/slip`, `/api/session` or `/api/verify`: they're already `application/json`.
- I didn't measure the live edge with the new type, which needs Bala to publish.

### Proposed scar-tissue entry

```
## 2026-11-22 [phoenix] Lovable's Cloudflare edge gzips application/json but not application/fhir+json
**Context**: Judges score network-tab performance; the FHIR proxy answered with HAPI's application/fhir+json.
**Pain**: The live app moved 3.4 MB uncompressed for the practice dashboard while CT110 measurements (gzip
assumed) said 276 KB. The edge compresses by content type; fhir+json isn't on the list. The tempting fix —
CompressionStream + Content-Encoding in the route — is forbidden by the Lovable template (src/server.ts): a Worker
re-encodes a body whose response names a Content-Encoding unless built with encodeBody:"manual" → garbled output.
**Resolution**: Send FHIR JSON to the browser as application/json (same body) and let the edge gzip; never set
Content-Encoding in a route. Check `content-encoding` on the live site, not just sizes measured locally.
**Applies to**: phoenix, global (any Lovable/Workers app serving a non-standard JSON media type)
```
