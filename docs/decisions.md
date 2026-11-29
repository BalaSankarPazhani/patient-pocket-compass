# Decision log

Short architecture decision records. Newest last. Each: context → decision → consequences.

## D-001 — GitHub is the source of truth (2026-11-18)
Lovable syncs two-way with GitHub only. The homelab convention (Forgejo primary, push-mirrored to GitHub) would
overwrite Lovable's commits. **Decision:** GitHub `main` is primary; Forgejo is pushed by hand; no push mirror;
never force-push or rebase `main`. **Consequence:** every session starts with `git pull github main`.

## D-002 — Develop on a throwaway LXC with deploy keys (2026-11-18)
The app is TanStack Start; `@tanstack/*` was hit by a worm in May 2026, and the main dev VM holds broad credentials.
**Decision:** CT110 for this project only, per-repo deploy keys, lockfile-only installs, snapshot `clean-base`.

## D-003 — Claudio specs, Codio implements, Operator merges (2026-11-18)
**Decision:** specs in `docs/specs/`, one branch per stage, one commit per task, a written report, review before
merge, Operator publishes. **Consequence:** an auditable trail from requirement to commit.

## D-004 — Stay on the challenge FHIR server (2026-11-18)
Self-hosting HAPI was allowed but would make "deployed and accessible" depend on the homelab. **Decision:** use the
challenge tenant for dev and prod. **Consequence:** shared data — `ZZTest` naming, demo tags, cleanup before demo.

## D-005 — Server-side filtering for "active" (2026-11-19)
**Decision:** `clinical-status=active` / `status=active` on the server, history fetched only when asked.
**Consequence:** smaller payloads, fewer bytes on clinic Wi-Fi.

## D-006 — Optimistic locking; treat 409 and 412 alike (2026-11-19)
HAPI answers a stale `If-Match` with 409, not the 412 the spec suggests. **Decision:** both mean "changed
elsewhere"; edits always start from a fresh read.

## D-007 — Never save subsetted resources (2026-11-19)
`_elements` cuts list payloads ~80% but returns partial resources. **Decision:** list copies are display-only; saving
refuses `SUBSETTED`; `_elements` on multi-type searches must be type-qualified.

## D-008 — Problems unless explicitly social (2026-11-19)
Grouping by SNOMED semantic tag hid Prediabetes and obesity ("findings"). **Decision:** everything is a problem
unless its code is on an explicit social/administrative allow-list; unknowns default to problem.

## D-009 — Phoenix brand: warm, local, OPD-tough (2026-11-19)
**Decision:** cream/maroon/turmeric, kolam motif, DM Serif Display + Mukta Malar, 16 px body, 44 px targets; restyle
via tokens, never by editing Lovable's UI primitives.

## D-010 — Queue as home; visit = Appointment + Encounter (2026-11-19)
**Decision:** `/` is the queue for all roles. Appointments carry booking and the token; Encounters carry the visit
from check-in, with `statusHistory` timestamps for waits. Clinic-local time (Asia/Kolkata), instants compared as
instants. One `_include`/`_revinclude` request loads the queue.

## D-011 — Role switcher, not authentication (2026-11-19)
Real login is out of scope for the challenge. **Decision:** a per-device role switch that only changes which actions
are shown; documented as a known gap in security.md.
**Superseded by D-032 (2026-11-21):** sign-in, and the server enforces the role.

## D-012 — Clinic's own demo patients alongside Synthea (2026-11-19)
Synthea patients are US records. **Decision:** add ten invented Pondicherry patients (MRN `SWC-01xx`, tagged
`demo-cast`) for the demo story; keep Synthea patients as "registered earlier, records from other facilities".

## D-013 — Initials live in `name.text`, not `name.prefix` (2026-11-19)
Tamil Nadu / Kerala names often have an initial and no family name (`M. Maragatham`). `HumanName.prefix` means
titles (Mr., Dr.). **Decision:** family name is optional; the display form goes in `name.text` (initials + given +
family) and the app shows `name.text` first; `given`/`family` stay as entered. **Consequence:** an unchanged name
is never rewritten, so Synthea names keep their shape.

## D-014 — Vitals saved as one FHIR transaction (2026-11-19)
Recording vitals writes up to eight Observations and moves the Encounter on. **Decision:** one `transaction`
Bundle (Observations with `urn:uuid` fullUrls, Encounter `PUT` with `ifMatch`). **Consequence:** one request per
save in the network tab, and all or nothing — a stale visit (409) saves no orphan Observations.

## D-015 — Temperature typed in °F, stored in °C (2026-11-19)
Indian clinics commonly measure in °F; FHIR vitals and the existing charts use `Cel`. **Decision:** the form defaults
to °F with a per-device °C toggle; the value is converted and stored in °C to one decimal. The queue line shows the
device's unit; charts stay in °C.

## D-016 — Asian BMI cut-offs (2026-11-19)
WHO's Asian cut-offs (used in Indian practice) put overweight at ≥ 23 and obese at ≥ 25 kg/m². **Decision:** the
normal band is 18.5–22.9, and the BMI category in the form uses these cut-offs; the chart says so.

## D-017 — Clinical y-axis ranges, not auto-scaling (2026-11-19)
Auto-scaled axes made a 0.1 °C change fill the chart. **Decision:** a fixed adult range per vital
(`VITAL_RANGES` in `clinical.ts`), widened only to fit an outlying reading, with the normal band shaded; weight and
height centre on the latest value ± 10. Paediatric ranges are out of scope.

## D-018 — Queue vitals via `_revinclude:iterate` (2026-11-19)
The queue row shows the visit's vitals after every 15 s refetch. **Decision:** add
`_revinclude:iterate=Observation:encounter` to the existing day request rather than a second request. **Consequence:**
still one request; its payload grows by the day's vitals (about eight small Observations per triaged visit).

## D-019 — Reminders are deterministic rules before any AI (2026-11-19)
The doctor needs "what to check today" in seconds, and judges need to trust it. **Decision:** "Check during this
visit" is nine illustrative, deterministic rules (`src/lib/reminders.ts`, R1–R9) over data the page has already
loaded, each citing its values and linking to its source records, at most five, safety first, labelled
"Rule-based reminders · verify before acting". A test never on record counts as overdue (R1, R3). The rules are
applied exactly as written, so on the demo day they fire a little more often than the spec's expected list
(e.g. Subramania Iyer also gets R3, Karthikeyan R1 and R3). **Consequence:** reliable, testable (one test per rule),
no extra request; the optional MedGemma stage (06) sits on top of this layer rather than replacing it.

## D-020 — The visit note is a DocumentReference of type Outpatient Note (2026-11-19)
**Decision:** finishing a visit saves the three notes as one `DocumentReference` (LOINC 34108-1 Outpatient Note,
`text/plain` base64, `context.encounter`, author Dr. Anu), diagnoses as `Condition` (`encounter-diagnosis`,
provisional when suspected) and medicines as `MedicationRequest`, together with the Encounter and Appointment
updates in one transaction. Problems already on the list are confirmed ("Reviewed, still active: …" in the note),
never re-created. **Consequence:** the visit leaves a standard, queryable record (also how Synthea stores its notes),
all or nothing.

## D-021 — Patient page loads with parallel GETs, not a FHIR batch (2026-11-19)
Measured on the production bundle (Nitro `node-server` build on CT110, cold loads, Fathima). In the browser over
HTTP/1.1 the eight GETs ran in two waves (six connections per host): 541 ms median vs **326 ms** for one `batch`
POST of the same searches. Without that connection cap (as on Lovable's HTTP/2), they tie: **279 ms** parallel vs
283 ms batch, and the slowest single search alone takes 279 ms. **Decision:** keep parallel GETs. **Consequence:**
same total time in production, but the header and tiles render as soon as their own search returns instead of
waiting for the slowest; each query keeps its own cache entry, error state, retry and hover prefetch; GETs stay
visible one per resource in the network tab. Revisit if the deployment ever serves HTTP/1.1.

## D-022 — The doctor's follow-up is a proposed Appointment (2026-11-19)
The doctor knows *roughly when* ("in about 2 weeks", "BP review"); the desk knows the diary. **Decision:** Finish
visit adds an `Appointment` with `status: proposed`, `appointmentType` FOLLOWUP, a `requestedPeriod` window (± 2
days, ± 1 for 3 days), the reason, both participants `needs-action` and `supportingInformation` → the Encounter, in
the same transaction. The desk turns it into `booked` (start/end) at checkout or from "To book"; the token is given
on the day, at check-in, like every visit. **Consequence:** standard FHIR, no custom task list; the queue's one
request picks follow-ups up with `_revinclude:iterate=Appointment:supporting-info`; unbooked follow-ups are one
search (`status=proposed&appointment-type=FOLLOWUP`).

## D-023 — Payment recording is off by default (2026-11-19)
Practitioners in India are often reluctant to let software know their income. **Decision:** a clinic setting on the
`Organization` (`payment-recording`: off · paid-flag · amounts; `default-fee`), Off when absent. Off records nothing;
paid-flag records an `Invoice` with no amount; amounts adds `totalGross` and Cash/UPI. The Invoice links to the
visit with an extension (`invoice-encounter`), since R4 Invoice has no encounter element. **Consequence:** the
clinic decides what Phoenix knows; "Collected today" exists only in amounts mode and only for the front desk.

## D-024 — A visit is done at checkout, not when the doctor finishes (2026-11-19)
The doctor's time is for patients; the slip, the follow-up booking and payment happen at the desk afterwards.
**Decision:** Finish visit sets the Encounter `finished` and leaves the Appointment `arrived` (stage **Checkout**);
**Complete checkout** sets it `fulfilled`, in one transaction with the follow-up booking and the Invoice. The queue
row's quick "Finish visit" now opens the Finish panel. **Consequence:** the queue shows who still needs the desk;
"Done" means the patient has left with their slip. Visits finished before this change were already `fulfilled` and
read as Done.

## D-025 — Medicines by generic name from a small local catalogue (2026-11-20)
A doctor types the same thirty medicines all day; a picker saves seconds and spelling, but brand lists are huge,
change often and push one manufacturer. **Decision:** `src/data/medicines.json` (written by Claudio; 110 common
Indian OPD medicines by **generic name**, with form, route, category and a typical **adult** default dose) is
searched locally, word-prefix, at most eight results. Picking fills the structured dosage row; the doctor can
change anything, and free text always works (generic "dose" row). No codes are claimed for the medicines
(`medicationCodeableConcept.text` only); routes and sites are SNOMED CT checked on tx.fhir.org. **Consequence:** no
request while typing; the catalogue is demo data, not a formulary or prescribing guidance — no stock, brands,
interaction or dose checks (out of scope).

## D-026 — Reminder actions add checks and advice, never diagnoses or medicines (2026-11-20)
The reminders know an HbA1c is due; they do not know what the patient has. **Decision:** inside Finish visit, each
reminder offers only *investigations* (ServiceRequest, `reasonReference` → the Condition / Observation behind the
reminder), a *note to plan* (the reminder's title and why line) or a plain *advice* sentence appended to Plan /
advice. No action creates a Condition or a MedicationRequest; the doctor decides what a result means and what to
give. Buttons read "Added ✓" and are undone by removing the item. **Consequence:** the rules stay suggestions with
provenance; everything is saved in the one finish transaction.

## D-027 — "Send out and recall" is Encounter `onleave` with a recall extension (2026-11-20)
A GP sends a patient out and calls them back (nebulisation, observation after an injection, a rapid test,
dilation drops). **Decision:** use FHIR R4's own status for a temporarily absent patient, `Encounter.status =
onleave`, with `statusHistory` appended, and one complex extension `…/StructureDefinition/recall` (`recall-at`,
`recall-reason`), removed on Call in. One `PUT Encounter` with `If-Match`, optimistic like every status change.
**Consequence:** the queue reads it from the request it already makes; due recalls go to the top of Ready for
doctor and Call next takes them first; average wait stays arrival → first call-in. The Finish visit draft is kept in
memory per visit while the patient is out (lost on reload).

## D-028 — Front-desk swimlanes are a view over the one queue request; buttons, not drag (2026-11-20)
Mr. Sheikh thinks in stages (booked, needs vitals, with the doctor, to pay), not in the doctor's list. **Decision:**
lanes for the front desk only (the doctor keeps the list), computed by `groupByLane` from the same day query — no new
request, the same 15 s refresh. Every move stays a deliberate button that makes one FHIR write; no drag-and-drop
(a drop is easy to make by accident and hard to make accessible). **Consequence:** performance is unchanged; a card
shows only the desk's next step, rarer actions sit in a More menu.

## D-029 — The patient-facing view gets a payload; it never fetches (2026-11-20)
The patient at the desk should check what is typed and see what to pay and how to take the medicines, but a counter
is semi-public. **Decision:** staff screens build a minimal display-only payload (`counter.ts`) and show it in a
full-screen overlay, or send it over `BroadcastChannel` to a `/counter` window when one answers a ping within 300 ms.
The view never calls FHIR, carries no ids, diagnosis, notes or vitals, and clears after 60 s. **Consequence:** zero
requests for the counter, no patient data in URLs, and the same features with or without a second monitor.

## D-030 — Letterhead in standard elements first; hours on `Location.hoursOfOperation` (2026-11-20)
**Decision:** clinic name, short name, address and contacts on the Organization (`name`, `alias`, `address`,
`telecom` with ranked URLs), the doctor's qualifications and registration on the Practitioner, opening hours on the
OPD Location; only the tagline is an extension. One request loads all three (the clinic profile, also the source of
the write references); Settings saves the changed ones in one transaction with `ifMatch` on each. Slots come from the
hours, with the old fixed sessions as the fallback. **Consequence:** another FHIR client reads the clinic's identity
and hours without knowing Phoenix; booking needs no extra request.

## D-031 — Images are re-encoded in the browser and served raw through the proxy (2026-11-20)
The payment QR, the letterhead banner and (Part 3) patient photos are user-supplied files on a shared, open tenant.
**Decision:** one path for all of them: decode with `createImageBitmap`, re-encode on a canvas (QR PNG, others WebP,
fixed maximum sizes, ≤ 300 KB), accept only PNG/JPEG/WebP by their bytes, never SVG; store as a FHIR `Binary` in the
same transaction as the resource that points at it (`Attachment.url = "Binary/<id>"`); show with
`<img src="/api/fhir/Binary/<id>">`, which the proxy passes through as bytes for those three types only, with
`nosniff` and an immutable cache. Verified that HAPI returns raw bytes for a non-FHIR `Accept` and resolves a
`urn:uuid` placeholder inside `Attachment.url`. **Consequence:** no EXIF or script survives, no new dependency, no
data URLs in React Query, and each image is fetched once per browser.

## D-032 — Roles enforced by the server: an allow-list, with response filtering (2026-11-21)
Until Stage 8 the role only hid buttons, and the proxy forwarded anything. A signature on a slip the front desk can
print would make that worse. **Decision:** sign-in with an HMAC-signed session cookie (Web Crypto, no new
dependency), and one pure policy (`src/lib/access-policy.ts`) applied by the proxy to every request and every
entry of a transaction or batch. The front desk gets an **allow-list** (the types and shapes it needs: patients,
visits, vitals, payment, the clinic's records read-only), not a deny-list — anything new is closed by default —
and searches that could reveal clinical data indirectly (`_has`, chains, `_filter`, includes of other types) are
refused. Responses to the desk are **filtered** as well, so a request that slipped through still can't return a
diagnosis. The doctor keeps full access except the rules for everyone (D-033). Fails closed: missing secrets →
503, never "open". **Consequences:** the desk's patient page shows the header, today's vitals and charts only and
never sends the clinical searches; the visit record moved behind `GET /api/slip/<encounterId>`, built with the
server's token and cut to the slip (the desk: the patient's latest finished visit only); vitals searches carry
`category=vital-signs` (all 682 vitals on the tenant had it). The UI hides what a role can't do as a convenience;
the server is what decides. Each page load adds one small `GET /api/session`.

## D-033 — No DELETE through the proxy (2026-11-21)
The app never deletes a record; it replaces an image by deleting the old `Binary` inside the transaction that saves
the new one. **Decision:** a top-level DELETE is refused for everyone (405), and inside a transaction or batch only
`DELETE Binary/<id>` is allowed (for the front desk, only beside the Patient whose photo it is). `_history` is
refused too (the app never uses it). Seed and cleanup scripts talk to FHIR directly with the server token and are
unaffected. **Consequence:** a stolen session can't wipe the tenant; mistakes are corrected the FHIR way
(`entered-in-error`, amended), as the app already does.

## D-034 — Prescriptions signed with a Provenance and a server HMAC; the code is the Provenance id (2026-11-21)
A signature the front desk can print could be forged onto anything, and a pharmacist must be able to check a slip
without signing in. **Decision:** after Finish visit the doctor's session asks the server to sign (`POST
/api/sign/<encounterId>`, doctor only). The server computes HMAC-SHA-256 with `SIGNING_SECRET` over a canonical
text of the slip's clinical content (`slipCanonical`: patient, visit, date, diagnoses, medicine lines,
investigations, advice, the doctor's follow-up *request* — sorted and whitespace-normalised, so the server's list
order, `meta` and the desk's later booking of the follow-up don't matter) and writes a **FHIR Provenance**
(`target` the Encounter, its Conditions, MedicationRequests, note and ServiceRequests; `signature` ASTM Author's
Signature, `sigFormat text/plain`, `data` = the HMAC). Its id is the verification code, `rx-` + the first 10
Crockford base32 characters of the HMAC (50 bits; printed `RX-XXXXX-XXXXX`; extended on a collision). Signing
unchanged content again returns the same code. Every slip, and `/verify`, recomputes the HMAC over the content *as
it is now* and compares in constant time: a match prints the signature; anything else prints "Not signed" or
"Changed after signing — re-sign required". Nobody can write a Provenance through the proxy (D-032). **Checked
first:** HAPI accepts client-assigned ids like `rx-…` on this tenant. **Consequences:** the signature proves "the
clinic's server signed this content for the doctor's session", not a legal e-signature (security.md §4); signing
never blocks finishing a visit ("Not signed — tap to retry"); a re-sign makes a new Provenance and the old one stays
as history, so an old paper copy then checks as changed.

## D-035 — The signature image is a restricted Binary, never served to the front desk (2026-11-21)
The image is what makes a slip look signed; if the desk could fetch it, it could paste it anywhere. **Decision:** the
image is a `Binary` with `meta.security` = R (restricted, v3-Confidentiality) and `securityContext` → Dr. Anu's
Practitioner, referenced from a Practitioner extension (`…/StructureDefinition/signature`). The proxy reads every
`Binary/<id>` as FHIR JSON first (where `meta.security` is), refuses a restricted one to the front desk (403, raw or
JSON, also inside Bundles), and gives it to the doctor with `Cache-Control: private, no-store`. The slip endpoint
embeds it as a `data:` URL only when the signature matches (D-034). The demo image is an invented scribble marked
"Demo signature"; a real person's signature never goes on the shared tenant. **Consequence:** every image read
decodes base64 in the Worker instead of passing HAPI's raw bytes through — measured on the tenant from CT110 for
the 21 KB payment QR: 498 ms raw vs 524 ms as JSON + decode (median of 6), i.e. about 25 ms; no other change.

## D-036 — Practice analytics in the browser, straight from the operational FHIR server (2026-11-21)
The doctor wants to know how the practice is doing (visits, waits, busy hours, diagnoses, follow-ups). For one
clinic — a few thousand visits a quarter — a second database or a warehouse is more moving parts than the question
needs (Medblocks newsletter, 20 Nov: step one is enough until it isn't). **Decision:** `/practice` queries FHIR
directly and counts in the browser: ~8 slim searches per range (`_elements` on every one; counts as `_summary=count`
in one batch; patients seen before as ids via `_has`), cached 5 minutes. Visits are anchored on the Appointment's
date through a chained search (`Encounter?appointment.date=`), because `Encounter?date` matches period overlap and
because HAPI sends the first page of a multi-page `_revinclude` search without its includes. **Budget:** spec 09
asked ≤ 1.5 MB of uncompressed JSON for the 30-day view; with comparisons that isn't reachable on HAPI (each visit's
Encounter is ~1 KB, a third of it `meta`; GraphQL is off). Bala chose to judge it on transferred (gzipped) bytes:
≈ 280 KB for 30 days, 8 searches, first chart ≈ 2 s. **When this stops being enough:** many clinics, or more than
~20k visits a quarter (the 90-day view already moves ~4.5 MB uncompressed), or questions across clinics — then add
an analytics store fed from FHIR (a lake / `$export` into columnar tables, as Sidharth's article describes) and
keep the operational server for care.

## D-037 — Demo history from a seed with its own tag (2026-11-21)
A dashboard over one demo day shows nothing. **Decision:** `scripts/seed-demo-history.mjs` writes 60 clinic days
before today (never today or later) of finished visits shaped exactly as the app writes them, every resource tagged
`demo-history` — a tag of its own, so `seed-demo-day.mjs --clear` (which starts from `demo`-tagged Appointments;
tested) can never touch history, and `--clear` of history deletes only that tag and never a cast Patient.
Generated patients continue the `SWC-` series; ~450 rather than ~350, because "new" means a patient's first visit
and ~25% new at 20–40 visits a day needs that many people. Six cast members whose stories allow it get one or two
past visits with vital signs on the trend between their authored readings and today's, and **no Conditions** (a
repeat encounter-diagnosis would show twice in their problem list on the demo patient page). Follow-ups that would
have been booked for a day after today are left out (history never writes the future); the unbooked share stays
`proposed` (~60); the desk's "To book" list shows those within 14 days of today and keeps older ones behind
"Show older (n)". Seeding: ~7,900 resources in ~80 transactions of ≤ 100
entries, ~65 s. Clearing deletes patient by patient in reference order (HAPI refuses a transaction that deletes a
chain of visits and follow-ups, 409) as batches, then searches again without HAPI's cache and repeats until the
tag is gone (HAPI has answered 204 to batch deletes that didn't happen).

## D-038 — FHIR JSON leaves the proxy as `application/json` so the edge gzips it (2026-11-22)
Measured on the live app (Claudio, 22 Nov): `/api/fhir` responses travel uncompressed — `application/fhir+json`, no
`Content-Encoding`, `Patient?_count=20` 48.1 KB on the wire for 47.8 KB of JSON, the 30-day practice view 3,460 KB.
The same Worker's `application/json` answers *are* gzipped by the host's Cloudflare edge (`/api/login-info`, 360 B
→ `content-encoding: gzip`, 236 B; probed 22 Nov); the edge compresses by type and `application/fhir+json` isn't on
its list. Compressing in the route instead (CompressionStream + `Content-Encoding: gzip`) is what the spec preferred,
but the host template forbids it in `src/server.ts` ("the body gets encoded twice and renders garbled": a Worker
compresses a body whose response names a Content-Encoding unless told `encodeBody: "manual"`), and a garbled answer
could only be found after publishing. **Decision:** the proxy sends FHIR JSON as `application/json; charset=utf-8`
(`clientContentType`, `src/lib/fhir-proxy.ts`), including the OperationOutcomes it writes itself; the body is the
same FHIR JSON and the client never reads the response type. The route never compresses and never sets or forwards
`Content-Encoding`/`Content-Length`; raw Binary images keep their image type, 204/304 have no body. Upstream,
`fetch()` asks HAPI for gzip itself (`Patient?_count=20`: 5.9 KB on the wire for 49 KB) and decodes before the
tenant scrubbing and the front desk's filtering. `/api/slip`, `/api/session`, `/api/verify`, `/api/sign` and
`/api/login-info` were already `application/json`. **Expected:** the 30-day practice view's 9 requests,
3,457 KB of JSON, become ≈ 264 KB (gzip -6 of the same bodies, measured on CT110). The edge only offers gzip here
(a `br`-only request gets no encoding). **If the edge does not compress after publishing:** revisit with
CompressionStream and `encodeBody: "manual"`, verified on the live host before relying on it.

## D-039 — Follow-up call outcomes live on the proposed Appointment; Declined is its own outcome (2026-11-23)
The desk calls patients whose follow-up is due or overdue (spec 09c B) and needs to record what happened without a
new resource type or a second request. **Decision:** each call adds one line, "23 Nov 2:10 pm · No answer · front
desk", to the proposed follow-up's **`Appointment.comment`** in one `PUT` with `If-Match`. The spec said `note`, but
R4 Appointment has no `note` (it is R5) and HAPI drops an unknown `note` without an error — verified on the tenant
(23 Nov): `note` gone on read-back, `comment` kept. **No answer** keeps the follow-up `proposed` (the list shows the
last attempt, "Tried 23 Nov, no answer"); **Declined** (after a confirm) also sets it `cancelled` with
`cancelationReason.text` "Patient declined follow-up". Other cancellations stay out of the dashboard; a declined one
is its **own outcome** — not missed, not overdue — in the follow-ups bar and table and in the base of "Follow-ups
kept" (so recording declines can't raise the rate). Booking an **overdue** follow-up offers the next 14 open days
from today and books the follow-up itself (still `FOLLOWUP`, window kept), so it counts as kept when the patient
comes. Appointment is already a desk resource; the proxy needs no change.

## D-040 — The patient list is sorted `given,_id` and asks for the total (2026-11-23)
"Load more" kept appending the same patients. Measured on the tenant (473 patients): HAPI pages this search with
`_offset` links and runs the query again for every page; with no `_sort` the order differs between runs, so the
pages overlapped — 473 rows, 395 unique (78 repeated, 78 never shown) — **with or without** `Cache-Control:
no-cache`. Sorting fixes it, but not every sort works: any sort with both `family` and `given`
(`family,given,_id`, `family,given`) silently returned **44 of 473** with no error; `family,_id` and `given,_id`
paged all 473 exactly once; `family,_id` puts everyone without a family name (many Tamil-style names) last, in id
order. HAPI also leaves `Bundle.total` out of a first page unless `_total=accurate` is sent (same latency, ~290 ms).
**Decision:** `Patient?_count=50&_sort=given,_id&_total=accurate&_elements=…` (name or MRN search added), pages only
through the server's `next` link, `no-cache` only on a first page within 60 s of a patient save on this device
(HAPI's search-cache window), deduped by id in the browser as a safety net, and "Load more" only while there is a
`next` link and fewer than the total are shown. Any new paged search gets a `_sort` ending in `_id`, measured first.

## D-041 — Demo mobiles in the 5-series (2026-11-23)
The desk's call list is pointless in the demo if nobody has a number, and invented 6–9 numbers could belong to real
people. **Decision:** demo mobiles are `+91 50000 0xxxx` (xxxx = the MRN's number, `demoMobile` in
`scripts/lib/demo-cast.mjs`): no Indian mobile starts with 5. The cast all have one; generated history patients with
an even MRN do (226 of 452). `seed-demo-patients.mjs` sets them; `seed-demo-history.mjs --add-mobiles` adds them to
an already-seeded tenant (one `PUT` with `If-Match` each, only where no phone is on record). The patient form still
requires 6–9 for a typed or changed number, but no longer re-checks a stored number saved back unchanged
(`keepMobile`, like `keepBirthDate`), so a demo number never blocks another edit.

## D-042 — One follow-up call per patient; older requests are superseded, not declined (2026-11-23)
A patient can have several open follow-ups (a visit asked for one, a later visit asked again before the first was
booked). One row each made the desk call the same person twice. **Decision (spec 10a, Task 0):** the call list groups
by patient; the row is led by the **newest request** (latest `created`, then the later window), with "2 follow-ups"
and the reasons. **Book** books that one and closes the older ones as `cancelled` with `cancelationReason.text`
"Superseded by a later follow-up"; **No answer** and **Declined** record the call on all of them. Several follow-ups
save in one `transaction` (a `PUT` + `ifMatch` each), so a change on another device saves nothing. **Consequence:**
the dashboard counts a superseded follow-up as neither kept nor missed (it already leaves out cancellations that
aren't Declined); "newest" means the doctor's latest request, which can have the earlier window.

## D-043 — The help is Markdown in the repo, rendered by a parser for exactly its subset (2026-11-23)
Judges and new staff need help inside the app, and the text must change with the app. **Decision (spec 10a):**
`docs/help/help.md` is the single source, imported at build time (`?raw`) and parsed by `src/lib/help.ts` — headings
with role tags, paragraphs, one-level lists, bold, italics, code — into React elements, never HTML strings, with no
Markdown library (no new dependency). Anything outside the subset throws, and a test parses the real file, so a
broken help fails the build's tests instead of rendering wrong. **Consequence:** `/help` and `/tour` make no FHIR
requests; a change that renames a button or a flow updates `help.md` in the same branch (AGENTS.md).

## D-044 — The queue's day search is one page sized for its includes, completed by plain searches when full (2026-11-23)
HAPI counts `_include`/`_revinclude` results against `_count` and drops what doesn't fit, with no `next` link; a
search with includes that spans pages gets none on page 1 (scar-tissue, 21 and 23 Nov). At `_count=200` a 40-visit
day with full vitals (460 entries) came back as 200: no Patients at all, 17 of 40 Encounters, 135 of 320 vitals.
**Decision (spec 10b):** one page of `_count=1000` (~80 visits at ~12 entries), still ONE request on a normal day.
If the page comes back full, or an included Observation or follow-up points at an Encounter that isn't there, the
includes are fetched again without includes — Encounters by appointment and missing Patients by id, then the vitals
and follow-ups of those Encounters (paged, sorted by `_id`) — two more round trips, only then. A Patient missing on
its own is fetched by id. **Consequence:** a day past ~80 visits costs 3 round trips instead of 1; more than 1000
appointments in a day (not a single-doctor clinic) would still need paging of the matches.

## D-045 — The health network is simulated on the server; records are linked, never merged (2026-11-24)
The challenge's 10 Synthea patients sat in the clinic's register with years of other hospitals' visits, as if the
clinic owned them; in India's network (ABDM) another facility's records reach a clinic only through the patient's
consent. **Decision (spec 10, Bala: F3 (a) strict):** the Synthea patients stand for records at another facility,
"Synthea General Hospital". The network's index (`src/data/network.json`: FHIR id, demo ABHA address `…@sbx` and
number `91-0000-…`) lives on the server only. Discovery is patient-initiated: `POST /api/network/discover` with the
ABHA the patient gives returns a minimal profile, read with the server's token, audited. The proxy refuses every
request that points at a network patient and drops their records from every response, for both roles — the
network `Patient` included. Swasthya's register is `managingOrganization` = Swasthya. A local record is linked to
the network record (`Patient.link`, type `seealso`), never merged: each keeps its own address. **Consequence:** the
Week 1 "list all patients" is met by Swasthya's register; judges meet the network through the consent story
(Clarinda is seeded; Eliseo Nader can be linked at the desk); the shared tenant stands in for ABDM's gateway.

## D-046 — Consent is a FHIR `Consent`, enforced in the proxy and in `/api/shared` (2026-11-24)
**Decision (spec 10 E–G):** the patient's choice is an R4 `Consent` (scope patient-privacy, category LOINC
59284-0, `provision` permit for v3-ActReason TREAT, Swasthya as recipient, `class` = the resource types,
`dataPeriod`, `period`, a nested `deny` of curated sensitive codes; performer the patient or a `RelatedPerson`),
written only by `POST /api/consent` in one transaction with `Patient.link` and the ticked details. Three presets
(all · last 12 months · details only), each leaving sensitive records out, for 30 days, agreed by the patient; the
detailed screen for anything else. The demo OTP is stateless on the server: HMAC-signed challenge and proof tokens,
wrong tries counted as AuditEvents. The doctor's view is server-side: `/api/shared` re-checks the Consent on every
call and returns display rows, never FHIR resources. **Consequence:** the browser can never widen a consent; expiry
follows the server clock (a browser clock shift doesn't simulate it); one request and one AuditEvent per opening.

## D-047 — Shared records stay out of the clinic's record and its statistics (2026-11-24)
The patient consented to *treatment at Swasthya*, not to analysis. **Decision (spec 10 F2):** shared records appear
only in the "From other facilities" panel, labelled with facility and date ("Not part of Swasthya's record"); they
are never merged into problems, medicines, reminders, vitals charts, the slip or the dashboard (the dashboard is
anchored on Swasthya's Appointments, D-036, and the proxy drops network records anyway). Anything the doctor relies
on is copied into her own note, which is Swasthya's.

## D-048 — The demo clinic clock: session-anchored, env-gated (2026-11-27)
Judges open Phoenix at any hour from anywhere; at 02:00 IST a real clock shows a closed clinic. **Decision (spec 12
0.1):** with `DEMO_CLOCK_START` set, each sign-in starts a clinic clock at that time on today's clinic date and runs
it at real speed. The anchor lives only in the signed session cookie (no other storage), so the server and the
browser compute the same time and a new sign-in starts a new clock. One `clinicNow()` replaces every "now in the
clinic"; expiry and caches stay real. Unset, it is real time — the real-clinic mode. Accepted: two judges signed in
at different times see different clocks on one queue.

## D-048a — The demo clock survives sign-out; consent tolerates other devices' clocks (2026-11-29)
With a new clock at every sign-in, the desk recorded a consent at 11:06, the doctor signed in on the same browser at
"11:00", and the panel said "Sharing ended" (the consent hadn't started yet by the doctor's clock). **Decision (spec
13, approved by Bala):** one cookie, `phoenix_session`, carries the anchor. Sign-out replaces the session with a
signed-out cookie holding only the anchor (HMAC-signed, no role, so every route treats it as not signed in); a
sign-in reads the anchor from whatever `phoenix_session` the browser has, reuses it when it is for today's clinic
date, else starts at `DEMO_CLOCK_START`. Every response sets at most one cookie: a second `Set-Cookie` is dropped by
the Node dev server (Node 20 `writeHead` after Vite's CORS `setHeader`), so two cookies would behave differently in
dev and on Workers.
Across devices the clocks still differ, so a consent whose period starts later the same clinic day counts as in
force (`/api/shared`, the consent panel, the sharing status), and Practice's waits and consult lengths clamp at 0.
Unset env: real time, unchanged.

## D-049 — The nightly job closes, restores and reseeds; closed days become history (2026-11-27)
A demo tenant that judges use for days fills with half-finished visits and edited cast members. **Decision (spec
12 0.2):** `scripts/nightly.mjs` on CT110 at 00:05 IST (hourly retry) closes every open day up to 7 back the way the
clinic would have (no-show; finished at the session's close; checkout paid as the desk records it), so Practice's
7 and 30 days keep filling with real-looking history; restores the cast's demographics field by field; seeds the
morning at the demo clock's start with seed-demo-day's own code. Idempotent, `If-Match` on every update. The
judged app never depends on it: if CT110 is down, nothing is seeded.

## D-050 — Demo ABHAs are freed nightly; judges' patients are kept and unlinked (2026-11-27)
Seven demo ABHAs are offered to judges, and an ABHA may belong to one patient only (checked by the form and again by
the proxy, by the address and its number). **Decision (spec 12 0.3):** each night every local patient holding a
demo ABHA — except Clarinda and Ezekiel (`SWC-0901/0902`), who are part of the story — has its consents ended,
`Patient.link` and the ABHA removed. The patient stays: judges may come back to what they made.

## D-051 — The MRN is assigned on the server, unique under concurrency (2026-11-28)
Patients registered in the app had no clinic number, so the register and the slip identified them by name alone.
**Decision (spec 12 A1):** the proxy stamps every Patient it creates (a POST, or POST entries of a transaction) with
the next `SWC-NNNN`, replacing any the browser sent. The last number lives in one `Basic` resource
(`…/id|mrn-counter`, extension `mrn-last`), read and advanced with `If-Match`; a concurrent writer makes the PUT
fail (HAPI: 409) and the loser reads again and retries; a first-ever race on creating the counter is a conditional
create, the loser's 409 ignored. A number whose Patient then fails to save is skipped, never reused. Chosen over a
search for the highest MRN (racy) and over client-side numbering (any browser could pick one). Scripts use the same
counter (`scripts/lib/mrn.mjs`, kept equal by a test).

## D-052 — Consent shows differences, and keeps the clinic's phone and address by default (2026-11-28)
Linking the wrong person's records is the worst failure of the network. **Decision (spec 12 A2):** before the code,
the found card compares the registered name (initial + family), birth year and sex with the record and asks for an
extra tick when any differ; after the code (the patient has shown the ABHA is theirs), the OTP check returns what
copying each detail would change — computed with the same `linkAndCopy` that saves it — so the desk sees old → new
before asking. Name, birth date and sex default to the record's; phone and address are only ever added, and only
when ticked.

## D-053 — No bulk export of patient data (2026-11-28)
A "download the patient list" (CSV, with or without a password) was asked for. **Decision (spec 12):** not doing it.
Under DPDP, data leaves one patient at a time, for that patient's care, with an audit record (the slip, the shared
panel); a register export is a breach waiting to be emailed. See security.md.

## D-049a — Closed days are topped up to a history-like volume (2026-11-28)
After the 60-day history ended, only demo mornings (13 visits) followed, so Practice's 7 days read "Visits 38
▼80%": a collapsing clinic. **Decision (spec 12 C-1):** the same generator that wrote the history tops every closed
clinic day up to its weekday target — once for the gap (`--fill-to`), then nightly for each day closed. Deterministic
per date, idempotent (a day with history is left alone), new patients numbered from the MRN counter, no follow-up
proposals (nothing would keep them). The demo's own visits count toward the target.

