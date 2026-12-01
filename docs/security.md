# Security

Phoenix is a challenge prototype running on **synthetic data only**. This document records what is protected, how,
and what is knowingly not — so nobody mistakes the prototype for a production clinical system.

## 1. Assets

| Asset | Where it lives | Sensitivity |
|---|---|---|
| `FHIR_AUTH_TOKEN` | Lovable Secrets; CT110 `.env.local` | High — full read/write on the tenant |
| Tenant segment of `FHIR_BASE_URL` | Same places | Medium — identifies the tenant; treated as a secret |
| `SESSION_SECRET` | Lovable Secrets; CT110 `.env.local` | High — anyone holding it can mint a session for either role |
| `SIGNING_SECRET` | Same places | High — signs prescriptions (Stage 8 Part 2); separate from the session secret so rotating one doesn't void the other |
| `DOCTOR_PASSWORD`, `FRONTDESK_PASSWORD` | Same places | Medium — demo passwords, shown with the usernames in the login page's "Demo accounts" box while `DEMO_SHOW_PASSWORDS=true` |
| FHIR data | Challenge server tenant | Synthetic (Synthea + invented demo patients); no real patient data, ever |
| Source code | GitHub (private), Forgejo (LAN) | Low |
| Homelab credentials (GitHub PAT, Forgejo keys) | VM100 only — **not** on CT110 | High |

## 2. Controls in place

- **Sign-in, enforced by the server (Stage 8).** Nothing reaches FHIR without a session: two accounts, `anu`
  (Dr. Anu, doctor) and `sheikh` (Mr. Sheikh, front desk), each with a password from server env. One form takes
  username and password; the account decides the role (the browser never sends one). Usernames are constants in
  `src/lib/session.ts`, not secrets (trimmed, case-insensitive). Passwords are compared as SHA-256 digests in
  constant time, and an unknown username is compared against a placeholder, so it does the same digest work;
  an unknown user and a wrong password both wait 500 ms and answer the same 401 "Wrong username or password", so
  neither the answer nor the timing shows which usernames exist. The session is an
  `HttpOnly; Secure; SameSite=Lax` cookie, `base64url(payload).base64url(HMAC-SHA-256)` with `SESSION_SECRET`,
  valid 12 h (`Secure` is dropped only for plain `http://` on localhost, CT110 dev). With `DEMO_CLOCK_START` the
  signed payload also carries the demo clock's anchor (D-048); it is covered by the same HMAC, so it can't be moved
  by the browser, and expiry stays on real time. Sign-out (with the demo clock) replaces the session with a
  signed-out cookie, same name and flags, 24 h, holding only the anchor under the same HMAC and no role: it grants
  nothing (every route answers as signed out) and only lets the next sign-in in that browser continue today's clock
  (D-048a). A tampered anchor fails the HMAC and is ignored. **Fails closed:** without
  `SESSION_SECRET` or either password the login page says sign-in isn't configured and the proxy answers 503.
- **The proxy enforces each role (allow-list, `access-policy.ts`).** No session → 401. A POST/PUT/DELETE must
  carry an `Origin` equal to the site's own (else 403; cross-site request forgery, on top of `SameSite=Lax`).
  Top-level DELETE is refused for everyone (405); `_history` for everyone (403); nobody writes `Provenance` or
  `AuditEvent` through the proxy (only the server's own endpoints will). The **front desk** may read and write
  Patient, Appointment, Encounter and Invoice; read the clinic's Organization, Location, Practitioners,
  PractitionerRoles, Schedules and Slots; read and write **vital-sign** Observations only (searches must say
  `category=vital-signs`); read images by id and store one only beside its Patient (the photo). Everything else
  (Conditions, medicines, allergies, notes, orders, labs…) is 403, and so are searches with `_has`, chained
  parameters, `_filter`, or includes of a type the desk can't read. Transactions and batches are checked entry by
  entry and refused whole at the first failing entry (named); DELETE entries only for `Binary/<id>`. **Responses
  are filtered too**: the desk never receives a resource of a type it can't read, or a non-vital Observation, even
  through an include. The doctor has full read/write except the rules for everyone.
- **Records from other facilities only through consent (spec 10, D-045).** The challenge's Synthea patients stand
  for records held at another facility in India's health network (ABDM); Phoenix's shared FHIR tenant stands in for
  ABDM's gateway. The proxy refuses, for **both roles**, any request that points at a network patient (path, any
  search parameter — `_id`, `patient`, `subject`, `_has`, chains — or a written body; transactions entry by entry)
  with 403 "Records from other facilities are shared only with the patient's consent", the network `Patient`
  itself included. Every response is filtered for both roles: a network Patient, or anything with a reference to
  one (an `_include`, `_revinclude`, code search or batch can bring them), is dropped and `total` lowered; a single
  such record is 403. Discovery starts only from the ABHA the patient gives (`POST /api/network/discover`, demo
  formats `name@sbx` / `91-0000-…`), returns a minimal profile and is audited; the network's index never reaches
  the browser. Nobody writes a `Consent` through the proxy.
- **Consent, then only what it allows (spec 10 D–G, D-046).** Linking needs the patient to prove the ABHA with a
  6-digit code (demo: shown only on the patient view; 5 minutes; 3 wrong tries counted on the server, so replaying an
  old challenge gains nothing; challenge and proof are HMAC-signed tokens, the code itself is never in them). The
  consent is recorded by `POST /api/consent` with the server's token, in one transaction (Consent, link, the ticked
  details, AuditEvent). The doctor's records come only from `GET /api/shared/<patient>` (doctor only), which re-reads
  the Consent on every call — active, purpose treatment, inside its period, by the **server's** clock — and fetches
  only the permitted types and data period, dropping denied (sensitive) codes on the server. Each opening is an
  AuditEvent with purpose TREAT. Withdrawal (either role) sets the Consent inactive and ends its period now; the
  link stays. **Purpose limitation (D-047):** shared records never enter Swasthya's own lists, reminders, charts,
  slip or the Practice dashboard (which reads only Swasthya's Appointments and Encounters).
- **The slip has its own door.** The desk can't read diagnoses or medicines, so the prescription slip (print page,
  checkout summary, counter) comes from `GET /api/slip/<encounterId>`, which the server builds with its own token
  and cuts to what the slip shows (never the complaint or findings). The desk may open only the patient's **latest
  finished** visit (a reprint, whatever its date); an older slip is the doctor's ("available from the doctor").
- **Settings are the doctor's.** The gear shows for the doctor only, `/settings` sends the desk to the queue, and
  the proxy refuses the desk's writes to the Organization, Practitioner and Location anyway.
- **Token never reaches the browser.** The browser calls `/api/fhir/*`; the server-side proxy adds the
  `Authorization` header from environment variables.
- **Nor does the tenant segment.** HAPI names the bare tenant in error text; the proxy replaces it (and the full
  base URL) in every response body, `Location`/`Content-Location` header and its upstream-error log line
  (`scrubFhirText`, `src/lib/fhir-proxy.ts`). The scripts' `scrub()` does the same for every line they print.
- **Secrets out of git.** `.env.local` only (`.gitignore` covers `*.local` but not `.env` — never create `.env`);
  never printed by scripts; never in screenshots, videos or chat.
- **Data integrity.** Optimistic locking (`If-Match`); refusal to save SUBSETTED resources; server-side filtering;
  idempotent seed scripts; demo data tagged so it can be removed precisely.
- **Supply chain** (after the May 2026 `@tanstack/*` worm and the Nov 2026 `agent-framework` PyPI hijack):
  - No `npm`/`npx`/`bun add`/`bun update` or other package downloads without the Operator's written approval in the
    session; installs are lockfile-only (`bun install --frozen-lockfile --ignore-scripts`).
  - Development runs on a **throwaway LXC (CT110)** with per-repository **deploy keys** — no personal tokens.
    Snapshot `clean-base` allows rollback.
  - System tools come from Debian's signed apt repositories (e.g. `chromium` for headless verification).
- **Git hygiene.** No force-push, rebase or amend of pushed `main` (it would rewrite Lovable's history); all changes
  arrive through reviewed branches.
- **XSS.** React escapes rendered values; no `dangerouslySetInnerHTML` on FHIR content.
- **Consent and sharing.** Phoenix exchanges nothing with other facilities. Records from elsewhere would arrive
  only through ABHA consent (ABDM HIE-CM): the patient approves each request in their consent manager, for a stated
  purpose and time window, and Phoenix as HIU would fetch nothing outside it (architecture.md §8). Until then the
  "No consent model" gap below stands.
- **Dictated medicines are drafts.** Level-2 dictation turns speech into medicine rows, but every row arrives marked
  "Dictated — check" with what was heard and the words not understood; Finish visit stays disabled, and the finish
  check refuses, until each is confirmed or deleted. Editing a field does not confirm it. Nothing dictated is saved
  unconfirmed.
- **Clinical suggestions stay suggestions.** Reminder actions add investigations and advice only, never a diagnosis
  or a medicine; the medicine catalogue's default doses are adult demo values the doctor confirms, not prescribing
  guidance.
- **Patient-facing view (counter).** A counter is semi-public: its payloads (`counter.ts`) carry only what the patient
  may read — never the diagnosis, notes, vitals, MRN or FHIR ids, and the mobile only while the desk is editing it.
  The counter never fetches; data travels only over a same-origin `BroadcastChannel`, never in URLs; incoming messages
  are shape-checked and images must be same-origin paths. It remembers nothing (no storage) and clears to a Welcome
  screen after 60 s.
- **Help and the tour carry no data.** `/help` and `/tour` render bundled text (and `/tour` a bundled demo
  video of the synthetic clinic) and make no FHIR requests; `/tour` is public (like `/login` and `/verify`) and names only the fictional clinic, its demo staff and a cast
  patient. The other role's help is text, so showing it reveals nothing the role can't already see.
- **The counter screen is for one patient at the desk.** It sits on the desk, facing the patient being served; a
  waiting-room display must never show it: it shows one patient's details to whoever can see the screen. That is
  personal data under India's DPDP Act 2023 and covered by medical confidentiality (HIPAA does not apply). The app
  says so: the first time a device opens **Counter screen**, a notice asks for the screen to face the patient at the
  desk, not the waiting room (acknowledged once per device, `phoenix.counterNoticeSeen` in the staff window's
  `localStorage`), and the counter's idle screen reads "For the patient at the desk".
- **Clinic links.** Website and social links are accepted only as full `https://` URLs (≤ 200 characters, no
  credentials in the URL); they print as plain text, and the platform label comes from an exact host match (a
  look-alike host such as `instagram.com.evil.example` gets no label). The demo letterhead has no phone, email or
  social handles (any real-looking handle could belong to someone).
- **Images: one safe path.** Every uploaded image is decoded by the browser and re-encoded on a canvas before upload
  (`images.ts`): EXIF and anything hidden in the file are dropped (no GPS from a phone photo); only PNG, JPEG and
  WebP are accepted, checked by their first bytes as well as the declared type; **never SVG** (it can carry script);
  ≤ 5 MB in, ≤ 300 KB out. The proxy serves a Binary raw only as PNG, JPEG or WebP (else 415) with
  `X-Content-Type-Options: nosniff`, so a stored file can never be served as HTML or script.
- **Photo consent.** A photo can be saved only after the desk ticks "The patient agreed to a photo, for
  identification at this clinic only."; the consent is recorded with the photo (`Attachment.title` and `creation`).
  The camera stream is stopped as soon as the dialog closes; nothing is recorded but the one cropped still.
- **Payment QR swap.** The classic counter fraud is replacing a clinic's QR with someone else's. Settings and the
  checkout panel show "QR last changed <date, time>" (the attachment's `creation`); replacing deletes the old one.
  Only the doctor can change it (Stage 8: Settings and the Organization are the doctor's).
  The demo QR is a non-decodable placeholder; never upload a real UPI QR to the shared tenant.
- **Data minimisation.** Payment recording is **off by default** (the clinic chooses "paid" only or amounts); the
  day's total is shown to the front desk only, never on the doctor's view. In "possible existing patients" lists
  the mobile is **masked** except its last four digits; the full number shows on the patient's own page, the
  printed slip and — since Stage 9c — the desk's **Follow-up calls** list, whose purpose is calling the patient.
  That list shows name, MRN, the doctor's reason text ("BP review"), the window and the mobile: still no diagnosis,
  notes, medicines or other clinical data, and the doctor's "To book" shows no numbers. Demo emails use the
  reserved `example.com` domain. **Demo mobiles are in the 5-series** (`+91 50000 0xxxx`, from the MRN; the cast
  and about half the history patients): no Indian mobile number starts with 5, so dialling one reaches no real
  person. The app accepts such a number only when it is saved back unchanged; a typed number must start with 6–9.
- **No internal identifiers on screen** (spec 09c). Clinic screens show no FHIR ids, request lines or codes
  (except the vital-sign chart captions); server messages pass through `clinicMessage`, which drops HAPI codes,
  record references and UUIDs — a HAPI 500 can quote internal partition ids in its diagnostics.

- **Practice dashboard (Stage 9) is the doctor's.** The front desk gets no nav item, `/practice` sends it to the
  queue, and it sends none of the dashboard's searches (the proxy would refuse its Conditions, `_has` and chained
  searches anyway). The page shows aggregates only; the one place it names patients is the overdue follow-up list
  (name and link, the doctor's own records, so the desk can be asked to call). Money appears only as far as the
  payment setting records it, and only here and in the desk's "Collected today" (D-023 unchanged): the doctor's
  clinical screens never show it.

- **One ABHA, one patient (spec 12 0.3).** The proxy reads every Patient write (single or in a Bundle) and refuses
  (422) an ABHA another patient already holds, by its address and by its number, so a race past the form's own
  check can't attach one person's network records to two local patients.

- **MRNs are the server's (spec 12 A1).** The proxy assigns the MRN of every patient it creates (any MRN the
  browser sends on a create is replaced), and nobody — the doctor included — writes the counter (`Basic`) through
  the proxy (403).
- **No bulk export (D-053).** There is no way to download the register or a list of patients, by design (DPDP):
  data leaves one patient at a time — the printed slip, the counter screen, the shared panel — each recorded.
- **"Show me" videos are static files** (`public/videos/`), served without sign-in like the photos and the app's
  own code. They show demo data only (the synthetic cast on the demo tenant), never a real patient.

- **Pages are private and never cached (spec 12 B3).** The server renders each page with the signed-in person's
  session (role, name, demo clock), so `src/server.ts` sends every HTML page and server-function answer that doesn't
  set its own `Cache-Control` as `private, no-store` with `Vary: Cookie` (`src/lib/cache-headers.ts`). The API
  routes already answer `no-store`; hashed static assets stay `public, immutable`.

## 3. Known gaps (accepted for the challenge)

| Gap | Risk | Why accepted / mitigation | Production fix |
|---|---|---|---|
| **Shared demo passwords**, shown on the login page (`DEMO_SHOW_PASSWORDS=true`) so judges can try both roles | Anyone who opens the site can sign in as either role | Synthetic data; the judges must be able to; a real clinic sets its own and turns the flag off | Per-user accounts with their own passwords |
| **No per-user accounts**: one doctor and one front-desk account from server env; no password change in the app | A change of staff means changing a secret and redeploying | Single-doctor clinic in the demo | Accounts per person (OIDC / SMART on FHIR), roles from PractitionerRole |
| **No login rate limit across Workers isolates**: each failed sign-in waits 500 ms, but nothing counts attempts across requests | Online password guessing is slowed, not stopped | Demo passwords are public anyway; `Secure`/`HttpOnly` cookies | A shared counter (KV / Durable Object) or the identity provider's lockout |
| **No MFA** | A leaked password is enough | Demo | MFA at the identity provider |
| **Sessions can't be revoked one by one**: a session is valid until it expires (12 h) or the secret is rotated | A stolen cookie works until then | `HttpOnly`, `Secure`, `SameSite=Lax`; synthetic data | Server-side session store, or short tokens with refresh |
| Shared tenant between dev and prod | Test data visible to judges | `ZZTest` naming, demo tags, cleanup before demo | Separate tenants per environment |
| No audit trail of ordinary writes: slip openings (AuditEvent) and signatures (Provenance) are recorded since Stage 8, other writes are not; there is no screen to read the AuditEvents | Most changes can't be attributed | Two shared demo accounts anyway | `AuditEvent` / `Provenance` on every write; an audit-log screen |
| The signature is the clinic's HMAC, not a legal e-signature (§4) | A copy of a genuine slip verifies; whoever holds `SIGNING_SECRET` can sign | Demo; the slip says "Digitally signed", `/verify` exposes nothing clinical | Aadhaar eSign or a DSC with the doctor's own key |
| **Consent captured at the counter (spec 10)**: the desk presses what the patient says; the "OTP" is shown on the patient view, not sent to their phone; the consent is a FHIR `Consent` written by Phoenix's server, not a signed artefact from the patient's consent manager | Whoever has the desk login could record a consent the patient didn't give | Demo network only (Synthea records); every step is audited (discover, OTP tries, consent, each opening, withdrawal) | ABDM: OTP to the patient's phone, consent approved in their PHR/consent manager, signed consent artefacts, HIU/HIP integration |
| Clinical free text: visit notes, free-text diagnoses and medicines are stored as typed | Real patient details could be typed into a shared demo tenant whose passwords are public | Synthetic data only — never type real patients' details, in testing or in the demo | Authenticated, audited writes; a real tenant per clinic |
| Patient photos: the cast's are public files; photos taken in Phoenix are `Binary`s, served by the proxy to signed-in staff only (since Stage 8) — but the demo passwords are public | Anyone who signs in with the demo passwords can fetch them (by id) | Cast photos are AI-generated faces of non-existent people; photos taken in the app are of test patients only (`ZZTest`), never real people, and are stored only with the consent box ticked | Per-user accounts; photos only for staff of that clinic |
| **Dictation audio** (notes, and since 07 G the medicines) goes to the browser vendor's speech service (Chrome/Edge: Google/Microsoft) when the doctor taps the mic | Spoken clinical details leave the clinic, outside Phoenix's control | Demo data only — never dictate real patients; the button says so in its tooltip and is hidden where the browser has no speech recognition | On-device or self-hosted speech recognition under a data-processing agreement |
| Duplicate check reveals that a name, mobile or email is registered (with age, sex, masked mobile, last visit) | Enumeration of patients by anyone signed in | Synthetic data; behind sign-in since Stage 8 | Rate-limited per user |

### Closed

| Gap | Closed by |
|---|---|
| **No authentication** — the role switcher was a UI convenience; anyone with the URL could act as either role | Stage 8 (A): sign-in with a signed session cookie; the role comes from the session, not the device; the switcher is gone (D-011 superseded) |
| **Open proxy** — `/api/fhir/*` forwarded any FHIR request, including writes and deletes, for anyone who could reach the app | Stage 8 (B): 401 without a session, Origin check on writes, no DELETE (405) or `_history`, no Provenance/AuditEvent writes, the front desk's allow-list with response filtering (D-032, D-033) |
| **Tenant segment in HAPI error text** — `Unknown search parameter … in tenant "<id>"` passed through the proxy to the screen | Stage 9: the proxy and the scripts replace the bare segment too (tests assert its absence) |
| **Settings without authentication** — anyone could change payment recording, the letterhead and hours, or swap the payment QR | Stage 8 (B4): Settings and the clinic's Organization/Practitioner/Location writes are the doctor's; the proxy refuses the desk |

## 4. Prescription signature (Stage 8)

**What it guarantees**
- **Only the doctor's session can produce it.** `POST /api/sign` answers the doctor only; the HMAC key
  (`SIGNING_SECRET`) never leaves the server; nobody can write a `Provenance` (or `AuditEvent`) through the proxy.
- **Any change after signing removes it.** Every slip and every `/verify` lookup recomputes the HMAC over the visit
  as it is now; a changed medicine, diagnosis, advice or patient prints "Changed after signing — re-sign required"
  with no signature image, and `/verify` says "changed".
- **The image can't be lifted from Phoenix.** It is a restricted `Binary` the proxy never serves to the front desk,
  and the slip embeds it only when the signature matches (D-035).
- **Every opening of a slip for printing is recorded** as an `AuditEvent` (Export, by role); the second and later
  openings print "Copy · reprinted <time> by <role>". The browser can't tell whether paper came out: we record each
  time the slip is opened for printing.
- **Anyone can check a code** at `/verify` without signing in; it shows the issue date, the doctor, the clinic,
  the patient's initials and the number of medicines — never medicine names, diagnoses or ids. Lookups answer no
  sooner than 300 ms (a found code takes longer, ~0.5 s, as it loads the visit; the answer says found or not anyway).
- **Older prescriptions stay with the doctor**: the desk reprints only a patient's latest finished visit.

**What it does not**
- Anyone holding a printed slip can **photocopy or photograph** it; a copy of a genuine slip checks as valid.
- The HMAC is **the clinic's own secret**, not the doctor's key: it proves "this clinic's server signed this content
  for the doctor's session", not a legally recognised electronic signature. Whoever holds `SIGNING_SECRET` (or the
  FHIR token, to forge a Provenance directly) could sign. Rotating the secret makes every earlier signature read as
  changed.

**Production answer:** **Aadhaar eSign** or a **DSC** (digital signature certificate) under the IT Act, with the
doctor's own key (roadmap backlog).

## 5. If something goes wrong

- **`SIGNING_SECRET` exposed:** rotate it (operations.md §6); every earlier prescription then reads as changed —
  re-sign the ones still in use.
- **A password or `SESSION_SECRET` exposed:** set a new value in Lovable Secrets and CT110 `.env.local`, publish.
  A new `SESSION_SECRET` signs everyone out at once (every cookie stops verifying); a new password doesn't end
  existing sessions — rotate `SESSION_SECRET` too. See operations.md §6.
- **Token exposed:** rotate it in the Medblocks challenge dashboard, update Lovable Secrets and CT110 `.env.local`,
  publish.
- **Tenant vandalised:** run `seed-clinic.mjs`, `seed-photos.mjs --apply`, and the demo seeds again; the Synthea
  patients may need re-importing from the challenge dashboard.
- **CT110 suspected compromised:** revoke its deploy keys on GitHub and Forgejo, `pct rollback 110 clean-base`
  (or destroy and rebuild), re-issue keys.
