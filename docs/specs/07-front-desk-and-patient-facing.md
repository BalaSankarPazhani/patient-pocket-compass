# Spec 07 — Front desk swimlanes, patient-facing screen, clinic identity

| | |
|---|---|
| Author | Claudio (from Bala's hands-on review, 20 Nov) |
| Implementer | Codio (CT110) |
| Branch | `stage7-front-desk`, from `github/main` **after Stage 6 is merged** (see "Before you start") |
| Judging criteria served | 4 UX · 5 Business use case · 2 Performant FHIR (no new queue requests) · 3 Deployed |
| New dependencies | **None.** QR is an uploaded image, camera is `getUserMedia`, images are re-encoded with `<canvas>`, the second screen uses `BroadcastChannel` |
| Status | Ready for implementation |

## Before you start

```bash
git fetch github && git checkout stage7-front-desk && git merge --no-edit github/main
git log --oneline -3   # must contain the Stage 6 release; if github/main has no Stage 6, STOP and ask Bala
```

Dictation level 2 (Task G) builds on Stage 6's catalogue (`src/lib/medicines.ts`) and structured dosage
(`src/lib/dosage.ts`). This branch already carries this spec and `scripts/assets/demo-upi-qr.png`; merging main
into it is a normal merge commit (never rebase).

## Order of work and checkpoint (Bala, 20 Nov)

Work the tasks in this order, not alphabetically:

1. **Part 1 — A, B, D, H** (lanes, patient view and counter, clinic identity and hours, small items). No image work.
   **Checkpoint:** when Part 1 is done, write the docs and changelog for Part 1, fill in the report under
   "Part 1", push both remotes and tell Bala. He may merge and release it (0.10.0) **while you continue** on the
   same branch — later merges of this branch into main are ordinary merges; never rebase or amend.
   In Part 1, D's banner upload waits for F: build the banner field and slip rendering only after F.
2. **Part 2 — F, then C, then D's banner** (image pipeline, payment QR, banner).
3. **Part 3 — E** (patient photo).
4. **Part 4 — voice last: G** (dictating medicines). If time runs out, stop before G, report, and leave it.

Each part ends with its docs, changelog and report section, so any part can be released on its own.

## Why

Mr. Sheikh's screen is a list built for the doctor. He thinks in **stages**: who is booked, who needs vitals, who is
with the doctor, who is waiting to pay. Patients at the desk can't see what is being typed about them, so spelling
mistakes in names and ages get printed onto slips. And the slip still says nothing about the clinic: no letterhead,
no doctor's qualifications, no registration number, no hours.

**Design rule (Bala, Stage 6):** extra hardware (second monitor, webcam, printer) only ever *adds* usability.
Every feature in this spec works on **one laptop screen with no peripherals**.

---

## Task A — Swimlane queue for the front desk

1. On `/`, the **front desk** role sees lanes instead of the list; the **doctor keeps the list** (unchanged).
   A small toggle "Lanes · List" lets the desk switch (remembered per device, `localStorage` in try/catch).
2. Lanes, left to right: **Booked · Waiting for vitals · Ready for doctor · With doctor · Sent out · Checkout ·
   Done**. *Sent out* is Stage 6's `onleave` state with its countdown; when a recall falls due the card **moves to the top of
   Ready for doctor** with the "Recall now" chip, matching Stage 6's queue order and Call next.
3. The four tiles become **lane headers with counts**; keep one slim summary line above the lanes:
   "Total waiting 9 · Average wait 18 min · 2 sent out" (same numbers as today's tiles).
4. Card: photo (40 px), **"14 · FB"** token + initials (Stage 6 F), display name, age/sex, time in this stage
   ("12 min"), and **one primary button** for the next step the desk owns (Check in · Record vitals · Checkout).
   Cards in doctor-owned lanes have no primary button. Clicking a card opens the patient page as today.
5. **Buttons, not drag-and-drop**: every move is a deliberate, single FHIR write, as today.
6. **Done** is collapsed to its count and "Show" by default.
7. Layout: ≥ 1280 px all seven lanes fit with no horizontal page scroll (lanes ~170 px, cards wrap text);
   1024–1279 px the lane strip scrolls horizontally inside its own container with scroll-snap; < 1024 px the lanes
   stack as collapsible sections (Waiting for vitals and Checkout open first). Lanes are `<section>`s with headings;
   counts are announced (`aria-live="polite"` on the summary line only, not on every card).
8. **Network: still the one queue request every 15 s.** Lanes are a view over the same data — grouping lives in
   `src/lib/visits.ts` (`groupByLane`) with tests.

## Task B — "Show to patient": single screen first, second screen if present

The patient checks what the desk typed, and later sees what to pay and how to take the medicines.
**The patient-facing view never fetches FHIR.** The staff screen sends it a ready-made, minimal payload.

### B1. The view (one component, `src/components/counter/patient-view.tsx`)

Large type (≥ 28 px body, ≥ 48 px headings), cream background, high contrast, clinic name at the top, nothing
clickable. Four modes; the payload builders live in `src/lib/counter.ts` with tests:

| Mode | Sent from | Shows | Never shows |
|---|---|---|---|
| `enrolment` | Registration form / patient edit | Photo (if any), name as it will print, age (or "about 70 years" when estimated), sex, mobile **only while the desk is editing that field**, email | Possible-match list, other patients, MRN, FHIR ids |
| `checkout` | Checkout panel | "Consultation" + amount **only in amounts mode**, the clinic's **payment QR** (Task C), "Pay at the desk" | Diagnosis, notes, payment history |
| `prescription` | Checkout panel / print page | Each medicine's **plain-language line** (`patientInstruction` from Stage 6; old records fall back to `dosageInstruction.text`), "Tests to do" (Stage 6 investigations), follow-up date and time | **Diagnosis**, notes, vitals (a counter is semi-public) |
| `idle` | Clear / timeout | Clinic name, "Welcome", today's date | — |

The view **auto-clears to idle after 60 s** without a new message, and on **Clear** from the staff screen.

### B2. Single screen (always available)

A **"Show to patient"** button on the registration form, the patient edit form and the checkout panel opens the view
**full-screen as an overlay on the same screen** (the desk turns the laptop round). Esc or a "Back" button
(staff-side, top-left, small) closes it. Works with no second monitor.

### B3. Second screen (optional, adds usability)

1. Route **`/counter`**: just the patient view, no app shell, no navigation, `<meta name="robots" content="noindex">`.
   Opened by the desk with "Open counter screen" (in the shell's menu) → `window.open('/counter', 'phoenix-counter')`;
   the desk drags it to the external monitor and presses F11. Remember-nothing page.
2. Staff screens post to `new BroadcastChannel('phoenix-counter')`. When a counter window is connected (it answers a
   `hello` ping within 300 ms), **"Show to patient" sends to the counter instead of the overlay**, and the enrolment
   view **follows the form live** while the counter is open (debounced 300 ms). With no counter, nothing changes.
3. A small status chip in the shell: "Counter screen connected" / nothing when not. Closing the counter window must
   not break anything on the staff side.
4. **No patient data in URLs**, ever; data travels only through the channel (same browser, same origin).
5. `BroadcastChannel` missing (very old browsers) → overlay only; the menu item is hidden.

## Task C — Clinic payment QR (upload, demo-stamped)

1. Settings → **Payment QR**: upload a PNG/JPEG/WebP (≤ 5 MB input). It is shown at **checkout** (staff panel, small)
   and in the patient view's `checkout` mode (large). Independent of the payment-recording setting (Off still shows
   the QR — the clinic just doesn't record anything).
2. Stored as a `Binary` (re-encoded, Task F) referenced from an `Organization` extension
   `https://phoenix-clinic.lovable.app/StructureDefinition/payment-qr` (`valueAttachment`: `contentType`,
   `url: "Binary/<id>"`, `title`, `creation`). Upload = **one transaction**: `POST Binary` (urn:uuid) + `PUT Organization`
   with `ifMatch`; replacing also `DELETE`s the old Binary in the same transaction.
3. **Fraud visibility** (the classic counter fraud is swapping the clinic's QR for someone else's): Settings and the
   staff checkout panel show "QR last changed 20 Nov, 4:10 pm" from `creation`. Stage 8 makes Settings doctor-only;
   until then this is part of the "no authentication" known gap.
4. **Demo:** the seeded QR is `scripts/assets/demo-upi-qr.png` (written by Claudio): a **non-decodable placeholder
   pattern** with a DEMO band and "not a real payee". Never upload a real UPI QR to the shared tenant.
5. Remove QR: a "Remove" button (transaction: `PUT Organization` without the extension + `DELETE Binary`).

## Task D — Clinic identity: letterhead and opening hours

Entered once by the doctor in Settings, used on the slip, the counter's idle screen, and booking.

### D1. Letterhead fields — standard FHIR first

| Field | Stored on | Element |
|---|---|---|
| Clinic name | `Organization` | `name` |
| Short name (optional, e.g. "Swasthya") | `Organization` | `alias[0]` |
| Tagline (optional, ≤ 60 chars, e.g. "Family medicine since 2009") | `Organization` | extension `.../StructureDefinition/tagline` (`valueString`) |
| Address (lines, city, PIN, state) | `Organization` | `address[0]` |
| Phone (optional) | `Organization` | `telecom[system=phone]` |
| Email (optional) | `Organization` | `telecom[system=email]` |
| Website (optional) | `Organization` | `telecom[system=url]`, `rank` 1 |
| Social links (optional, up to 4: Instagram, Facebook, YouTube, X, LinkedIn, WhatsApp channel, Google Maps listing) | `Organization` | `telecom[system=url]`, `rank` 2+; the platform is recognised from the host name (`src/lib/clinic-settings.ts`, tested); unknown hosts show as the bare host |
| Doctor's name | `Practitioner` (Dr. Anu) | `name` (unchanged by this task unless edited) |
| Qualifications ("MBBS", "MD (General Medicine)") | `Practitioner` | `qualification[].code.text` (one per entry, in order) |
| Registration number | `Practitioner` | `identifier` with `type.text` "Medical council registration" and system `https://phoenix-clinic.lovable.app/id/registration` |
| Opening hours | `Location` (OPD) | `hoursOfOperation` (D2) |
| Banner image (optional) | `Binary` + `Organization` extension `.../StructureDefinition/letterhead-banner` | as Task C |

Website and social links: **`https://` only**, a full URL (not a bare handle), ≤ 200 chars, validated in
`clinic-settings.ts`. On screen they render as links with `rel="noopener noreferrer"` and `target="_blank"`;
in print they render as plain text (host + path, no `https://`).

Saving Settings writes the changed resources in **one transaction** with `ifMatch` on each (409 → "Changed
elsewhere, reload"). Builders/parsers in `src/lib/clinic-settings.ts` (extend) with tests.

### D2. Working days and sessions

1. Settings → **Opening hours**: per weekday, closed or up to two sessions (start/end, 15-minute steps).
   Default (seeded): Mon–Sat 09:00–13:00 and 17:00–20:00, Sunday closed. Plus a free-text "Also closed" line →
   `Location.availabilityExceptions` (e.g. "Closed on public holidays").
2. Stored as `Location.hoursOfOperation` — one entry per (session × same days), `daysOfWeek` codes `mon`…`sun`,
   `openingTime`/`closingTime` `HH:MM:SS`.
3. `src/lib/clinic-time.ts`: `SESSIONS` becomes the **fallback** only; `slotTimes(date, hours)` and
   `availableSlots(date, hours, now)` take the clinic's hours, so booking and the Stage 5 follow-up slot picker
   offer **no slots on closed days** and only within that day's sessions. A proposed follow-up window that falls
   only on closed days widens to the next open day. Tests: Sunday closed, Saturday morning only (if configured),
   a custom Wednesday, the fallback when the Location has no hours.
4. The hours are loaded with the clinic settings query (already cached); **no extra request on booking**.

### D3. The slip

1. Top of the A5 slip: either the **banner image** (if uploaded; full width, max 30 mm tall) **or** the text
   letterhead: clinic name (DM Serif Display), doctor's name + qualifications, "Reg. No. …", address, phone,
   hours in one compact line ("Mon–Sat 9–1, 5–8 · Sun closed"), tagline under the name. Text is the default: crisp in
   print and accessible.
   **Footer** of the slip (one small line, only what is filled in): website · email · social links, e.g.
   "swasthya-clinic.example · instagram.com/… ". Shown even with a banner.
2. Bottom: a **"Doctor's signature"** line, blank, for a wet signature. (A digital signature with safeguards is
   Stage 8 — do not add one here.)
3. **The clinic is called by its name everywhere** — the app shell's clinic line (short name when the space is narrow),
   the browser tab title ("Queue · Swasthya Clinic"), the counter's idle screen (name, tagline, website and social
   links as text — the patient can photograph them), and the slip — from the Organization name (no more hard-coded
   "Swasthya Clinic" in `app-shell.tsx`, `recent-visits.tsx`, `visit-queries.ts`; tests may keep literals).

### D4. Seed

Extend `scripts/seed-clinic.mjs` (idempotent, as today) to set: address "7, Kolam Street (demo), White Town, Puducherry
605001"; short name "Swasthya"; tagline "Family medicine, White Town"; website `https://swasthya-clinic.example`
(reserved `.example` domain); **no phone, email or social links** (any real-looking handle could belong to someone); Dr. Anu's qualifications "MBBS", "MD (General Medicine)"; registration
**`DEMO-0001`**; the default hours above with "Closed on public holidays"; and, with `--payment-qr`, upload
`scripts/assets/demo-upi-qr.png`. No banner is seeded (the text letterhead is the demo).

## Task E — Patient photo at registration (optional, with consent)

1. Registration form and patient edit: **"Add photo"** → if `navigator.mediaDevices.getUserMedia` works, a live
   preview with **Capture / Retake**; otherwise (or on "Choose file instead") a file input with
   `accept="image/*" capture="user"` (phones open the camera). No camera → nothing breaks.
2. A **required checkbox** before saving a photo: *"The patient agreed to a photo, for identification at this
   clinic only."* Recorded as the photo's `Attachment.title` ("Photo taken with consent, 20 Nov 2026") and
   `creation`. The camera stream stops as soon as the dialog closes.
3. Stored as a `Binary` (Task F: square crop, ≤ 480 px, WebP) and `Patient.photo[0].url = "Binary/<id>"`, saved
   with the patient in **one transaction** (replace = old Binary deleted in the same transaction; only Binaries
   this app created — never touch the published `/photos/` URLs). `photoUrl()` in `src/lib/patient.ts` resolves
   `Binary/<id>` to `/api/fhir/Binary/<id>` (Task F3).
4. Test only on `ZZTest` patients. **Never** change photos of the Synthea patients, Claudio Maria Ponti or the cast.

## Task F — Images: one safe path

1. `src/lib/images.ts`: pure size/crop maths with tests (`fitWithin`, `squareCrop`); a small browser helper that
   decodes with `createImageBitmap`, draws to `<canvas>` and re-encodes: QR → PNG ≤ 600 px; banner → WebP ≤ 1600 ×
   400; photo → WebP 480 × 480, quality 0.8. **Re-encoding strips EXIF** (no GPS from a phone photo). Reject
   anything that fails to decode; accept only `image/png`, `image/jpeg`, `image/webp` as input; **never SVG**.
2. Output > 300 KB after re-encoding → lower quality once, then refuse with a clear message.
3. **Serving:** `<img src="/api/fhir/Binary/<id>">`. HAPI returns the raw bytes when `Accept` is not a FHIR type —
   **verify this** on the tenant. In `src/lib/fhir-proxy.ts`, for `GET Binary/<id>` responses that are not FHIR JSON:
   pass the body through **as bytes** (no URL rewriting), only if the content type is png/jpeg/webp (else 415),
   with `X-Content-Type-Options: nosniff` and `Cache-Control: private, max-age=31536000, immutable` (a Binary is
   never edited — replacing creates a new id). Tests in `fhir-proxy.test.ts`. If raw serving doesn't work on HAPI,
   stop and report; the fallback is FHIR JSON → data URL in a React Query cache, but ask first.

## Task G — Dictation level 2: medicines

1. A mic button on the **Medicines** section of Finish visit (same browser speech service, `en-IN`, same tooltip and
   hiding rules as level 1). The doctor says, e.g.: *"Amlodipine 5 mg, one zero zero, after food, thirty days. Next.
   Paracetamol 650 SOS for three days. Next. Moxifloxacin eye drops one drop left eye four times a day five days."*
2. `src/lib/dictate-medicines.ts` (pure, tests beside it) splits on "next" / "next medicine" / sentence ends and
   parses each part into Stage 6's row model using the catalogue search and the dosage types:
   - **Name:** best catalogue match (`medicines.ts`); strength words ("650", "5 mg") help pick; no match → free text.
   - **How often:** "one zero one" / "1-0-1" / "one dash zero dash one" → pattern; "once a day/daily" → 1-0-0;
     "twice a day" → 1-0-1; "thrice / three times a day" → 1-1-1; "four times a day" → every 6 hours;
     "at night / bedtime" → bedtime; "every N hours"; "SOS / when needed / as needed"; "once a week"; "once".
   - **Food:** before food · after food · empty stomach. **Site:** left/right/both eye(s)/ear(s), nose.
   - **Duration:** "N days", "a week" → 7, "two weeks" → 14, "a month" → 30, "continue / long term" → continue.
   - Number words in Indian English ("half", "one and a half", "zero"), and the catalogue's default for anything
     not said.
3. Dictated rows join Stage 6's per-visit Finish draft (kept in memory until the visit is finished, so they survive
   a Send out). Results appear as **draft rows** (dashed turmeric outline, label "Dictated — check"), with any words that weren't
   understood shown beneath the row. **Each draft row must be confirmed (✓) or deleted before Finish visit is
   enabled.** Nothing dictated is ever saved unconfirmed. Editing a draft row's field confirms nothing by itself.
4. Tests: at least 20 phrases, including each "how often" form, an eye drop with site, an unknown name, a phrase with
   no duration (default used), and two medicines in one utterance.
5. Docs: dictation section in `security.md` already covers the speech service; add that medicines dictation
   produces drafts the doctor confirms.

## Task H — Small items

1. **Disabled buttons look disabled.** Today a disabled Save looks clickable. Fix through tokens/global CSS
   (`[disabled]`, `aria-disabled`: reduced contrast, `cursor: not-allowed`) — **do not edit `src/components/ui/*`**
   (D-009). Where a primary action is disabled, a short reason sits beside it ("Fill in the name to save").
2. **Hard-coded clinic name** removal (D3.3).
3. **Helper example matches the catalogue** (Stage 6 report, item 11): Amlodipine's default has no food instruction,
   so change the helper line to *"e.g. Metformin 500 mg tablet · 1-0-1 · after food · 30 days"* (the catalogue's
   own default). Do not edit `medicines.json`.
4. **Empty sections on the slip:** a visit with no diagnosis prints "Diagnosis —". Leave out any section with nothing
   in it (Diagnosis, Investigations, ℞), on the slip and in the patient view.

## Task I — Docs and changelog

CHANGELOG (Unreleased); `requirements.md` (new CL items: swimlanes, patient-facing view + counter, payment QR,
letterhead, opening hours, patient photo with consent, dictation level 2); `fhir-api.md` (Binary + extensions
`payment-qr`, `letterhead-banner`; Practitioner qualification/identifier; Location `hoursOfOperation`; raw Binary
via the proxy; the counter makes no FHIR requests); `architecture.md` (BroadcastChannel counter, single-screen
fallback, hardware-optional rule); `security.md` (QR swap risk and "last changed" line; photos now `Binary` behind
the same open proxy — update the "Patient photos are public files" row; EXIF stripped; consent line; counter shows
no diagnosis; images re-encoded, no SVG); `decisions.md` (D-025 lanes are a view over the one queue request, buttons
not drag; D-026 patient-facing view gets a payload, never fetches; D-027 letterhead in standard elements first,
hours on `Location.hoursOfOperation`; D-028 images re-encoded and served raw through the proxy); `roadmap.md` (Stage
7 row; Stage 8 = login + signature; the MedGemma row moves to Stage 10 "if time").

## Out of scope

Login and roles enforced by the proxy, the doctor's digital signature, verification codes (all Stage 8); dashboards
(Stage 9); waiting-room TV (Stage 10); touch input on the counter (patients only read it); a dynamic UPI QR with the
amount; Tamil on the counter; drag-and-drop between lanes; public holidays calendar.

## Verification

Tests, tsc, build; lint ≤ baseline. Demo day for checks: **2026-11-25** (`seed-demo-day.mjs 2026-11-25`, then
`--clear`).

Headless (Stage 3 screenshot method), front desk role:
1. Lanes at **1280**, **1100** (inner scroll) and **375** (stacked) with cards in at least five lanes, a Sent out card
   with countdown, Done collapsed.
2. Patient view overlay in each mode, and **two Chromium windows** (CDP: staff page + `/counter`) showing the
   enrolment view following typing, the checkout QR, the prescription view (no diagnosis text anywhere in the
   counter DOM — assert it), auto-clear after 60 s (fake timers in a unit test; one real 60 s wait is fine once).
3. Settings with letterhead, hours (Sunday closed), website + two test social links (added, shown on the slip footer and
   counter idle screen, then removed), QR "last changed" line; the slip with the text letterhead and
   the blank signature line; booking dialog offers **no slots on a Sunday**.

CDP on a **`ZZTest`** patient: register with a photo from a **fake camera** (`--use-fake-device-for-media-stream
--use-fake-ui-for-media-stream`, localhost only) → assert one transaction (Binary + Patient), the Binary is WebP
≤ 300 KB, and `GET /api/fhir/Binary/<id>` returns `image/webp` with `nosniff` → walk-in → … → finish with two
**dictated** medicines (feed the parser directly; Web Speech can't run headless) confirmed → checkout shows the demo
QR. **Network:** the queue page still makes **one** FHIR request per refresh; the counter makes **zero**. Count
requests and report the numbers. Upload and remove a test banner. Clean up: delete the ZZTest patient, its Binary
and visits; restore the seeded letterhead/hours/QR by re-running `seed-clinic.mjs --payment-qr`. Leave the tenant
clean.

---

## Codio report

### Part 1 (A, B, D, H)

Branch `stage7-front-desk` (merged `github/main` at 0.9.0 first). Commits: `stage7(A)`, `stage7(D)` ×2, `stage7(B)` ×2,
`stage7(H)`, `stage7(docs)`, this report. Order inside Part 1 was A → D → B → H: B's views need the clinic's name and
links, so D's clinic-profile query came first.

**What changed**

- **A — Swimlanes.** `groupByLane` / `stageSince` / `minutesInStage` in `visits.ts` (tests: each stage's lane in queue
  order, due recall to the top of Ready, no visit lost or doubled, minutes from the current status). `queue-lanes.tsx`;
  `VisitActions` gained a `card` layout: one primary button (Check in · Record vitals · Checkout) plus a **More** menu
  for No-show, Cancel, Send without vitals and Edit vitals — the list has these today and dropping them from lanes
  would have been a regression. `use-queue-view.ts` remembers Lanes · List (`phoenix.queueView`, try/catch).
- **D — Clinic identity.** One **clinic profile** request (the existing `PractitionerRole` + 3 `_include`s, both roles)
  replaces the Organization-only query; `clinicQuery` (write references) now derives from it instead of making its own
  request, and its display names come from the resources. `clinic-settings.ts`: `readLetterhead` / `withLetterhead` /
  `withDoctorDetails`, `platformOf` / `linkLabel` / `printLink` / `checkLink`, `readHours` / `toHoursOfOperation` /
  `withHours` / `checkHours` / `hoursLine`, `buildClinicSaveTransaction`, `sameResource` (key-order-insensitive, so only
  really changed resources are PUT). `clinic-time.ts`: `slotTimes(date, hours)`, `availableSlots(date, hours, now)`,
  `isOpenOn`, `weekdayOf`; `SESSIONS` is the fallback. `followUpSlots` skips closed days and widens a closed-only window
  (≤ 7 days). Settings has a Clinic details form (letterhead + hours, one Save). Slip: text letterhead, links footer,
  blank "Doctor's signature". Shell, tab titles, Recent visits ("ours"), Patients subtitle, Settings and the slip
  use the Organization name. `seed-clinic.mjs` sets the demo letterhead and hours idempotently.
- **B — Show to patient.** `counter.ts` (payload builders, message validation, `createCounterScreen` with the 60 s
  auto-clear), `use-counter.ts` (one channel per staff window, 300 ms ping, 5 s heartbeat, `bye` on close),
  `use-counter-screen.ts`, `patient-view.tsx`, `show-to-patient.tsx` (button + Radix full-screen overlay),
  `/counter` route. Buttons: registration/edit form (live follow when a counter is connected), checkout panel ("Show
  medicines", "Show payment to patient"), slip page. Shell: monitor icon "Open counter screen", chip "Counter screen
  connected" with **Clear**. `RecordMedicine.instruction` carries Stage 6's `patientInstruction`; `followUpLine` is
  shared by the slip and the counter.
- **H.** Unlayered CSS in `styles.css` for `:disabled` / `aria-disabled` (0.45 opacity, grayscale, not-allowed cursor,
  pointer events back on so the cursor shows); reasons beside disabled primaries (Settings ×2, follow-up booking,
  patient form on conflict). Helper example → Metformin (matches `m049`'s default). Slip omits empty Diagnosis and ℞
  (Investigations already did; the patient view omits all three).

**How each criterion was verified** — headless Debian Chromium over CDP (Node built-ins), dev server on CT110,
real tenant, demo day **2026-11-25** seeded, browser clock shifted to it; two demo visits put into Checkout and Sent
out (and one given a diagnosis, two medicines and a test) by a scratch script, all demo-tagged; every route visited
once before counting.

| Criterion | Result |
|---|---|
| A1 lanes for desk, list for doctor, toggle remembered | ✅ front desk sees lanes; doctor's `/` unchanged; toggle survives reload |
| A2 seven lanes; due recall → top of Ready with "Recall now" | ✅ 11:32: Fathima in Sent out "Nebulisation · recall in 8 min"; 11:45: top of Ready with the chip (`07-screens/lanes-sent-out-1280`, `lanes-recall-now-1280`); unit-tested |
| A3 lane headers with counts + summary line | ✅ "Total waiting 6 · Average wait 34 min · 1 sent out · Collected today ₹0"; `aria-live="polite"` on that line only |
| A4 card content, one desk button, none in doctor lanes | ✅ (see screenshots); clicking the card opens the patient (stretched link, buttons above it) |
| A6 Done collapsed | ✅ count + "Show" |
| A7 layout | ✅ 1280: 7 × 165 px, `scrollWidth` 1280 = viewport; 1100: page 1100, strip scrolls inside (1456 / 1034, `x mandatory`); 375: stacked, Waiting for vitals and Checkout open, page 375 |
| A8 network | ✅ 46 s on the lanes view: first load profile + day + invoices, then **one** `GET Appointment` at 16.8 s and 32.9 s |
| B1 modes, never the diagnosis | ✅ enrolment / checkout (₹250 in amounts mode) / prescription (plain lines, Tests to do) / idle; the staff panel shows "Essential hypertension", **the counter DOM does not** (asserted on `outerHTML`) and neither does the overlay |
| B1 auto-clear | ✅ fake timers in `counter.test.ts`; one real wait: idle **61.0 s** after Show medicines (incl. the 0.3 s ping) |
| B2 overlay on one screen, Back / Esc | ✅ with no counter, both checkout buttons open it; Esc closes |
| B3 counter: follows typing, chip, closing safe, no data in URLs | ✅ name appeared after typing the given name; mobile shown only while the mobile field was focused, gone on moving to email; Cancel → idle; closing the counter removed the chip and Show fell back to the overlay; **counter: 0 FHIR requests** (180 requests total were Vite/JS assets) |
| D1 letterhead saved in one transaction, https-only links | ✅ added two test social links (one invalid first → "Enter the full link, starting with https://"), Save = **one** `POST /api/fhir`; slip footer "swasthya-clinic.example · instagram.com/zztest.only · maps.app.goo.gl/zztest"; removed again (one POST); `seed-clinic` then reported all three resources `same` |
| D2 hours; booking | ✅ Settings shows "Mon–Sat 9–1, 5–8 · Sun closed"; booking Sunday 29 Nov → 0 slots, "The clinic is closed on Sundays.", option "Closed"; Saturday 28 Nov → 28 slots; no request when opening the dialog (hours from the cached profile) |
| D3 slip, name everywhere | ✅ `07-screens/slip-letterhead`; titles "Queue · Swasthya Clinic", "Settings · Swasthya Clinic", "Prescription · S. Nikhil Kumar · Swasthya Clinic"; shell "Swasthya Clinic · Puducherry" |
| D4 seed | ✅ run twice: second run `exists` ×6, `same` ×3 |
| H1–H4 | ✅ disabled Save: `cursor not-allowed`, opacity 0.45, grayscale (`07-screens/disabled-save`); slip without diagnosis/medicines has only TODAY; with them DIAGNOSIS · INVESTIGATIONS · ℞ |
| tests / tsc / build / lint | ✅ 321 tests (was 286), tsc clean, build OK, lint **32 errors / 6 warnings = baseline** (only pre-existing errors; new and changed code prettier-clean) |
| Tenant clean | ✅ `seed-demo-day 2026-11-25 --clear` (120 deleted, including the scratch diagnosis/medicines/test); 0 appointments on 25 Nov; 0 ZZTest patients (the form test was cancelled, never saved); letterhead/hours `same` as seeded |

**Deviations and notes for Bala**

1. **Decision numbers:** D-025…D-027 were already used by Stage 6, so the spec's D-025/026/027 are **D-028/029/030**
   (D-028 for images will be **D-031** in Part 2).
2. **Doctor's first load +1 request:** the shell now needs the clinic's name, so the doctor's queue also loads the
   clinic profile once per session (in parallel; cached 10 min). Before, only the front desk loaded the Organization.
   Refreshes are unchanged (one request).
3. **More menu on cards** (A4 says "one primary button"): kept No-show / Cancel / Send without vitals / Edit vitals
   behind ⋯ so lanes don't lose actions the list has. Easy to remove if you'd rather not.
4. **"Open counter screen"** is an icon button (monitor) in the top bar, not a menu entry — the shell has no menu.
   Hidden where `BroadcastChannel` is missing.
5. **Clear** for the counter sits in the "Counter screen connected" chip. A new `clinic` message gives a counter
   opened before any Show its clinic name for the Welcome screen without clearing anything shown.
6. **Doctor's name** is shown read-only in Settings (the spec allows editing; not needed for the demo).
7. Route `head()` descriptions still say "Swasthya Clinic" in some static SEO meta (server-rendered, no FHIR at SSR);
   everything visible uses the Organization name.
8. **Ops:** CT110 was swapping (load 44): 39 orphaned headless Chromium processes from an earlier session (parent
   PID 1, ~1.4 GB) — killed by exact PID. My CDP helper kills its browser in `finally`.

**Proposed scar-tissue entries** (not edited)

- **[phoenix] Headless CDP: a background tab gets no focus events.** With two targets open (staff + `/counter`),
  `el.focus()` in the non-front tab fired no `focus`/`focusin`, so focus-driven UI (mobile shown only while focused)
  looked broken. **Fix:** `Page.bringToFront` + `Emulation.setFocusEmulationEnabled({enabled: true})` before typing.
- **[global] Compare FHIR resources by canonical JSON, never `JSON.stringify`.** HAPI returns keys in its own order, so
  an "only write if changed" check with `JSON.stringify` re-PUTs unchanged resources every time (seed-clinic did, on
  the second run). Sort keys (and drop `meta`) before comparing.
- **[proxmox/phoenix] Orphaned headless Chromiums pile up on CT110.** A CDP script that exits without killing its
  browser leaves it under PID 1; a few sessions later the 4 GB container swaps and tsc takes minutes. Kill the
  browser in `finally`; at session start check `ps -eo ppid,args | awk '$1==1 && /chromium/'`.

### Part 2 (F, C, D banner)

Commits `stage7(F)`, `stage7(C)`, `stage7(D)` (banner), `stage7(docs)`, this report.

**What changed**

- **F.** `images.ts`: `fitWithin`, `squareCrop`, `planEncode` (QR PNG ≤ 600; banner WebP ≤ 1600 × 400 at 0.85; photo
  WebP 480² at 0.8), `lowerQuality` (one retry, WebP only), `sniffImageType` (magic bytes), `checkImageFile` (≤ 5 MB,
  declared type *and* bytes must be PNG/JPEG/WebP) and `reencodeImage` (createImageBitmap → canvas → base64; QR drawn
  without smoothing on white). Proxy: `GET Binary/<id>` whose upstream answer is not JSON → bytes untouched for
  png/jpeg/webp, else 415; `nosniff`, `private, max-age=31536000, immutable`, ETag kept; searches, JSON reads and errors
  stay on the text path. `binaryImageUrl` in `fhir-client.ts`. Tests: 6 image, 3 proxy, 1 client.
- **C.** `clinic-settings.ts`: `readClinicImage`, `buildClinicImageTransaction`, `buildRemoveClinicImageTransaction`,
  `lastChangedText` (tests: upload, replace deletes old, remove, only `Binary/<id>` urls count). `useSaveClinicImage`
  re-encodes then posts one transaction. `ClinicImageField` (Settings), small QR + "last changed" in the checkout panel,
  QR in the patient view's checkout mode. `seed-clinic --payment-qr` (bytes compared, so re-runs say `same`).
- **D banner.** Same field and path with `letterhead-banner`; the slip prints it ≤ 30 mm tall instead of the text
  letterhead; footer and signature stay.

**Verification** (headless Chromium over CDP, dev server, real tenant; demo day 2026-11-25 reseeded)

| Criterion | Result |
|---|---|
| F3 HAPI raw serving (verify first) | ✅ probe Binary (1×1 PNG): `Accept: image/*` and `*/*` → 200 `image/png` 70 bytes with PNG magic; `application/fhir+json` → JSON. Probe deleted (410). No fallback needed |
| C2 placeholder inside `Attachment.url` | ✅ probed on a throwaway `ZZTest probe org`: `urn:uuid:…` came back as `Binary/<id>`; probe Binary and Organization deleted |
| F1 never SVG | ✅ an SVG renamed `.png` → "Choose a PNG, JPEG or WebP image.", **0 requests**; unit tests for type/bytes mismatch and > 5 MB |
| F1 re-encode, F2 size | ✅ QR replaced with a 1280 px screenshot → stored `image/png` 13,795 bytes (≤ 600 px); banner from a 1100 × 900 screenshot → `image/webp` 18,736 bytes, 489 × 400 |
| F3 serving headers | ✅ `GET /api/fhir/Binary/<id>` → 200 `image/png` / `image/webp`, `x-content-type-options: nosniff`, `cache-control: private, max-age=31536000, immutable` |
| C1 shown at checkout and to the patient; independent of the payment setting | ✅ `07-screens/checkout-qr-1280`, `patient-view-checkout-qr-1280` (the QR is rendered whenever one is stored; the payment section is separate) |
| C2 one transaction; replace deletes old | ✅ replace = one `POST /api/fhir`; the old Binary then answers **410** |
| C3 "last changed" | ✅ Settings and checkout: "QR last changed 20 Nov, 9:19 pm" (`07-screens/settings-payment-qr-1280`) |
| C4 demo QR | ✅ `seed-clinic --payment-qr`: `updated`, then `same`; restoring after the test replaced (and deleted) the test Binary |
| C5 Remove | ✅ via the banner (same code path): one `POST`, Binary 410 |
| D banner | ✅ upload one `POST`; slip header image 113 px (= 30 mm); footer still "swasthya-clinic.example"; after Remove the slip shows the text letterhead again (`07-screens/slip-test-banner`) |
| tests / tsc / lint | ✅ 336 tests; tsc clean; lint 32 errors / 6 warnings (baseline) |

**Notes**

1. The seeded demo QR is uploaded as the asset's own PNG bytes (592 × 682, 21 KB): Node has no canvas and adding one
   would be a dependency. The browser path re-encodes every upload.
2. Remove has no confirmation dialog (re-uploading is easy, and the QR's "last changed" makes any change visible).
3. Tenant at the end of Part 2: demo QR seeded (as the spec's demo state), no banner, the 2026-11-25 demo day still
   seeded for Parts 3–4 (cleared at the end).

### Part 3 (E)

Commits `stage7(E)`, `stage7(docs)`, this report.

**What changed** — `patient.ts`: `buildPatientPhotoTransaction` (POST Binary + POST Patient or PUT with ifMatch; DELETE
the old photo only when it is a Phoenix `Binary/<id>`), `photoConsentTitle`, `isOwnPhoto`; `patientPhotoSrc` (the
spec's `photoUrl()`) resolves `Binary/<id>` to `/api/fhir/Binary/<id>`. `fhir-client.ts`: `savePatientTransaction`.
`photo-capture-dialog.tsx`: camera (getUserMedia, front-facing, mirrored preview) with Capture / Retake, "Choose file
instead" / file fallback (`accept="image/*" capture="user"`), square crop and WebP via `images.ts`, required consent
box with the reason beside the disabled "Use photo"; every track stopped on Use, Cancel, Esc and unmount. The
registration / edit form shows the current or new photo with Add / Change photo.

**Verification** — Chromium with `--use-fake-device-for-media-stream --use-fake-ui-for-media-stream` (localhost),
real tenant, clock on 2026-11-25:

| Criterion | Result |
|---|---|
| E1 camera, Capture | ✅ live preview 960 × 540 from the fake camera; Capture → square preview |
| E2 consent required; recorded | ✅ "Use photo" disabled with "Tick the consent box to use the photo." until ticked; `photo[0].title` "Photo taken with consent, 25 Nov 2026", `creation` 11:50:05 +05:30 |
| E2 camera stops | ✅ a `MediaStreamTrack` counter (instrumented `getUserMedia` / `stop`): 1 live while open → **0 after Esc**, 0 after Use |
| E3 one transaction | ✅ Create patient with photo = one `POST /api/fhir`; Patient `photo[0].url` `Binary/…`; Binary `image/webp`, **2,232 bytes** (≤ 300 KB) |
| E3 replace deletes old | ✅ Edit → Change photo → Save changes = one `POST`; the first Binary then answers **410** |
| F3 serving | ✅ `GET /api/fhir/Binary/<id>` → 200 `image/webp`, `nosniff` |
| Shown everywhere a photo is | ✅ walk-in booked for the ZZTest patient; its lane card loads `/api/fhir/Binary/<id>` |
| E4 test patients only | ✅ only `Lakshmi ZZTest-Narayanan` was given a photo; no cast or Synthea photo touched |
| tests / tsc / lint | ✅ 339 tests; tsc clean; lint at baseline |

**Notes** — 1. Headless check pitfall: with a shifted clock, React regenerates the tree after hydration; clicking a
server-rendered button before that does nothing. The checks now wait for a client-only element (the counter button).
2. The new photo isn't sent to the counter's enrolment view until saved (the view accepts same-origin paths only, not
`data:` URLs). 3. The ZZTest patient and its walk-in are kept for Part 4's end-to-end run and removed by exact id
afterwards.

### Part 4 (G)

Commits `stage7(G)`, `stage7(docs)`, this report.

**What changed** — `dictate-medicines.ts`: `splitMedicines` (next / next medicine / sentence ends), Indian-English
number words (incl. "half", "one and a half", "six fifty" → 650, "twenty one"), phrase finder for how often (first
said wins), food, site, durations and amount + unit (a count of tablets/capsules/drops etc. > 10 is read as a
strength, so "500 capsule" isn't 500 capsules), then the best catalogue match among the remaining words (the generic
name must match; strength and form words raise the score; edit distance ≤ 2 on long names forgives "amlodepine");
no match → free text from the words before the first understood phrase; leftover words reported. `MedicineDraft`
gained `dictated?: {heard, unparsed}`; `checkFinishVisit` refuses rows that still carry it. `dictation.tsx`: the level-1
mic became a generic `SpeechButton` (same `en-IN` service, tooltip "Dictation uses your browser's speech service",
hidden without speech recognition); `DictationButton` wraps it unchanged in behaviour. `MedicineRow`: draft styling,
Heard: “…”, Not understood, ✓ Confirm; the row's ✕ also works on a single dictated row. Finish visit: mic beside the
helper line, interim words shown, rows appended to the per-visit draft (an untouched empty row is replaced), "Finish
visit" disabled with "Confirm or delete the dictated medicines to finish."

**Verification**

| Criterion | Result |
|---|---|
| G4 ≥ 20 phrases | ✅ 31 tests: the spec's three examples; 1-0-1 in words / digits / "dash"; once a day, daily, twice, thrice, three times, four times (→ every 6 h), at night, bedtime, every 8 hours, SOS, when needed, as needed (inhaler), once; before/after food, empty stomach; left eye, both ears; N days, two weeks, a week, a month, long term, continue; half and one and a half; "six fifty"; no duration → catalogue default; unknown name → free text; words not understood; an unsupported interval reported; near-miss name; no site on an oral medicine; two medicines in one utterance |
| G3 drafts must be confirmed | ✅ unit test (`checkFinishVisit` refuses) and end to end: two rows "Dictated — check", Finish disabled with the reason; editing row 2's days kept both as drafts; after ✓ on both, Finish enabled |
| G1 mic, same rules | ✅ shown on Medicines with the level-1 tooltip; Web Speech can't run headless, so a stub `webkitSpeechRecognition` (injected with `addScriptToEvaluateOnNewDocument`) delivered one final result — the real button → parser → draft path ran |
| G3 drafts survive Send out | by construction: they live in the same per-visit `drafts` map as everything typed (Stage 6); not separately clicked through |
| End to end (spec's CDP run) | ✅ ZZTest patient with a fake-camera photo → walk-in → send to doctor → call in → two dictated medicines confirmed → Finish = one `POST /api/fhir` → desk checkout shows the demo QR ("last changed 20 Nov, 9:19 pm") → Show medicines: "Take 1 tablet in the morning, after food, for 30 days" / "Take 1 tablet when needed, after food, for 2 days" (2 = my edit in the draft) |
| Network | ✅ queue: one request per 15 s refresh (Part 1 measurement, unchanged since — no queue code touched after A); counter: 0 FHIR requests |
| tests / tsc / build / lint | ✅ 371 tests (286 at the start of Stage 7), tsc clean, build OK, lint 32 errors / 6 warnings = baseline |
| Tenant clean | ✅ ZZTest patient removed by an exact-id list found from its Patient id (2 MedicationRequests, the note, Encounter, Appointment, Patient, photo Binary); both test photo Binaries 410; demo day `--clear`ed (78 deleted); `seed-clinic --payment-qr` → letterhead / hours / QR as seeded; 0 appointments on 25 Nov, 0 ZZTest patients; no banner |

**Notes**

1. Screenshots: `07-screens/finish-dictated-drafts-1280` was taken on demo visit token 6 (dictated, then "Not yet",
   nothing saved; the demo day was cleared afterwards).
2. Free-text rows from dictation have no amount (the catalogue has no default for them), so the row asks for one before
   Finish — the doctor fills it while checking.

**Proposed scar-tissue entry**

- **[phoenix] Web Speech can't run headless — stub the constructor, not the parser.** Injecting a fake
  `webkitSpeechRecognition` (start → one `onresult` with `isFinal`, then `onend`) via
  `Page.addScriptToEvaluateOnNewDocument` exercises the real mic button, parser and UI. Same trick works for any
  browser-only API the CI box lacks.
