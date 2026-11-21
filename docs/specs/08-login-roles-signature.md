# Spec 08 — Login, roles the server enforces, and the doctor's signature

| | |
|---|---|
| Author | Claudio (Bala's request, 20 Nov: "a signature … with appropriate safety to ensure no abuse by Mr. Sheikh") |
| Implementer | Codio (CT110) |
| Branch | `stage8-security`, from `github/main` (0.10.1) |
| Judging criteria served | 5 Business use case (a clinic can actually trust it) · 3 Deployed (no open proxy) · 2 Performance (no regressions) |
| New dependencies | **None.** Sessions and signing use Web Crypto (`crypto.subtle`, HMAC-SHA-256), available in the Workers runtime and Node 20 |
| Status | Draft for Bala's review |

## Why

Until now the role switcher only **hides buttons**: anyone with the URL can read every diagnosis, change Settings,
or delete the tenant through `/api/fhir/*` (security.md, "Known gaps"). A signature on a slip that the front desk
can print would make that worse: it could be forged onto anything.

This stage makes three promises, and the **server** keeps them, not the UI:

1. **Nobody gets in without signing in.** Two accounts: Dr. Anu (doctor, admin) and Mr. Sheikh (front desk).
2. **The front desk sees what the front desk needs**: demographics, today's visits, vitals, payment. Not diagnoses,
   notes, medicines or history. Settings belong to the doctor.
3. **The signature appears only on prescriptions the doctor finalised, unchanged since**, and every printed slip can
   be checked by a pharmacist.

## Operator steps (Bala, before Codio starts)

Add four secrets in **Lovable → Secrets** *and* to CT110's `.env.local` (Codio never prints them):

| Secret | What | Example to generate |
|---|---|---|
| `SESSION_SECRET` | Signs the session cookie | `openssl rand -base64 32` |
| `SIGNING_SECRET` | Signs prescriptions (separate from sessions, so rotating one doesn't void the other) | `openssl rand -base64 32` |
| `DOCTOR_PASSWORD` | Dr. Anu's demo password | a short phrase |
| `FRONTDESK_PASSWORD` | Mr. Sheikh's demo password | a short phrase |

And one **non-secret** setting: `DEMO_SHOW_PASSWORDS=true` (judges must be able to sign in as either role).

---

## Order of work and checkpoint

1. **Part 1 — A, B, C** (sign-in, sessions, the proxy enforcing roles). **Checkpoint:** docs + changelog + report
   section, push, tell Bala. He may release it (0.11.0) while you continue.
2. **Part 2 — D, E, F** (slip endpoint, signing with Provenance, signature upload).
3. **Part 3 — G, H** (public verification page, docs).

---

## Task A — Sign-in and sessions

1. **`/login`**: two large cards, "Dr. Anu Darshini · Doctor" and "Mr. Sheikh Rahman · Front desk", each with a
   password field and Sign in. Clinic name and letterhead line at the top (Organization name, no data before login
   beyond that).
   - When `DEMO_SHOW_PASSWORDS=true`, a turmeric banner: *"Demo clinic — passwords are shown so judges can try both
     roles. A real clinic sets its own."* and each card shows its password. Otherwise nothing is shown.
2. **`POST /api/session`** (server route): body `{ role, password }`. Compare **SHA-256 digests** of the given and the
   configured password with a constant-time compare. On failure: wait 500 ms, answer 401 "Wrong password" (never say
   which part was wrong). On success: set the cookie, answer `{ role, name }`.
3. **The cookie** `phoenix_session`: `base64url(payload).base64url(HMAC-SHA-256(payload, SESSION_SECRET))`, payload
   `{ role: "doctor" | "frontdesk", iat, exp }` with **12 h** expiry. `HttpOnly; Secure; SameSite=Lax; Path=/`.
   (`Secure` is dropped only when the request is plain `http://` on localhost — CT110 dev.)
4. **`GET /api/session`** → `{ role, name, exp }` or 401. **`DELETE /api/session`** → clears the cookie (Sign out).
5. **Fail closed.** If `SESSION_SECRET` or a password secret is missing, `/login` says *"Sign-in is not configured
   on this server — ask the administrator"* and the proxy answers 503 to everything. Never fall back to "open".
6. Pure functions in **`src/lib/session.ts`** with tests: `signSession`, `verifySession` (bad signature, expired,
   malformed, wrong role all → null), `passwordMatches`. Web Crypto only.
7. **App shell:** the role switcher is **removed** (D-011 is superseded). The shell shows the signed-in person and
   **Sign out**. The client learns its role from `GET /api/session` (one small request per page load, cached for
   the session; React Query key `["session"]`). No session → redirect to `/login?next=…`.
8. `/counter` stays reachable without login (it makes no FHIR requests and shows only what a signed-in staff
   screen sends it). `/verify` is public (Task G).

## Task B — The proxy enforces roles

All policy lives in **`src/lib/access-policy.ts`** (pure, table-driven tests), used by `src/lib/fhir-proxy.ts`.

### B1. Every request

- **No valid session → 401** OperationOutcome, nothing forwarded.
- **State-changing requests** (POST/PUT/DELETE) must carry an `Origin` header equal to the request's own origin
  → otherwise 403 (cross-site request forgery guard, on top of `SameSite=Lax`).
- **Top-level `DELETE` is refused for everyone (405).** The app never deletes through the proxy except replacing an
  image inside a transaction (B3). Seed scripts talk to FHIR directly and are unaffected.
- **Nobody may write `Provenance` or `AuditEvent` through the proxy** (only the server endpoints in Part 2 write them,
  with the server's own token) → 403. Otherwise a signature record could be forged from the browser.
- `_history` (any form) → 403 for everyone. The app never uses it.

### B2. What each role may do

| Resource | Doctor | Front desk |
|---|---|---|
| Patient | read, write | read, write (registration, edit, photo) |
| Appointment, Encounter | read, write | read, write (booking, check-in, vitals, checkout) |
| Observation | read, write | **read/write only `category=vital-signs`** |
| Organization, Location, Practitioner, PractitionerRole, Schedule, Slot | read, write | **read only** |
| Invoice | read, write | read, write |
| Binary | read, write (images, Task F2 rule) | read images; write only inside a Patient transaction (photo) |
| Condition, MedicationRequest, Medication, AllergyIntolerance, DocumentReference, ServiceRequest, DiagnosticReport, Procedure, Immunization, CarePlan, everything else | read, write | **no access** (403) |

- **Front desk searches** may not use `_has`, chained parameters (`subject:Patient.name`), `_include`/`_revinclude`
  to a type they can't read, or `_filter` → 403. (`Patient?_has:Condition:patient:code=…` would otherwise reveal who
  has a diagnosis without reading a Condition.)
- **Responses are filtered too** (defence in depth): for the front desk, the proxy parses every Bundle and **drops
  entries of types they can't read** and Observations that aren't vital signs, and fixes `total` only if present.
  The queue's `_revinclude:iterate=Observation:encounter` keeps working for the desk because vitals stay.
- The **doctor** keeps full read/write except the B1 rules.

### B3. Transactions and batches

`POST /` with a `transaction` or `batch` Bundle: the proxy checks **every entry** (method + URL + resource type) against
the same table, as if it were a separate request, and refuses the whole Bundle (403, naming the first offending
entry) if any entry fails. `DELETE` entries are allowed **only** for `Binary/<id>` (image replacement). Front desk
transactions that exist today (vitals save, check-in, checkout with Invoice and follow-up booking, patient save with
photo) must all pass — list each in the tests.

### B4. UI follows the policy (convenience, not security)

- Settings (gear) is shown to the **doctor only**; `/settings` redirects the desk to `/`.
- The patient page for the **front desk** shows the header, demographics, contact, today's visit and vitals only —
  no Conditions, Medications, Labs, History, Notes tiles, and it **does not send** those searches (no 403s in the
  console from normal use). Front desk role should produce **zero** 403s in the network tab during a normal day.

## Task C — Part 1 verification and docs

Headless, both roles, demo day **2026-11-26**:
- Not signed in: `/` → `/login`; `GET /api/fhir/Patient` → 401.
- Front desk: register → check in → vitals → checkout works; the patient page sends no clinical searches.
  Then, by hand in the console: `Condition?patient=…` → 403, `Patient?_has:Condition:patient:code=…` → 403,
  `MedicationRequest/<id>` → 403, a transaction containing a Condition → 403, `DELETE Patient/<id>` → 405,
  `/settings` → redirected, PUT Organization → 403.
- Doctor: everything as today; Settings saves.
- Cross-origin POST (curl with `Origin: https://example.com`) → 403.
- Count requests: queue still **one** request per refresh; the session check adds one small request per page load.

Docs: security.md (close "No authentication", "Open proxy", "Settings without authentication" — move them to "Done",
add new rows for what remains: shared demo passwords, no per-user accounts, no login rate limit across Workers
isolates, no MFA); architecture.md (session flow, policy table); decisions.md (D-032 server-enforced roles with an
allow-list and response filtering; D-033 no DELETE through the proxy); requirements.md; CHANGELOG; operations.md
(the four secrets, how to rotate them).

---

## Task D — The slip comes from a server endpoint

Today the print page reads the visit with a client batch. The front desk can no longer read MedicationRequests or
Conditions, so the slip needs a door that opens only for this purpose.

1. **`GET /api/slip/<encounterId>`** (server route, any signed-in role) builds the slip with the server's token and
   returns **only** what the slip shows (patient name/age/sex/MRN, letterhead, date, diagnosis line, medicines lines,
   investigations, advice, follow-up, token) — the same data `visit-record.ts` builds today, moved server-side.
2. **For the front desk (Bala, 21 Nov):** only the patient's **latest finished visit**, whatever its date → otherwise
   403, and the page says *"Older prescriptions are available from the doctor — book an appointment."* (Getting an
   older record is a doctor's job: it usually means a medical history, e.g. for a referral.) A reprint of that latest
   slip is allowed and clearly labelled (D4). The doctor can open any finished visit.
3. The print page, the checkout panel's prescription summary and the counter's prescription mode use this endpoint. (The diagnosis stays on the paper slip, as on
   any Indian prescription; the counter still never shows it.)
4. **Every opening of the slip is recorded** as an `AuditEvent` written by the endpoint: type DICOM `110106` Export,
   action `R`, `entity` → the Encounter, `agent` → the role (and Practitioner/PractitionerRole), `recorded` = now. The
   first one is the **original**; every later one makes the slip print **"Copy · reprinted 21 Nov 4:12 pm by front
   desk"** in the footer. (The browser can't tell whether paper came out; we record each time the slip is opened for
   printing and say so in the docs.)

## Task E — Signing a prescription (FHIR Provenance)

1. **What gets signed:** a canonical text of the slip's clinical content — patient id, encounter id, date, diagnosis
   line, each medicine line, investigations, advice, follow-up — built by one pure function `slipCanonical()` in
   `src/lib/rx-signature.ts` (tested: same content → same text; key order, whitespace and server-added `meta` don't
   matter).
2. **When:** right after Finish visit succeeds, the doctor's browser calls **`POST /api/sign/<encounterId>`**
   (doctor only, else 403). The endpoint loads the visit, computes `HMAC-SHA-256(slipCanonical, SIGNING_SECRET)`, and
   writes a **`Provenance`**: `target` → the Encounter, its MedicationRequests, Conditions, DocumentReference,
   ServiceRequests; `recorded`; `agent` → Dr. Anu (type author); `signature[0]`: `type` ASTM "1.2.840.10065.1.12.1.1"
   Author's Signature, `when`, `who` → Dr. Anu, `sigFormat` `text/plain`, `data` = base64 of the HMAC. **Its id is the
   verification code**, client-assigned with `PUT Provenance/rx-<code>`: `code` = the first 10 base32 characters of the
   HMAC, printed as **`RX-7K2M-9QXD`** (50 bits: not guessable; check for collision and extend if one exists).
   Signing the same unchanged content again returns the existing code (idempotent). **Check first** that HAPI accepts
   client-assigned ids like `rx-7k2m9qxd5a` on this tenant; if not, stop and report (fallback: an `identifier` on the
   Provenance's target DocumentReference — ask before switching).
3. **When the slip is built** (Task D), the endpoint finds the visit's latest signature Provenance, recomputes the
   HMAC over the **current** content and compares (constant time):
   - **match** → the slip carries the signature image, "Digitally signed by Dr. Anu Darshini, 21 Nov 2026 4:05 pm",
     and "Verify: phoenix-clinic.lovable.app/verify · RX-7K2M-9QXD";
   - **no signature or no match** → **no signature image**; a clear line *"Not signed"* or *"Changed after signing —
     re-sign required"*, and the blank line for a wet signature stays.
4. **Re-sign:** on the doctor's view of a finished visit, when the slip would be unsigned, a **Sign prescription**
   button calls the same endpoint (a new Provenance; the old one stays as history).
5. A **signature failure never blocks finishing a visit**: if `/api/sign` fails, the visit is finished, the doctor sees
   "Not signed — tap to retry", and the slip prints unsigned.

## Task F — The signature image (doctor only)

1. Settings → **Signature** (doctor only): upload a PNG/JPEG/WebP of the signature (re-encoded as in Spec 07 F,
   transparent PNG ≤ 600 × 200, ≤ 100 KB). A preview, **Replace**, **Remove**, and "Last changed 21 Nov 10:12 am".
2. Stored as a **`Binary` with `meta.security` = `R` (restricted,
   `http://terminology.hl7.org/CodeSystem/v3-Confidentiality`)** and `securityContext` → Practitioner, referenced
   from a Practitioner extension `https://phoenix-clinic.lovable.app/StructureDefinition/signature`.
3. **The proxy never serves a restricted Binary to the front desk**, and serves it raw to the doctor only. To know,
   the proxy reads every `Binary/<id>` as FHIR JSON first (it carries `meta.security`), then returns the decoded bytes
   with the Spec 07 headers. (Images are ≤ 300 KB, so this costs nothing noticeable; check one and report.)
4. The slip endpoint embeds the signature as a `data:` URL **only when Task E3 matched**. Nobody else ever receives
   the signature image.
5. **Seed:** `seed-clinic.mjs --signature` uploads `scripts/assets/demo-signature.png` (written by Claudio: an invented
   scribble with **"Demo signature"** printed on it). **Never upload a real person's signature to the shared tenant.**

---

## Task G — Public verification page

1. **`/verify`** (public, no login, `noindex`): one input "Verification code" (accepts `RX-7K2M-9QXD`, `rx7k2m9qxd`,
   spaces) and Check. Also `/verify?code=…`.
2. **`GET /api/verify?code=`** (server): reads `Provenance/rx-<code>`; 404 → "No prescription with this code". Found →
   recomputes the HMAC over the visit's current content:
   - **Valid** → *"✓ Valid prescription · issued 21 Nov 2026 by Dr. Anu Darshini, Swasthya Clinic · patient F.B. ·
     3 medicines"*;
   - **Changed** → *"✗ This prescription was changed after it was signed. Ask the clinic."*
3. **Nothing clinical** on this page: no names of medicines, no diagnosis, initials only, no ids. A pharmacist compares
   the slip in hand with the issue date, the doctor and the count.
4. Answer every lookup after a fixed 300 ms (found or not), so timing reveals nothing.

## Task H — Docs

- **security.md**: a "Prescription signature" section. What it guarantees (only the doctor's session can produce it;
  any change after signing removes it; every slip opening is recorded; anyone can check a code). What it does **not**:
  anyone holding a printed slip can photocopy or photograph it, and the HMAC is the clinic's own secret, not a
  legally recognised e-signature. **Production answer:** Aadhaar eSign or a DSC (digital signature certificate) under
  the IT Act, with the doctor's own key. Add to roadmap backlog.
- **fhir-api.md**: Provenance (signature) and AuditEvent (slip opened), the restricted Binary, the new server routes
  (`/api/session`, `/api/slip`, `/api/sign`, `/api/verify`).
- **decisions.md**: D-034 prescriptions signed with Provenance + server HMAC; code = Provenance id; D-035 restricted
  Binary for the signature, never served to the desk.
- **CHANGELOG**, **requirements.md**, **roadmap.md** (Stage 8 row; Stage 9 dashboard next; backlog: **referral letter /
  medical history summary** written by the doctor from past visits — the proper way to hand over older records).

## Out of scope

Per-user accounts and password changes in the app; MFA; a nurse role; audit-log viewer screen (the AuditEvents exist,
a screen is Stage 9 or later); Aadhaar eSign/DSC; QR code on the slip (needs a library); rate limiting across Workers
isolates.

## Verification (Parts 2–3)

On a `ZZTest` patient, demo day 2026-11-26, headless, both roles:
1. Doctor finishes a visit → one `/api/sign` call → a Provenance `rx-…` exists with the right targets.
2. Front desk opens the slip → signature image, "Digitally signed…", the code; one AuditEvent. Opens it again →
   "Copy · reprinted … by front desk"; two AuditEvents.
3. Change one medicine on that visit (as doctor, via the app or a direct PUT with the server token) → the slip shows
   **"Changed after signing — re-sign required"** and **no signature image**; `/verify` says changed. Doctor re-signs
   → valid again with a new code.
4. Front desk: `GET /api/fhir/Binary/<signature id>` → 403. Doctor → the image. A browser `POST Provenance` → 403.
5. `/verify`: valid code, changed code, unknown code, malformed input; nothing clinical in the page's DOM (assert).
6. Front desk opens the patient's latest slip from an earlier day → allowed, labelled as a reprint; an **older** slip → 403
   with the "available from the doctor" message. Network: the patient page and queue request counts unchanged from 0.10.1
   apart from the session check.

Clean up: the ZZTest patient and everything it created, **including its Provenance and AuditEvents** (with the server
token; the proxy can't delete them). Restore the seeded signature. Leave the tenant clean.

---

## Codio report

### Part 1 (A, B, C — and D1–D3, pulled forward)

**Scope change agreed with Bala (21 Nov, before coding).** B's policy refuses the front desk's visit-record batch
(it searches Condition, MedicationRequest, DocumentReference, ServiceRequest), so on its own Part 1 would have broken
desk checkout and printing in a 0.11.0 release. Bala chose to pull **D1–D3** (the slip endpoint and the desk's
"latest finished visit" rule) into Part 1. D4 (AuditEvent, reprint label), E, F, G, H stay in Parts 2–3.

#### What changed

| Commit | Task | What |
|---|---|---|
| `stage8(A)` | A | `src/lib/session.ts` (+ tests): HMAC-SHA-256 cookie `base64url(payload).base64url(sig)`, payload `{role, iat, exp}`, 12 h; `passwordMatches` compares SHA-256 digests in constant time; `verifySession` → null for bad signature, expired, malformed, wrong role, missing times, issued in the future, empty secret. `/api/session` GET/POST/DELETE; `/api/login-info`; `/login`; `useRole()` now reads the session (`["session"]`) and is `null` until known; role switcher removed; shell shows the person + Sign out; gear doctor-only, `/settings` redirects the desk; `SessionGate` in the root sends signed-out users to `/login?next=…` (`safeNext` refuses other sites); the desk's patient page and hover-prefetch send no clinical searches. Vitals and latest-height searches add `category=vital-signs` |
| `stage8(B)` | B | `src/lib/access-policy.ts` (+ 91 table tests) and the proxy: 503 not configured → 401 no session → 403 bad/missing `Origin` on writes → policy → forward → desk response filter |
| `stage8(D1-D3)` | D1–D3 | `GET /api/slip/<encounterId>` (+ `src/lib/slip.ts`, tests); `visitRecordQuery` → `getSlip` |
| `stage8(C)` | C | Two fixes found while verifying (below) |
| `stage8(docs)` | C | security, architecture, decisions (D-032, D-033; D-011 superseded), requirements (CL-34, CL-35), fhir-api, operations (secrets, rotation), README, roadmap, CHANGELOG; screenshots |

#### Decisions and deviations (please check)

1. **`GET /api/login-info`** (not named in the spec): the login page needs the clinic's name and letterhead line,
   whether sign-in is configured, and (demo only) the passwords before anyone has a session. It returns exactly
   those; the clinic line is read with the server token and cached 5 min per isolate. Passwords appear only with
   `DEMO_SHOW_PASSWORDS=true`.
2. **The slip keeps the client's letterhead.** D1 lists the letterhead among what the endpoint returns; the print
   page already loads it from the clinic profile, which the desk may read, so I left it there (no extra server
   read). Easy to move in Part 2 if the signed canonical text should include it.
3. **The slip endpoint returns the existing `VisitRecord` shape, cut down** (note plan only — never complaint or
   findings; no Appointment, token kept; Patient name/sex/birth date/phone; Encounter id/status/period/subject), so
   the print page, checkout and counter needed no changes. **Unfinished visit → 409** for both roles. "Latest
   finished visit" is `Encounter?patient=…&status=finished&_sort=-date&_count=1` — it counts Synthea's history too.
4. **Policy tighter than the table, all for the desk only:** path shapes limited to `Type` and `Type/id` (no
   compartments `Patient/x/Condition`, `$operations`, `_search`, vread, conditional PUT); also refused `_query`,
   `_contained`; `_include` must resolve to a known readable target (unknown include → 403); `Binary` by id only.
   For everyone: a Bundle posted to the base must be `transaction` or `batch`; PATCH entries are refused; a body
   whose `resourceType` differs from the URL is 400 (so a Provenance can't be smuggled under another type);
   POST/PUT to any `$operation` is refused (the doctor may GET one).
5. **401 from the proxy in the middle of a day** (session expired) sends the page to `/login?next=<here>`. Sign
   out clears React Query and does a full load of `/login`. Messages for 401/403 no longer blame the FHIR token.
6. **Gaps added to security.md** beyond the four the spec named: sessions can't be revoked one by one (valid until
   expiry or a `SESSION_SECRET` rotation).
7. **Dev sign-in only on `localhost`** — as the spec says, `Secure` is dropped only for `http://` on localhost.
   At `http://192.168.0.110:8080` the browser drops the cookie and you stay on the login page. operations.md §6
   says to use `http://localhost:8080` via `ssh -L 8080:127.0.0.1:8080 dev@192.168.0.110`. **Question:** would you
   rather the dev exemption include private LAN addresses?

#### How each criterion was verified

Dev server on CT110 (`http://127.0.0.1:8080`, so the cookie could drop `Secure`), headless Chromium over CDP,
browser clock shifted to **2026-11-26** (scar-tissue). Requests counted from CDP `Network` events; server checks
with curl (passwords taken from env, never printed). Screens in `08-screens/` (demo passwords masked).

| Criterion | Result |
|---|---|
| Not signed in: `/` → `/login`; `GET /api/fhir/Patient` → 401 | ✅ `/patients` → `/login?next=%2Fpatients`; `/api/fhir/Patient` 401, `/api/session` 401, `/api/slip/x` 401 |
| Wrong password | ✅ 401 "Wrong password" after 516 ms; the doctor's password on the desk card, and `role=admin`, also 401 "Wrong password"; sign-in POST from another Origin 403 |
| Cookie | ✅ one `phoenix_session`, HttpOnly; `GET /api/session` → frontdesk, Mr. Sheikh Rahman, expires in 12 h |
| Fail closed | ✅ second dev server with `FRONTDESK_PASSWORD` blank: `/api/session` 503, `/api/fhir/Patient` 503, `/api/slip/x` 503, sign-in 503; `/login` shows "Sign-in is not configured on this server — ask the administrator" with no password fields (`login-not-configured-1280.png`) |
| Front desk: register → check in → vitals → checkout works | ✅ headless as Mr. Sheikh: New patient (ZZTest) → Book & check in → Record vitals → (doctor calls in and finishes with a diagnosis, a medicine, advice, follow-up) → Checkout panel shows the summary from `/api/slip` → Complete checkout → print page. **Zero 4xx/5xx** in the desk's network log throughout (`checkout-front-desk-1280.png`, `slip-front-desk-1280.png`) |
| The desk's patient page sends no clinical searches | ✅ requests: `/api/session`, PractitionerRole (clinic), `Patient/{id}`, `Observation?…category=vital-signs…`, the day query — 0 Condition/MedicationRequest/AllergyIntolerance/DocumentReference/labs/smoking/Encounter-history searches (`patient-front-desk-1280.png`) |
| By hand as the desk: `Condition?patient=…` | ✅ 403 "The front desk can't access Condition records." |
| `Patient?_has:Condition:patient:code=…` | ✅ 403 "…can't search by other records (_has)." |
| `MedicationRequest/<id>` | ✅ 403 |
| A transaction containing a Condition | ✅ 403 "Entry 1 (POST Condition): The front desk can't access Condition records." — nothing forwarded |
| `DELETE Patient/<id>` | ✅ 405 (doctor too) |
| `/settings` | ✅ desk redirected to `/`; no gear in the desk's shell |
| PUT Organization | ✅ desk 403; doctor 200 (unchanged body) |
| Also | desk `Observation?…category=laboratory` 403, `…category=vital-signs` 200; `POST Provenance` 403 for both roles; `_history` 403 |
| Doctor: everything as today; Settings saves | ✅ doctor's queue, patient page (all eight searches 200), Call in, Finish visit (one transaction) all as before; Settings: default fee 250 → 251 saved (PUT Organization 200), then back to 250 (200) |
| Cross-origin POST (`Origin: https://example.com`) | ✅ 403 "Cross-site request refused."; no Origin at all also 403 |
| Queue: one request per refresh | ✅ one day request in the next 16 s |
| Session check adds one small request per page load | ✅ desk queue load: `/api/session`, PractitionerRole, the day, Invoices (0.10.1: the last three); doctor: `/api/session`, PractitionerRole, the day (0.10.1: the last two) |
| Older slip (D2) | ✅ seeded patient: desk → latest finished visit 200, an older one 403 with the message; page shows a plain notice (`slip-older-front-desk-1280.png`); doctor → both 200 |
| `test`, `tsc`, `build` | ✅ 511 tests (29 files), tsc clean, build clean; no server-only names (`SESSION_SECRET`, `readAuthConfig`, `filterResponse`…) in `.output/public` |
| Lint | 30 errors / 6 warnings (baseline 32 / 6); new and changed code prettier-clean; `fhir-proxy.test.ts` formatted whole (fixing its 2 old errors) since I was changing it anyway |

**Fixes found while verifying** (`stage8(C)`): the desk's patient page left an empty right-hand column on wide
screens (now one column); a refused older slip showed "Couldn't load this visit" with a useless **Try again** (now
a plain notice).

**Tenant writes and cleanup.** Created one patient, *Eighta Desk ZZTest-Kumar* (names can't contain digits), and
everything its visit wrote: 5 vital-sign Observations, the visit and its proposed follow-up Appointment, the
Encounter, a Condition, a MedicationRequest, a DocumentReference — 12 resources, listed by exact id (dry run) and
deleted by id with the server token; all 12 verified gone; 0 `ZZTest` patients left. No Invoice (payment left at
"Not yet"). The clinic Organization has two new versions from the fee save/restore; its content is as before.

**Check after publishing (0.11.0).** The Origin check compares the browser's `Origin` with the request URL's origin
(or its `Host` header). If Lovable's Worker sees a different host than the browser, every write would answer 403 —
please do one save on the live app (e.g. record vitals on a ZZTest visit) and confirm it succeeds. Also confirm
`DEMO_SHOW_PASSWORDS` reaches the Worker (the login page shows the banner).

#### Proposed scar-tissue entries

```
## 2026-11-21 [phoenix] A Secure session cookie vanishes on a LAN-IP http dev server
**Context**: Stage 8 sign-in on CT110's dev server (`http://192.168.0.110:8080`).
**Pain**: The session cookie is `Secure` except for plain http on localhost. Over http at a LAN IP the browser
silently drops it: sign-in "succeeds" (200) and the next page is the login page again. Nothing errors.
**Resolution**: Sign in at `http://localhost:8080` — on CT110 itself (headless) or via
`ssh -L 8080:127.0.0.1:8080 dev@192.168.0.110`. Never drop `Secure` for non-localhost hosts.
**Applies to**: phoenix, global

## 2026-11-21 [phoenix] Role-dependent screens must wait for the role, or they send the other role's requests
**Context**: Stage 8: the proxy answers 403 to the front desk's clinical searches; the desk must see zero 403s.
**Pain**: Any UI that renders with a default role before the session is known fires the default role's queries in
its first render (and prefetch-on-hover does it again), so a correct policy still shows red 403s in the network tab.
**Resolution**: `useRole()` returns null until `GET /api/session` answers; role-free queries (queue, patient,
vitals) start at once, role-dependent sections and prefetches wait. Count 4xx in the network log per role.
**Applies to**: phoenix, global
```

#### Part 1 addendum (found while planning Part 2, after the checkpoint push)

`stage8(B): the desk deletes only the photo of the patient it saves` — Part 1 let a front-desk transaction that
also saved a Patient `DELETE` **any** `Binary/<id>` (the payment QR, later the signature) and `PUT` over one. Now
the desk may only `POST` a new Binary beside its Patient, and a `DELETE Binary/<id>` needs a `PUT Patient/<pid>` in
the same Bundle whose **stored** copy has that Binary as its photo (the proxy reads it with the server token; one
extra GET only when a photo is replaced). Tests in `access-policy.test.ts` and `fhir-proxy.test.ts`. If 0.11.0 was
released from the checkpoint, this should go with the next release.

### Part 2 (D4, E, F)

#### What changed

| Commit | What |
|---|---|
| `stage8(D4,E)` | `src/lib/rx-signature.ts` (+ tests): `slipCanonical`, Crockford base32 code, `formatRxCode`/`parseRxCode`, the Provenance, `signatureState`, the AuditEvent, `reprintLabel`, `initials`, `verifySentence`. `src/lib/slip-server.ts`: one batch per slip (visit record + latest Provenance + doctor + roles + prior print count), `buildSlip`, `recordPrint`, `signVisit`. `/api/slip?print=1`, `POST /api/sign/<id>`. Client: `printSlipQuery`, `useSignPrescription`, sign right after Finish visit with "Not signed — tap to retry"; the slip's signature block and reprint label; **Sign prescription** on the doctor's print page and in Today's note |
| `stage8(F)` | `images.ts` `signature` kind (transparent PNG ≤ 600 × 200, ≤ 100 KB; `whiteToTransparent` makes paper white transparent); `clinic-settings.ts` signature transactions; Settings → Signature; the proxy's JSON-first Binary reads (restricted → 403 for the desk; `private, no-store` for the doctor); `isRestricted` in the desk's response filter; `seed-clinic.mjs --signature` |

(The two commits belong together: `visit-queries.ts`, committed with D4/E, already holds F's save hook.)

#### Decisions and deviations (please check)

1. **Code format: 10 Crockford base32 characters, printed `RX-XXXXX-XXXXX`** (e.g. `RX-93T99-92V3N`). The spec
   says "first 10 base32 characters … printed as RX-7K2M-9QXD" — the example shows 8. I kept 10 (50 bits, as the
   spec says) in groups of five. Crockford (no I, L, O, U; O→0, I/L→1 when typed) rather than RFC 4648, because the
   spec's example contains a 9, which RFC 4648 base32 doesn't have.
2. **The follow-up in the signed text is the doctor's request** (when, window, reason), not the booked slot —
   otherwise booking the follow-up at checkout would void every signature.
3. **Lists are sorted in the signed text** (diagnoses, medicines, investigations): HAPI returns a visit's records
   in no guaranteed order, and the medicines of one visit share an `authoredOn`.
4. **Prints only via the print page count as openings** (`?print=1`): the checkout summary and the counter read
   the slip too, but nothing is printed from them. After the doctor re-signs on the print page the signature block
   is refreshed without recording another opening.
5. **`/verify`'s 300 ms is a floor.** Unknown and malformed answers take ~305 ms; a found code ~526 ms (it loads
   the visit to recompute the HMAC). So timing still tells found from unknown — which the answer itself also says.
   A fixed ~700 ms for every answer would hide it, at the cost of a slower page; your call.
6. **Signature times are real server time.** In the headless runs the browser clock was 26/27 Nov, but Provenance
   `recorded`/`when` and AuditEvent `recorded` are the server's (21 Nov) — as they will be live.
7. **E4's re-sign button** is on the doctor's print page and in Today's note. Today's note now asks `/api/slip`
   once to know the state — one extra request on the doctor's patient page, only for a visit finished today.
8. `/verify` reads the clinic name from `/api/login-info` (public), which also carries the demo passwords when
   `DEMO_SHOW_PASSWORDS=true` — no new exposure (the login page shows them), but a dedicated clinic-name endpoint
   would be tidier if you prefer.

#### How each criterion was verified

Headless Chromium over CDP against the CT110 dev server, browser clock on **26 Nov** (and 27 Nov for the next-day
checks), a fresh `ZZTest` patient (*Signa Desk ZZTest-Rao*); FHIR state checked with the server token.

| Criterion | Result |
|---|---|
| HAPI accepts client ids `rx-…` (checked first) | ✅ `PUT Provenance/rx-zztest9qxd5a` → 201; GET 200; `Provenance?target=…&_sort=-recorded` finds it; DELETE → GET 410 (a deleted code can be reused); throwaway deleted |
| 1. Doctor finishes → one `/api/sign` → Provenance `rx-…` with the right targets | ✅ one `POST /api/sign` 201; `Provenance/rx-93t9992v3n` targets Encounter, Condition, 2 MedicationRequests, DocumentReference (no investigations ordered); agent author Dr. Anu; ASTM Author's Signature, `text/plain`, base64 HMAC |
| 2. Desk opens the slip → image, "Digitally signed…", the code; one AuditEvent. Again → "Copy · reprinted … by front desk"; two | ✅ opening 1: image (`data:image/png`), "Digitally signed by Dr. Anu Darshini, 21 Nov 2026 11:59 am", "Verify: phoenix-clinic.lovable.app/verify · RX-93T99-92V3N", no label; opening 2: "Copy · reprinted 21 Nov 11:59 am by front desk"; server: exactly two AuditEvents (110106, action R, Mr. Sheikh Rahman) (`slip-signed-1280.png`) |
| 3. Change one medicine (direct PUT, server token) → "Changed after signing — re-sign required", no image; `/verify` changed; doctor re-signs → valid with a new code | ✅ Cetirizine 3 → 5 days; desk slip: no image, "Changed after signing — re-sign required", wet line (`slip-changed-after-signing-1280.png`); `/verify RX-93T99-92V3N` → "✗ … changed after it was signed"; doctor's **Sign prescription** on the print page → `POST /api/sign` 201 + one `GET /api/slip` (no print opening) → signed, `RX-EC1P4-PJSB6`; `/verify` new code → valid, old code → changed |
| 4. Desk `GET /api/fhir/Binary/<signature>` → 403; doctor → the image; browser `POST Provenance` → 403 | ✅ desk 403 (as `<img>` and as JSON); doctor 200 `image/png`, `private, no-store`; `POST Provenance` 403 for desk **and** doctor; desk `POST /api/sign` 403 "Only the doctor signs prescriptions." |
| F: Settings → Signature | ✅ Replace via the file input → one transaction 200, preview 600 px wide, "Last changed"; stored Binary `image/png`, 11 KB, `meta.security` R, `securityContext` Practitioner; Remove → one transaction, "None uploaded…", old Binary 410; then `seed-clinic.mjs --signature` restored the demo one (`settings-signature-1280.png`) |
| F3: cost of reading Binaries as JSON | 21 KB QR from HAPI: raw 498 ms vs JSON + decode 524 ms (median of 6) — ~25 ms |
| 6. Desk opens the patient's latest slip from an earlier day → allowed, reprint; an older one → 403 | ✅ clock 27 Nov: 26 Nov slip opens, signed, "Copy · reprinted … by front desk" (`slip-reprint-next-day-1280.png`); after a second visit on 27 Nov (signed via Retry), the 26 Nov slip → 403 "Older prescriptions are available from the doctor — book an appointment."; 27 Nov slip → 200, signed |
| E5: signing failure never blocks finishing | ✅ `/api/sign` made to fail (CDP Fetch) → visit finished and at Checkout, toast "Not signed — tap to retry"; **Retry** → 201 (`not-signed-retry-1280.png`) |
| Network: patient page and queue unchanged apart from the session check | ✅ queue as in Part 1; doctor's patient page: as 0.10.1 + `/api/session`, and `+1 /api/slip` only when today's visit is finished (item 7 above); checkout panel still one `/api/slip` |
| `test`, `tsc`, `build`, lint | ✅ 527 tests (30 files), tsc, build; no server-only names in `.output/public`; lint 23 errors / 6 warnings (baseline 32 / 6 — `fhir-client.ts` formatted while I was changing it) |

#### Tenant writes, a mistake, and cleanup

- **My mistake:** while testing the signature's **Remove**, the script clicked the first "Remove" on Settings —
  the **payment QR's** (Organization v21 lost `payment-qr`; its Binary was deleted). I restored it at once with
  `seed-clinic.mjs --payment-qr` (the same demo placeholder file, new Binary id); its "QR last changed" now reads
  21 Nov instead of 20 Nov. The re-test was scoped to the Signature section.
- `seed-clinic.mjs --signature` also printed "updated letterhead": only the **order** of the Organization's
  extensions differed (my Part 1 fee save moved the tagline); content unchanged (checked against the previous
  version). Organization and Dr. Anu's Practitioner have a few new versions; content is as seeded.
- Cleanup: *Signa Desk ZZTest-Rao* and everything created — 3 Provenances, 5 AuditEvents, 2 Encounters,
  3 Appointments, 2 Observations, 2 MedicationRequests, 1 Condition, 2 DocumentReferences, the Patient: 21
  resources listed (dry run), deleted by exact id, all verified gone. 0 `ZZTest` patients, 0 `rx-` Provenances, 0
  AuditEvents on the tenant. The seeded demo signature is in place.

### Part 3 (G, H)

| Commit | What |
|---|---|
| `stage8(G)` | `/verify` (public, noindex): code input + Check, `/verify?code=`; `GET /api/verify` (≥ 300 ms) |
| `stage8(H)` | security.md §4 Prescription signature (guarantees, limits, Aadhaar eSign / DSC as the production answer); fhir-api.md (Provenance, AuditEvent, restricted Binary, the new routes); decisions D-034, D-035; architecture; requirements CL-36…CL-39; roadmap (Stage 8 row, Stage 9 next, backlog: referral letter / medical history summary, eSign/DSC, slip QR, audit screen); operations (`--signature`); CHANGELOG |

| Criterion (Verification 5) | Result |
|---|---|
| Valid code | ✅ "✓ Valid prescription · issued 21 Nov 2026 by Dr. Anu Darshini, Swasthya Clinic · patient S.D.Z. · 2 medicines" (`verify-valid-1280.png`); also typed lower case without dashes |
| Changed code | ✅ "✗ This prescription was changed after it was signed. Ask the clinic." |
| Unknown code | ✅ "No prescription with this code." |
| Malformed input | ✅ "Enter the code as printed on the slip, e.g. RX-7K2M9-QXD5A." (no lookup); the API answers unknown after 300 ms |
| Nothing clinical in the DOM | ✅ asserted on the whole `outerHTML`: no medicine names, diagnosis, advice, patient name or family name, encounter or patient id; `<meta name="robots" content="noindex">` present |

#### Proposed scar-tissue entries

```
## 2026-11-21 [global] A headless "click the button named X" hits the first X on the page
**Context**: Stage 8 verification: removing the doctor's signature in Settings.
**Pain**: The helper clicked the first visible "Remove" — the payment QR's, two sections above — and the clinic's
QR was deleted on the shared tenant (restored from the seed).
**Resolution**: In destructive steps, scope the query to the section (`section` whose heading is "Signature") or
use a unique aria-label; after any destructive UI test, diff the shared records it could touch.
**Applies to**: global, phoenix

## 2026-11-21 [phoenix] HAPI takes client-assigned ids like `rx-…`, and a deleted id reads 410 and can be reused
**Context**: Stage 8: the prescription code is the Provenance id (`PUT Provenance/rx-<code>`).
**Pain**: The spec required checking first; HAPI's default client-id strategy refuses purely numeric ids.
**Resolution**: Verified on the tenant: `PUT Provenance/rx-zztest9qxd5a` → 201; after DELETE, GET → 410 and a PUT
recreates it. Keep client ids non-numeric (a prefix like `rx-`).
**Applies to**: phoenix
```
