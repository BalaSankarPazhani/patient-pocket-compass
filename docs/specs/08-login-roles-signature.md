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

### Part 1 (A, B, C)

_To be filled in by Codio._

### Part 2 (D, E, F)

_To be filled in._

### Part 3 (G, H)

_To be filled in._
