# Architecture

## 1. System context

```mermaid
flowchart LR
  FD[Front desk device] --> APP
  DR[Doctor device] --> APP
  subgraph Lovable["Lovable hosting (Cloudflare Workers)"]
    APP[Phoenix web app<br/>TanStack Start SSR + React] --> PROXY["/api/fhir/* proxy<br/>adds Authorization"]
  end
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
| Routes (pages) | `src/routes/` | `/` Queue (front desk: swimlanes or list; doctor: list) · `/patients` · `/appointments` · `/patient/$id` · `/settings` · `/visit/$encounterId/print` (A5 slip, no shell) · `/counter` (patient-facing second screen, no shell, noindex) · `api/fhir/$` (proxy) |
| Shell | `src/components/app-shell.tsx` | Top bar with the clinic's name (from its Organization), navigation, "Open counter screen" and the connected chip, role switcher, settings gear, kolam strip; sets tab titles "<Page> · <clinic>" |
| Components | `src/components/patients`, `patient-details`, … | Render rows prepared by the lib layer |
| FHIR client | `src/lib/fhir-client.ts` | Every URL the browser builds; fetch wrapper; error mapping (`FhirRequestError`, version conflicts) |
| Domain logic | `src/lib/patient.ts`, `patient-match.ts`, `clinical.ts`, `visits.ts`, `vitals-entry.ts`, `reminders.ts`, `finish-visit.ts`, `medicines.ts`, `dosage.ts`, `investigations.ts`, `checkout.ts`, `clinic-settings.ts`, `visit-record.ts`, `dictation.ts`, `dictate-medicines.ts`, `clinic-time.ts`, `counter.ts`, `images.ts` | Pure functions with tests: validation (incl. mobile, email, partial and estimated birth dates), resource building, duplicate-check ranking, vitals by LOINC, clinical ranges and flags, problem/finding grouping, labs grouping, today-vs-last tiles, visit transitions and stages, vitals entry and correction (limits, °F→°C, BMI, the transaction Bundles), the "Check during this visit" rules and their Finish-visit actions, medicine catalogue search, structured dosage (FHIR Dosage, plain-words instruction), investigations (ServiceRequest), send out and recall, the finish-visit transaction (with the follow-up), checkout (slots, booking a follow-up, Invoice, the transaction), clinic settings and identity (letterhead, links, opening hours) on the Organization / Practitioner / Location, the visit record for checkout and the slip, clinic-local time and hours-aware slots, swimlane grouping, the patient-facing payloads and their 60 s auto-clear, image size/crop maths and type sniffing (plus the small canvas re-encoder), dictated medicines → draft rows |
| Query layer | `src/lib/patient-queries.ts`, `visit-queries.ts` | React Query option factories (shared keys), mutations, optimistic updates, prefetch |
| Proxy | `src/lib/fhir-proxy.ts` | Forwards to `FHIR_BASE_URL`, adds `Authorization`, forwards selected headers (`If-Match`, `ETag`, …), rewrites absolute server URLs in responses to `/api/fhir`; passes `GET Binary/<id>` image bytes through untouched (PNG/JPEG/WebP only) |
| Data | `src/data/medicines.json` | Demo medicine catalogue (generic names, adult default doses), bundled; written by Claudio |
| Operator scripts | `scripts/*.mjs` | Seeding and demo data; Node built-ins only |

Rules: URL building only in `fhir-client.ts`; data shaping only in the lib layer, with tests beside it; components
render. All query keys sit under `["patients", …]` or the visit/day keys so saving invalidates the right caches.

## 3. Data flow and performance

- **Client-side fetching** with React Query (the proxy is a relative URL, so pages fetch after hydration).
- **Defaults**: data is fresh for 60 s; no refetch on window focus; no silent retries. Clinic resources are cached
  for the session.
- **Queue**: one search — today's Appointments with `_include=Appointment:patient`,
  `_revinclude=Encounter:appointment`, `_revinclude:iterate=Observation:encounter` (the visit's vitals) and
  `_revinclude:iterate=Appointment:supporting-info` (follow-ups asked for today), trimmed with type-qualified
  `_elements` — refetched every 15 s while visible. The front desk's swimlanes are a view over the same data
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
- **Patient details**: eight parallel requests (Patient, vital-sign Observations, active Conditions, active
  MedicationRequests with `_include`, labs, active allergies, smoking status, the last five Encounters) plus today's
  queue query, shared with the queue, to find today's visit. History views and a finished visit's note load only on
  demand. The reminders panel derives everything from these (no request). Parallel GETs rather than one FHIR `batch`:
  see decisions.md D-021.
- **Finishing a visit**: one `POST /api/fhir` transaction (note, diagnoses, medicines, the follow-up request,
  Encounter); the saved note goes straight into the cache, and the patient's lists are marked stale (refetched when
  next shown). The visit then waits at **Checkout**.
- **Checkout**: the panel reads the visit with one FHIR `batch` (seven searches, including the investigations); "Complete checkout" is one
  transaction (Appointment fulfilled, follow-up booked, Invoice), optimistic. The prescription slip, a one-shot page
  in its own tab, reads the same batch.
- **Registering**: the duplicate check runs up to three small searches in parallel (given-name prefix, mobile, email),
  debounced 300 ms and cached per term, then one search for the matches' last visits.
- **Perceived speed**: details (all eight queries) prefetched on row hover (150 ms dwell) or keyboard focus; optimistic status changes
  with rollback; skeletons only when nothing is cached.
- **Writes**: PUT with `If-Match: W/"<versionId>"` (or `request.ifMatch` inside a transaction); HAPI returns 409 on a
  stale version (the spec suggests 412 — both are handled).

## 4. Time

The clinic runs on **Asia/Kolkata**. "Today", day boundaries and displayed times are clinic-local
(`src/lib/clinic-time.ts`); FHIR instants are compared as instants, never as strings (the server echoes `+05:30`).

## 5. Environments

| | Development (CT110) | Production (Lovable) |
|---|---|---|
| URL | `http://192.168.0.110:8080` | `https://phoenix-clinic.lovable.app` |
| Code | any branch | `main`, after Publish |
| Secrets | `.env.local` | Lovable Secrets |
| Transport | HTTP/1.1 dev server | HTTP/2+ (Cloudflare) |
| FHIR tenant | shared | shared |

## 6. Design system

Tokens in `src/styles.css` (cream `#FBF5EA`, maroon `#7A1F2B`, turmeric `#E9B44C` for fills only, kohl `#2A1A17`;
radius 14 px); DM Serif Display (headings, numbers) and Mukta Malar (UI; supports Tamil); IBM Plex Mono for FHIR ids
only. Lovable's `src/components/ui/*` are restyled through tokens, never edited.

## 7. Interoperability and consent (future: ABDM)

Not connected in this demo; the patient page says so under Recent visits. In India, records move between
facilities through the **Ayushman Bharat Digital Mission (ABDM)**, and Phoenix's FHIR R4 data model is chosen so
that it could join it without remodelling:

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
