# Architecture

## 1. System context

```mermaid
flowchart LR
  FD[Front desk device] --> APP
  DR[Doctor device] --> APP
  subgraph Lovable["Lovable hosting (Cloudflare Workers)"]
    APP[Phoenix web app<br/>TanStack Start SSR + React] --> SESSION["/api/session<br/>sign in, signed cookie"]
    APP --> PROXY["/api/fhir/* proxy<br/>session + role policy,<br/>adds Authorization"]
    APP --> SLIP["/api/slip/:id<br/>the slip, server-built"]
  end
  SLIP -->|HTTPS + Bearer token| HAPI
  PROXY -->|HTTPS + Bearer token| HAPI[(Medblocks challenge FHIR server<br/>HAPI FHIR 8.8, R4<br/>per-account tenant)]
  subgraph Homelab["Homelab (development only)"]
    CT110[CT110 phoenix<br/>dev server :8080, Codio] -->|same tenant| HAPI
  end
  GH[(GitHub main)] -->|two-way sync| Lovable
  CT110 -->|branches| GH
  CT110 -->|mirror push| FJ[(Forgejo)]
```

- **Production** is the Lovable deployment (`phoenix-clinic.lovable.app`), built from GitHub `main` and published
  manually. It is what judges use; it never depends on the homelab.
- **Development** is CT110 (an LXC on the homelab Proxmox). Codio (Claude Code) implements specs on branches; the
  Operator tests at `192.168.0.110:8080`, merges to `main`, and publishes in Lovable.
- **Data**: one FHIR tenant on the challenge server, shared by production and development.

## 2. Application structure

| Layer | Where | Responsibility |
|---|---|---|
| Routes (pages) | `src/routes/` | `/login` (public, noindex: one Sign in form, `src/components/login/sign-in-form.tsx`) · `/verify` (public, noindex: check a prescription's code) · `/tour` (public, noindex: the judges' tour, with the demo video beside it) · `/help` (both roles: the help, no FHIR requests) · `/` Queue (front desk: swimlanes or list; doctor: list) · `/patients` · `/appointments` · `/patient/$id` · `/settings` (doctor) · `/visit/$encounterId/print` (A5 slip, no shell) · `/counter` (patient-facing second screen, no shell, noindex, public) |
| Server routes | `src/routes/api/` | `fhir/$` (proxy) · `session` (GET who / POST sign in / DELETE sign out) · `login-info` (public: clinic line, configured?, demo accounts — name, username, password — only with `DEMO_SHOW_PASSWORDS=true`) · `slip/$encounterId` (the slip, built with the server's token; `?print=1` records the opening) · `sign/$encounterId` (doctor: sign the prescription) · `verify` (public: valid / changed / unknown) · `network/discover` (both roles: an ABHA → the network patient's minimal profile, audited) · `network/otp`, `network/not-this-person` · `consent` (GET status, POST record or decline) · `consent/$consentId/withdraw` · `shared/$patientId` (doctor: the consented records, filtered on the server) |
| Shell | `src/components/app-shell.tsx` | Top bar with the clinic's name (from its Organization), one menu bar with every destination as icon + label — Queue · Patients · Appointments · Practice (doctor) · Counter screen · Settings (doctor) — behind a **Menu** button below 1024 px, the counter's connected chip, the signed-in person and **Sign out**, kolam strip; sets tab titles "<Page> · <clinic>". The root's `SessionGate` sends anyone signed out to `/login?next=…` |
| Components | `src/components/patients`, `patient-details`, … | Render rows prepared by the lib layer |
| FHIR client | `src/lib/fhir-client.ts` | Every URL the browser builds; fetch wrapper; error mapping (`FhirRequestError`, version conflicts) |
| Domain logic | `src/lib/patient.ts`, `patient-match.ts`, `clinical.ts`, `visits.ts`, `vitals-entry.ts`, `reminders.ts`, `finish-visit.ts`, `medicines.ts`, `dosage.ts`, `investigations.ts`, `checkout.ts`, `clinic-settings.ts`, `visit-record.ts`, `dictation.ts`, `dictate-medicines.ts`, `clinic-time.ts`, `counter.ts`, `images.ts`, `help.ts` | Pure functions with tests: validation (incl. mobile, email, partial and estimated birth dates), resource building, duplicate-check ranking, vitals by LOINC, clinical ranges and flags, problem/finding grouping, labs grouping, today-vs-last tiles, visit transitions and stages, vitals entry and correction (limits, °F→°C, BMI, the transaction Bundles), the "Check during this visit" rules and their Finish-visit actions, medicine catalogue search, structured dosage (FHIR Dosage, plain-words instruction), investigations (ServiceRequest), send out and recall, the finish-visit transaction (with the follow-up), checkout (slots, booking a follow-up, Invoice, the transaction), clinic settings and identity (letterhead, links, opening hours) on the Organization / Practitioner / Location, the visit record for checkout and the slip, clinic-local time and hours-aware slots, swimlane grouping, the patient-facing payloads and their 60 s auto-clear, image size/crop maths and type sniffing (plus the small canvas re-encoder), dictated medicines → draft rows, the help (`docs/help/help.md` imported with `?raw`, parsed into sections and rendered as React elements by a parser for exactly the subset it uses) |
| Query layer | `src/lib/patient-queries.ts`, `visit-queries.ts` | React Query option factories (shared keys), mutations, optimistic updates, prefetch |
| Proxy | `src/lib/fhir-proxy.ts` | Checks the session (401), the `Origin` of writes (403) and the role policy (`access-policy.ts`), then forwards to `FHIR_BASE_URL`, adds `Authorization`, forwards selected headers (`If-Match`, `ETag`, …), rewrites absolute server URLs in responses to `/api/fhir` and replaces the bare tenant segment (`[tenant]`) in bodies, headers and its log line, filters responses (both roles: nothing of a network patient's, spec 10; the front desk: only what it may read); reads `GET Binary/<id>` as FHIR JSON (restricted → 403 for the desk) and serves an `<img>` the decoded bytes (PNG/JPEG/WebP only) |
| Sign-in, policy, signature | `src/lib/session.ts`, `access-policy.ts`, `login.ts`, `slip.ts`, `rx-signature.ts`; server-only `auth-server.ts`, `fhir-server.ts`, `slip-server.ts` | Session cookie sign/verify and password digests (Web Crypto); the per-role allow-list and response filter; the browser's session query and safe `next` redirects; the slip cut to what it shows. What is signed (`slipCanonical`), the code, the Provenance and AuditEvent, the public verdict. All pure and tested except the server-only modules, which read env and talk to FHIR |
| Data | `src/data/medicines.json` | Demo medicine catalogue (generic names, adult default doses), bundled; written by Claudio |
| Network (server only) | `src/data/network.json`, `src/lib/network.ts`, `network-server.ts`; browser-safe `abha.ts`, `consent.ts` | The simulated health network's index (Synthea patients' ids, demo ABHAs, the curated sensitive codes), what counts as a network patient's record (used by the proxy policy), discover's batch and profile, the network AuditEvents; demo ABHA formats; the Consent built from the patient's choices (D-045) |
| Operator scripts | `scripts/*.mjs` | Seeding and demo data; Node built-ins only |

Rules: URL building only in `fhir-client.ts`; data shaping only in the lib layer, with tests beside it; components
render. All query keys sit under `["patients", …]` or the visit/day keys so saving invalidates the right caches.

## 3. Data flow and performance

- **Client-side fetching** with React Query (the proxy is a relative URL, so pages fetch after hydration).
- **Hydration**: route components are lazy chunks and hydrate after the root, which may already hold the session.
  Anything rendered from client-only state waits for `useHydrated()` (`src/hooks/use-hydrated.ts`): `useRole()` is
  null on the server and in the hydrating render, so role-dependent parts appear one render later, never mismatched.
- **Compression** (D-038): the host's Cloudflare edge gzips `application/json` (not `application/fhir+json`), so the
  proxy sends FHIR JSON as `application/json` and every server endpoint answers in that type; no route compresses
  or sets `Content-Encoding` itself (the host forbids it). Server → HAPI is gzipped too (`fetch()` negotiates and
  decodes before scrubbing). Raw images go out as they are.
- **Defaults**: data is fresh for 60 s; no refetch on window focus; no silent retries. Clinic resources are cached
  for the session.
- **Queue**: one search — today's Appointments with `_include=Appointment:patient`,
  `_revinclude=Encounter:appointment`, `_revinclude:iterate=Observation:encounter` (the visit's vitals) and
  `_revinclude:iterate=Appointment:supporting-info` (follow-ups asked for today), trimmed with type-qualified
  `_elements` — refetched every 15 s while visible. `_count=1000`, because HAPI counts includes against `_count`
  and silently drops the rest; a full page (or an include pointing at a missing Encounter) is completed with plain
  searches (D-044). The front desk's swimlanes are a view over the same data
  (`groupByLane`). The first load also reads the clinic profile (once per session, cached 10 min; the shell needs the
  clinic's name) and, front desk in "Record amounts" mode, today's Invoices.
- **Patient-facing view and counter screen**: no FHIR at all. Staff screens build a ready-made payload
  (`counter.ts`: only display text, never ids, diagnoses, notes or vitals). "Show to patient" pings
  `BroadcastChannel('phoenix-counter')`; a `/counter` window answers within 300 ms and shows it, otherwise a
  full-screen overlay opens on the same screen. With a counter open, the registration form's view follows typing
  (debounced 300 ms). Both return to a Welcome screen 60 s after the last message. **Hardware is optional**: every
  feature works on one laptop screen with no peripherals; a second monitor (or later a webcam, printer) only adds.
- **Images** (payment QR, banner, patient photos): decoded with `createImageBitmap` and re-encoded on a `<canvas>` in the browser
  (`images.ts`), uploaded as a FHIR `Binary` in the same transaction as the Organization change, and displayed with
  `<img src="/api/fhir/Binary/<id>">` — the proxy streams HAPI's raw bytes, cached immutably by the browser.
- **Recording vitals**: one `POST /api/fhir` transaction (Observations + Encounter update); the row moves
  optimistically, the day is refetched once, and the patient's vitals query is invalidated (refetched only when the
  details page is shown).
- **Session**: each page load asks `GET /api/session` once (React Query `["session"]`, kept for the session); the
  role-free requests (the queue, the patient, vitals) start alongside it, and role-dependent ones wait for it, so a
  screen never sends the other role's requests first.
- **Patient details (front desk)**: the Patient and its vital signs only, plus the shared queue query; no clinical
  searches are sent (spec 08 B4).
- **Patient details (doctor)**: eight parallel requests (Patient, vital-sign Observations, active Conditions, active
  MedicationRequests with `_include`, labs, active allergies, smoking status, the last five Encounters) plus today's
  queue query, shared with the queue, to find today's visit. History views and a finished visit's note load only on
  demand. The reminders panel derives everything from these (no request). Parallel GETs rather than one FHIR `batch`:
  see decisions.md D-021.
- **Records from other facilities (Stage 10)**: nothing for a patient without an ABHA or link. A linked patient adds
  one request once the Patient is in: the doctor `GET /api/shared/<id>` (once per page opening — never on focus,
  never prefetched, each one audited), the desk `GET /api/consent?patient=<id>`. Recording or withdrawing a consent
  refreshes only the Patient and these, not the clinical sections.
- **Finishing a visit**: one `POST /api/fhir` transaction (note, diagnoses, medicines, the follow-up request,
  Encounter); the saved note goes straight into the cache, and the patient's lists are marked stale (refetched when
  next shown). The visit then waits at **Checkout**.
- **Checkout**: the panel reads the visit with one request to `GET /api/slip/<encounterId>`, which runs the
  visit-record FHIR `batch` (seven searches, including the investigations) with the server's token and returns only
  what the slip shows; "Complete checkout" is one transaction (Appointment fulfilled, follow-up booked, Invoice),
  optimistic. The prescription slip, a one-shot page in its own tab, and the counter's prescription mode read the
  same endpoint (the print page with `?print=1`, which records the opening). For the front desk it answers only
  for the patient's latest finished visit (one extra small search, server-side). The server does it all in one
  FHIR batch: the visit record, the latest signature Provenance, the doctor, the clinic's roles and (print) the
  openings so far; then the signature image when the signature matches, and the AuditEvent.
- **Signing**: right after Finish visit, one `POST /api/sign/<encounterId>` (the server: one batch, one GET, one
  PUT Provenance). A failure leaves the visit finished ("Not signed — tap to retry"). The doctor's Today's note
  shows the signature state (one `/api/slip` request, only for a visit finished today).
- **Verifying** (`/verify`, public): one `GET /api/verify` (the server: one GET Provenance, one batch).
- **Practice dashboard** (`/practice`, doctor only; D-036): analytics read straight from the operational FHIR
  server and counted in the browser (`practice-stats.ts`), no warehouse. For a range (7/30/90 days, plus the period
  before for comparisons) it sends, in parallel and only once the role is known: the period's visits and the
  previous period's (`Encounter?appointment.date=…`, statusHistory + subject), the diagnoses of both periods
  (`Condition?…&_elements=code,recordedDate`), one `batch` of four `_summary=count` searches (no-show rates), every
  follow-up (`Appointment?appointment-type=FOLLOWUP`), who was seen before (`Patient?_has:…`) and, unless payment
  recording is Off, the period's Invoices (amounts only in amounts mode). Visits are anchored on the Appointment's
  date through a chained search — not `Encounter?date` (period overlap) and not `_revinclude` (HAPI drops the
  first page's includes when a search pages). Pages of 1000 (HAPI's maximum); the 90-day view shows "Loading
  visits… N" while it pages. Cached 5 minutes (`["practice", …]`), no refetch on focus; each section renders when
  its own query arrives, so one failing search doesn't blank the page. Measured (production build on CT110 against
  the seeded tenant): 30 days 8 searches, 3.6 MB JSON / 276 KB gzipped, first chart 1.5–2.1 s; 7 days 7 searches,
  94 KB gzipped; 90 days 11 searches, 340 KB gzipped, everything in ~3.5 s. Live before D-038 the JSON travelled
  uncompressed (3,460 KB for 30 days, first chart 3.3 s); re-measured on CT110 22 Nov: 9 requests, 3,457 KB, gzip
  -6 264 KB.
- **Registering**: the duplicate check runs up to three small searches in parallel (given-name prefix, mobile, email),
  debounced 300 ms and cached per term, then one search for the matches' last visits.
- **Perceived speed**: details (all eight queries) prefetched on row hover (150 ms dwell) or keyboard focus; optimistic status changes
  with rollback; skeletons only when nothing is cached.
- **Writes**: PUT with `If-Match: W/"<versionId>"` (or `request.ifMatch` inside a transaction); HAPI returns 409 on a
  stale version (the spec suggests 412 — both are handled).

## 4. Sign-in and roles (Stage 8)

```mermaid
sequenceDiagram
  participant B as Browser
  participant S as /api/session
  participant P as /api/fhir proxy
  participant H as HAPI
  B->>S: POST {username, password} (same Origin; the account decides the role)
  S-->>B: Set-Cookie phoenix_session (HttpOnly, Secure, SameSite=Lax, 12 h)
  Note over B,S: a full page load: the server renders with the session read from the cookie (root loader), no GET
  B->>S: GET (only when the server had no session for the page, e.g. after signing in on /login)
  S-->>B: {role, name, exp, clock, demo}
  B->>P: GET /api/fhir/Observation?…&category=vital-signs (cookie)
  P->>P: verify cookie → role; Origin on writes; access-policy
  P->>H: forward with Bearer token
  H-->>P: Bundle
  P-->>B: Bundle (front desk: filtered)
```

| | Doctor | Front desk |
|---|---|---|
| Patient · Appointment · Encounter · Invoice | read, write | read, write |
| Observation | read, write | vital signs only (searches say `category=vital-signs`) |
| Organization · Location · Practitioner · PractitionerRole · Schedule · Slot | read, write | read |
| Binary | read, write | read by id; write only beside its Patient (photo) |
| Everything else (Condition, MedicationRequest, AllergyIntolerance, DocumentReference, ServiceRequest, …) | read, write | 403 |
| The prescription slip (`/api/slip`) | any finished visit | the patient's latest finished visit |
| Everyone | no DELETE (405; `Binary/<id>` only inside a transaction), no `_history`, no Provenance/AuditEvent/Consent/`Basic` writes, nothing of a network patient's (403 on the way in, dropped on the way out; spec 10), writes need a same-site `Origin` | |

Before forwarding a write, the proxy also checks that an ABHA saved on a patient isn't another patient's (spec 12
0.3) and gives every patient it creates the next MRN from the counter (spec 12 A1, D-051).

Details and reasons: security.md §2, decisions.md D-032, D-033.

**The shell's first render (spec 12 B3).** The root route's loader (`src/lib/shell.ts`, a server function) reads
the session from the signed cookie and the clinic's name line (`clinic-line-server.ts`, cached 5 min per isolate,
waited for at most 600 ms) once per full page load; client navigations never reload it. The root seeds the session
query with it before the first render, and `useRole` uses it during hydration, so the server's HTML and the
hydrating render agree and the header doesn't change after load. Without a session (signed out, public pages)
everything is as before: the session is fetched in the browser and role-dependent UI waits for it.

## 5. Time

The clinic runs on **Asia/Kolkata**. "Today", day boundaries and displayed times are clinic-local
(`src/lib/clinic-time.ts`); FHIR instants are compared as instants, never as strings (the server echoes `+05:30`).

**The clinic clock (D-048).** Everything that means "now in the clinic" reads one clock: `clinicNow()` in the
browser, `sessionClinicNow(session)` on the server. With `DEMO_CLOCK_START` set (e.g. `11:00`), the first sign-in of
the clinic day in a browser starts an anchor — the real sign-in instant and that clinic time on the day's clinic
date — and the clock runs from there at real speed. The anchor lives in the one `phoenix_session` cookie: sign-out
replaces the session with a signed-out cookie carrying only the anchor (no role), and a sign-in reuses whatever
anchor the browser's cookie holds when it is for today's clinic date, so the clock continues instead of restarting
(D-048a). Every response sets at most one cookie; `GET /api/session` hands the anchor to the browser, which sets it before any
screen reads the session (`setClinicClock`; `useNow` re-renders when it changes). The server never keeps a clock of
its own: each request's session carries it. Without the env the clock is real time. Session and token expiry and
cache ages stay on real time. Two browsers signed in at different moments see different clinic times on the same
queue (accepted for the demo); so a consent whose period starts later the same clinic day counts as in force, and
every wait and consult length clamps at 0.

## 6. Environments

| | Development (CT110) | Production (Lovable) |
|---|---|---|
| URL | `http://192.168.0.110:8080` (sign-in works on `http://localhost:8080` only — elsewhere the cookie is `Secure`) | `https://phoenix-clinic.lovable.app` |
| Code | any branch | `main`, after Publish |
| Secrets | `.env.local` (`FHIR_BASE_URL`, `FHIR_AUTH_TOKEN`, `SESSION_SECRET`, `SIGNING_SECRET`, `DOCTOR_PASSWORD`, `FRONTDESK_PASSWORD`; `DEMO_SHOW_PASSWORDS=true`; `DEMO_CLOCK_START` for the demo clock) | Lovable Secrets (same names) |
| Transport | HTTP/1.1 dev server | HTTP/2+ (Cloudflare) |
| FHIR tenant | shared | shared |

## 7. Design system

Tokens in `src/styles.css` (cream `#FBF5EA`, maroon `#7A1F2B`, turmeric `#E9B44C` for fills only, kohl `#2A1A17`;
radius 14 px); DM Serif Display (headings, numbers) and Mukta Malar (UI; supports Tamil); IBM Plex Mono for FHIR ids
only. Lovable's `src/components/ui/*` are restyled through tokens, never edited.

## 8. Interoperability and consent (future: ABDM)

**Simulated in this demo (Stage 10, D-045–D-047).** The challenge's Synthea patients stand for records at another
facility; Phoenix's server plays the network and the gateway: discovery by the ABHA the patient gives, a demo OTP on
the patient's side, the patient's choice recorded as a FHIR `Consent` with `Patient.link` (records linked, never
merged), and the doctor's "From other facilities" panel served by `/api/shared`, which re-checks the Consent and
filters on the server. The proxy refuses and filters network records for both roles. In India, records move
between facilities through the **Ayushman Bharat Digital Mission (ABDM)**; for the real thing:

- **ABHA linking at registration.** The patient's ABHA number / address would be verified and stored as a
  `Patient.identifier` (with the ABDM system), alongside the clinic MRN; the duplicate check would then use it.
- **Phoenix as a HIP (health information provider).** Each finished visit is already a set of FHIR resources
  (Encounter, outpatient note as DocumentReference, Conditions, MedicationRequests, ServiceRequests, vital-sign
  Observations). Shared through ABDM, they would be packaged as **NRCeS FHIR R4 document Bundles** (e.g.
  *OPConsultRecord*, *PrescriptionRecord*) and care contexts linked to the patient's ABHA.
- **Phoenix as a HIU (health information user).** "Recent visits" from other facilities would arrive only after the
  patient approves a **consent request** in their consent manager (the ABDM **HIE-CM**); the data comes encrypted,
  for the stated purpose and time window, and is shown as such (other facility, date range, purpose).
- **Consent manager, not Phoenix, holds consent.** Phoenix would keep a `Consent` artefact reference per request and
  never fetch outside it.

References: NRCeS FHIR Implementation Guide for ABDM (`https://nrces.in/ndhm/fhir/r4/`); ABDM HIE-CM and HIP / HIU
integration guidelines in the ABDM sandbox documentation (`https://sandbox.abdm.gov.in`); `https://abdm.gov.in`.
