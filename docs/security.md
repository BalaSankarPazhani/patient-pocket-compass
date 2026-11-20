# Security

Phoenix is a challenge prototype running on **synthetic data only**. This document records what is protected, how,
and what is knowingly not — so nobody mistakes the prototype for a production clinical system.

## 1. Assets

| Asset | Where it lives | Sensitivity |
|---|---|---|
| `FHIR_AUTH_TOKEN` | Lovable Secrets; CT110 `.env.local` | High — full read/write on the tenant |
| Tenant segment of `FHIR_BASE_URL` | Same places | Medium — identifies the tenant; treated as a secret |
| FHIR data | Challenge server tenant | Synthetic (Synthea + invented demo patients); no real patient data, ever |
| Source code | GitHub (private), Forgejo (LAN) | Low |
| Homelab credentials (GitHub PAT, Forgejo keys) | VM100 only — **not** on CT110 | High |

## 2. Controls in place

- **Token never reaches the browser.** The browser calls `/api/fhir/*`; the server-side proxy adds the
  `Authorization` header from environment variables.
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
  purpose and time window, and Phoenix as HIU would fetch nothing outside it (architecture.md §7). Until then the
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
  Anyone can still change it until Stage 8 makes Settings doctor-only (see "Settings without authentication").
  The demo QR is a non-decodable placeholder; never upload a real UPI QR to the shared tenant.
- **Data minimisation.** Payment recording is **off by default** (the clinic chooses "paid" only or amounts); the
  day's total is shown to the front desk only, never on the doctor's view. In "possible existing patients" lists
  the mobile is **masked** except its last four digits; the full number shows only on the patient's own page and
  the printed slip. Demo emails use the reserved `example.com` domain and the demo cast has no mobile numbers.

## 3. Known gaps (accepted for the challenge)

| Gap | Risk | Why accepted / mitigation | Production fix |
|---|---|---|---|
| **No authentication.** The role switcher is a UI convenience | Anyone with the URL can act as either role | Synthetic data; demo app | SMART on FHIR / OIDC login; roles from PractitionerRole |
| **Open proxy.** `/api/fhir/*` forwards any FHIR request, including writes and deletes, for anyone who can reach the app | Tenant data can be altered or wiped by a stranger | Synthetic data; seed scripts can rebuild the clinic and demo cast | Authenticated sessions; an allow-list of resource types and interactions; rate limiting |
| Shared tenant between dev and prod | Test data visible to judges | `ZZTest` naming, demo tags, cleanup before demo | Separate tenants per environment |
| No audit trail of who did what | Cannot attribute changes | Single-user demo | `AuditEvent` / `Provenance` on writes |
| No consent model | — | Synthetic data | `Consent` resources, purpose-of-use |
| Clinical free text: visit notes, free-text diagnoses and medicines are stored as typed | Real patient details could be typed into a shared, unauthenticated tenant | Synthetic data only — never type real patients' details, in testing or in the demo | Authenticated, audited writes; a real tenant per clinic |
| Patient photos: the cast's are public files; photos taken in Phoenix are `Binary`s behind the same **open** proxy | Anyone who can reach the app can fetch them (by id) | Cast photos are AI-generated faces of non-existent people; photos taken in the app are of test patients only (`ZZTest`), never real people, and are stored only with the consent box ticked | Authenticated proxy (Stage 8); photos only for logged-in staff |
| **Dictation audio** (notes, and since 07 G the medicines) goes to the browser vendor's speech service (Chrome/Edge: Google/Microsoft) when the doctor taps the mic | Spoken clinical details leave the clinic, outside Phoenix's control | Demo data only — never dictate real patients; the button says so in its tooltip and is hidden where the browser has no speech recognition | On-device or self-hosted speech recognition under a data-processing agreement |
| **Settings without authentication**: anyone with the URL can open `/settings` and change payment recording, the letterhead and hours, or **swap the payment QR** | A stranger could turn on payment recording, change the default fee, or replace the QR so payments go elsewhere |  Same as "No authentication"; changes use `If-Match`, Off is the default, and the QR shows when it last changed | Settings restricted to an admin role |
| Duplicate check reveals that a name, mobile or email is registered (with age, sex, masked mobile, last visit) | Enumeration of patients by anyone using the form | Synthetic data; no authentication anyway | Behind login; rate-limited |

## 4. If something goes wrong

- **Token exposed:** rotate it in the Medblocks challenge dashboard, update Lovable Secrets and CT110 `.env.local`,
  publish.
- **Tenant vandalised:** run `seed-clinic.mjs`, `seed-photos.mjs --apply`, and the demo seeds again; the Synthea
  patients may need re-importing from the challenge dashboard.
- **CT110 suspected compromised:** revoke its deploy keys on GitHub and Forgejo, `pct rollback 110 clean-base`
  (or destroy and rebuild), re-issue keys.
