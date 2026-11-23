# Spec 09c — Feedback round 1 (Bala's hands-on testing, 22–23 Nov)

| | |
|---|---|
| Author | Claudio, from Bala's testing notes (`Doctor.docx`, 23 Nov) |
| Implementer | Codio (CT110) |
| Branch | `stage9c-feedback`, from `github/main` (0.12.1) |
| New dependencies | None |
| Status | Ready for implementation |

Small, user-visible fixes found by using the app as the doctor. One commit per task. These come **before** the Help
page, so the help describes the screens as they will be.

**Rule for every screen from now on (add it to `AGENTS.md` project rules):** no internal identifiers on clinic-facing
screens — no FHIR ids, no request lines (`PUT Patient/…`), no LOINC/SNOMED codes outside the places that deliberately
show them (vital-sign chart captions stay). Patients are identified by **name and MRN**.

## Task A — One menu bar, every item labelled

1. The top bar holds every destination as **icon + label**, in this order: Queue · Patients · Appointments ·
   Practice (doctor only) · Counter screen · Settings (doctor only). The settings gear and the counter-screen icon
   move into this bar; neither stays a bare icon.
2. Then the signed-in person and Sign out, as now.
3. Narrow screens (< 1024 px): the same items in a menu button; labels kept. No horizontal scroll at 375.
4. Active item styled as today (cream pill). `aria-current="page"` on the active item.

## Task B — Follow-up calls for the front desk (not the dashboard)

The front desk does **not** get the Practice page (it shows diagnoses and money). It gets the part that is his job:
calling patients whose follow-up is due or overdue.

1. On **Appointments**, the front desk sees a **"Follow-up calls"** section (it replaces "To book" for the desk):
   each row shows the patient (name, MRN), the doctor's reason ("BP review"), the window ("was due by 18 Nov" /
   "due 25–29 Nov"), the **mobile number** (full, the desk calls it; "No mobile on record" when absent), and
   actions: **Book** (opens the existing booking with the window pre-filled) · **No answer** · **Declined**.
2. **No answer** and **Declined** are recorded on the proposed follow-up Appointment as a `note` line
   ("23 Nov 2:10 pm · No answer · front desk"), and **Declined** also sets it `cancelled` with
   `cancelationReason` text "Patient declined follow-up". No answer keeps it in the list, showing the last attempt
   ("Tried 23 Nov, no answer"). Writes go through the existing proxy rules (Appointment is a desk resource).
3. Order: overdue first (oldest due first), then due within 14 days; older than 60 days overdue behind
   "Show older (n)". Keep Stage 9's "Later (n)" for those due more than 14 days ahead (hardening item #1).
4. The practice dashboard's follow-up numbers treat **Declined** as its own outcome (not "missed", not "overdue"):
   add it to the bar and the table.

## Task C — Appointments: "To book" collapsed for the doctor

For the **doctor**, the To book / Follow-up section on Appointments starts **collapsed** to a one-line summary
("Follow-ups to book: 13 overdue, 17 due soon"), so the day's appointments are the first thing she sees. Open/closed
remembered per device (localStorage in try/catch).

## Task D — Patients list: the "Load more" bug

Reported: "Load more" stays active after all patients are loaded and keeps appending the **same** patients
(e.g. "M. Karthik, 19 Jul 1985" eight times; "Xavier Raj" three times).

1. **Find the cause first and write it in the report.** Leads: the search has no `_sort`, so order is undefined
   between executions; every page is fetched with `Cache-Control: no-cache`, which may make HAPI re-run the search
   for each page instead of paging its stored result; the `next` link may still be present on the last page.
2. Fix: a deterministic order (`_sort=family,given,_id` or whatever HAPI accepts with `_id` as the final tie-breaker —
   measure), page only through the server's `next` link, no `no-cache` on page requests (only on the first page after
   a save), and **dedupe by id** on the client as a safety net. The button disappears when there is no `next` link
   or when the count shown reaches the total.
3. Test: a fake server that returns overlapping pages and a `next` link on the last page → no duplicates, button
   gone at the end. Verify on the tenant: load every page of the ~460 patients; the list has exactly as many unique
   ids as the server's `_summary=count`.

## Task E — Patients list: the columns a clinic uses

1. Columns: **Patient** (photo or initials, name) · **MRN** (SWC-…; "—" for records without one, e.g. Synthea) ·
   **Gender** (plain text, not a pill) · **Date of birth** (with age; "about 1967 · ~59 y" for estimates).
2. **No Edit button and no chevron column** on the list. The whole row opens the patient (a real link: keyboard,
   middle-click, hover prefetch as today).
3. Search box placeholder and behaviour: **"Search by name or MRN"** — an input matching `SWC-` (case-insensitive,
   with or without the dash) searches the MRN identifier; anything else searches name as today. (Mobile search waits
   for Spec 10's register redesign.)
4. The subtitle "read from and saved to FHIR R4" becomes the count: "461 patients".

## Task F — Patient page: edit from the profile; no raw ids

1. The profile header shows **MRN** where it shows `PATIENT · <fhir id>` today: "SWC-0412". No MRN → nothing.
2. A **pencil "Edit"** button in the profile header (top right of the card) opens the existing edit dialog. Both roles
   (the desk edits demographics).
3. The edit dialog's title line `PUT PATIENT/…` is removed; the title is "Edit Abdul Rahman". Same for the new-patient
   dialog (no `POST Patient`).
4. Sweep the app for other clinic-facing raw ids / request lines and remove them (list what you found in the report).
   FHIRView-style developer detail does not belong in Phoenix.

## Task G — Demo names (only if Bala asks)

Bala is confirming with Dr. Anu Darshini whether her name may be used. **Do nothing now.** If he asks to rename, it is
a seed change (Practitioner name, PractitionerRole display, letterhead, demo signature label), plus the login page
and docs — be ready to list every place the name appears (`git grep -n "Anu Darshini"`), and put that list in the
report.

## Task H — Docs

CHANGELOG (Unreleased), AGENTS.md (the no-internal-ids rule), requirements.md (follow-up calls), security.md (the desk
now sees full mobile numbers in the call list — that is the purpose; still no clinical data), decisions.md (D-039
follow-up call outcomes on the Appointment; Declined as an outcome), screenshots at 1280 and 375 of the new bar, the
call list, the patients list and the profile header.

## Verification

Tests, tsc, build; lint ≤ 23. Headless both roles: the bar (labels, order, role differences, narrow menu); the desk's
call list with Book / No answer / Declined on a `ZZTest` follow-up (then clean up); the doctor's collapsed section;
all patient pages loaded with zero duplicates and the count matching `_summary=count`; row opens the patient; edit
from the profile; no FHIR id or request line in the DOM of the queue, patients list, patient page and dialogs
(assert). Network: patients list still one request per page.

---

## Codio report

Branch `stage9c-feedback`, 13 commits on `github/main` (0.12.1; main has not moved). Bala's answers of 23 Nov
(overdue Book, `comment`, confirm on Declined, proxy test, demo mobiles) are folded in below.

**Checks (final):** 36 files / 615 tests pass **without** `.env.local` too; `tsc` clean; build passes; lint **22**
errors (baseline 23). Every changed file is prettier-clean except `src/routes/patients.tsx`, whose 3 errors are the
same Lovable lines as on `main` (meta descriptions, the "of N patients" line), none of them changed here.

### A — One menu bar (commit `13092b2`, previous session)
Verified headless: desk bar Queue · Patients · Appointments · Counter screen; doctor bar adds Practice and
Settings in spec order; `aria-current="page"` on the active item (Queue on `/`, Appointments on `/appointments`);
at 375 px a **Menu** button lists all six, labelled, with no sideways scroll. Screens `bar-*-1280.png`,
`bar-doctor-375-menu.png`.

### B — Follow-up calls
- `callList` / `dueText` / `recordCall` / `lastCallText` / `isDeclined` in `checkout.ts` (tested); component
  `follow-up-calls.tsx`; mutation `useRecordFollowUpCall` writes the saved Appointment into the cache (no refetch);
  the search adds `Patient.identifier,Patient.telecom` (Appointments stay whole: they are PUT back).
- **Deviation (agreed):** the call line goes in `Appointment.comment`, not `note`. R4 Appointment has no `note`;
  on the tenant HAPI accepted a `note` with 201 and dropped it silently, kept `comment`, and a cancel with
  `cancelationReason` and a two-line comment saved as sent. **Added (agreed):** Declined asks to confirm.
- **Overdue Book (Bala, item 1):** `followUpSlots` offers the next 14 open days from today when the window has
  wholly passed; the dialog says "was due by …" and "The requested days have passed. Choose one of the next 14 open
  days." Verified: an overdue `ZZTest` follow-up offered Mon 23 Nov … Tue 8 Dec (no Sundays), was booked 24 Nov
  9:00 am, and on the server stayed `FOLLOWUP` with its window, `booked`.
- Dashboard: `classifyFollowUps` adds `declined` (cancelled with the reason; other cancellations still left out);
  bar, table ("Declined (told the desk no)"), the kept-rate base and the card's "based on" line include it (the
  last two were not in the spec; leaving declines out would let them raise the rate). `cancelationReason` added to
  the dashboard's `_elements`.
- Verified headless (desk): rows with name + MRN, reason, "was due by 18 Nov" / "due 25–29 Nov" / "due 28 Nov – 2
  Dec", full mobile, "No mobile on record"; overdue all before due, oldest first; "Later (6)"; one follow-up search
  on load; No answer → exactly 1 PUT, row shows "Tried 23 Nov, no answer"; Declined → confirm, nothing sent before,
  then exactly 1 PUT, row leaves; Book → booked, row leaves; doctor: To book, no call buttons, no numbers; dashboard
  table "Declined 1". No sideways scroll at 375. Screens `follow-up-calls-frontdesk-1280/375.png`.

### C — "To book" collapsed for the doctor
`useToBookOpen` (`phoenix.toBookOpen`, storage in try/catch, `useSyncExternalStore` like the queue view). The
header is one button (`aria-expanded`, `aria-controls`): "Follow-ups to book: 15 overdue, 16 due soon" (the colon
is visually hidden). Verified: starts collapsed, 58 px tall; open and closed each survive a reload. Screen
`to-book-doctor-collapsed-1280.png`.

### D — "Load more" repeated patients
**Cause (measured on the tenant, 473 patients):** HAPI's `next` links here are `_offset` links, so every page
re-runs the search; with no `_sort` the order differs between runs and pages overlap: walking all 10 pages gave
473 rows but **395 unique** (78 repeated, 78 never shown). It is the same with `no-cache` on every page or only on
the first, so `no-cache` was not the cause. The last page had no `next` link; the button stayed because the hook
didn't check counts and the repeats kept the shown count below the total.
**Sort, measured:** `family,given,_id` and `family,given` silently return **44 of 473** (no error) — unusable;
`family,_id` and `given,_id` page all 473 once; `family,_id` puts every patient without a family name last in id
order, so **`given,_id`** (D-040). HAPI also omits `Bundle.total` on a first page unless `_total=accurate` is sent
(same ~290 ms), which the count subtitle and the stop rule need — found during verification, added.
**Fix:** `_sort=given,_id&_total=accurate`; pages only via `next`; `no-cache` only on a first page within 60 s of a
patient save on this device (`notePatientSaved` in create/update/transaction saves); `mergePatientPages` dedupes by
id; `nextPatientPage` stops when there is no `next` or the total is shown.
**Tests:** a fake server with overlapping pages and a `next` link on its last page through a real `QueryClient`
infinite query → 6 unique, button gone, 3 requests (not 10); no-cache only on the first page soon after a save.
**Tenant:** clicked Load more 9 times → 474 rows, **474 unique = `_summary=count` 474**, button gone, **10
requests for 10 pages**; the list loads with 1 request.

### E — Patients list
Columns Patient · MRN ("—" without one) · Gender (plain) · Date of birth with age (`birthAndAgeText`: "12 Mar
1984 · 42 y", "about 1967 · ~59 y"). No Edit, no chevron: the name link is stretched over the row/card
(`after:absolute inset-0`), so keyboard, middle-click and hover prefetch work. Search "Search by name or MRN":
`patientSearchTerm` → `identifier=<mrn system>|SWC-0412` for `SWC-0412`, `swc412`, `SWC-412`; "SWC" alone
searches nothing yet. Subtitle "473 patients" (the unfiltered total, kept from cache while searching — no extra
request). Verified: headers, no Edit/chevron, MRN search with and without dash finds 1, a real mouse click on the
MRN cell opens the patient, subtitle = `_summary=count`, 375 px without sideways scroll. Screens
`patients-list-1280/375.png`.

### F — Profile; no raw ids
MRN eyebrow ("SWC-9901") replaces "PATIENT · <id>" (shown with or without a visit); pencil **Edit** for both roles
opens the edit dialog, titled "Edit Arun ZZTest-Kumar". **Sweep — found and removed:** `GET Patient/{id}` (edit
dialog while loading), `PUT Patient/{id}` / `POST Patient` (patient dialog), `POST Appointment + Encounter`
(booking dialog), `PUT Appointment (proposed → booked)` (follow-up booking), "Observations · vital signs" (vitals
section), the FHIR id on "Patient not found", "saved directly to / created on the FHIR server" (patient dialog).
**Also:** server messages on screen pass through `clinicMessage` (drops `HAPI-nnnn:`, `Type/id[/_history/n]` and
UUIDs) — a HAPI 500 seen while measuring quoted internal partition ids. **Kept on purpose:** LOINC captions on the
vital cards (spec), the prescription verification code (printed for `/verify`), page meta descriptions (not on
screen). Verified by assertion (no UUID, no request line, no `Type/id` in `innerText`) on the queue, Appointments
and patient page for both roles, the patients list, and the edit, new-patient, booking and follow-up dialogs.
Screens `profile-header-frontdesk-1280/375.png`.

### Bala's items 3–4
- `fhir-proxy.test.ts`: the own-error test stubs fake FHIR and sign-in settings; the suite passes with no env.
- Demo mobiles (D-041): `demoMobile(mrn)` = `+91500000xxxx` in `scripts/lib/demo-cast.mjs`, noted there, in both
  seed scripts, security.md and operations.md. Cast: `seed-demo-patients.mjs` run → 10 Patients updated, all else
  unchanged. History: new `--add-mobiles` → 226 of 452 (even MRNs); re-run → 0. The form's `keepMobile` skips the
  6–9 rule only for the stored number saved back unchanged (tested; headless: saving a patient with a 5-series
  mobile unchanged succeeded).

### G — Demo names (nothing changed)
`git grep -n "Anu Darshini"` outside `docs/specs`: CHANGELOG.md (4), README.md (2), docs/operations.md (1),
docs/requirements.md (2), scripts/lib/clinic.mjs (2), scripts/seed-clinic.mjs (1), src/lib/clinic-settings.ts (1),
src/lib/session.ts (1), src/lib/slip-server.ts (3), src/lib/visit-queries.ts (1), and tests: sign-in-form,
auth-server, clinic-settings (3), clinical (2), finish-visit (3), investigations (2), rx-signature (3), session,
visits. Specs: 01c, 02, 02b, 04, 05, 08 (5), 08b, 09c. "Dr. Anu" alone also appears in docs/fhir-api.md (11),
decisions, operations, security, seed-clinic.mjs, and in src: finish-visit.ts, investigations.ts, fhir-client.ts,
visit-queries.ts, checkout-panel.tsx, finish-visit-panel.tsx. The username `anu` (session.ts) and the identifiers
`anu-darshini` / `anu-darshini-doctor` (seed-clinic, clinic.mjs, slip-server, visit-queries) are keys, not display
text; renaming them would need a re-seed.

### H — Docs
CHANGELOG (Unreleased), AGENTS.md (no-internal-ids rule), requirements (CL-17, CL-42–44, NF-1, NF-7), security
(full mobiles in the call list; 5-series; no ids on screen), decisions D-039 – D-041, fhir-api (list URL, follow-up
search, record-a-call write, state diagram), architecture (shell), operations (`--add-mobiles`, cast mobiles).

### Notes
- The dev-mode React hydration warning (session-dependent header) appears on these pages as on `main`.
- Headless: one Chromium at a time, closed in `finally`, orphans (parent PID 1, incl. `chrome_crashpad_handler`)
  checked before each run — none found after adding `--disable-crash-reporter --disable-breakpad`. Test data was
  `ZZTest-*` only and is deleted (re-read with `no-cache` until gone; 0 `ZZTest` patients on the tenant).

**Proposed scar-tissue entries** (Bala files the crashpad one):
- `[phoenix]` HAPI pages with `_offset` and re-runs the search per page: without `_sort`, pages overlap and
  patients go missing (473 rows / 395 unique); some sorts silently drop rows (`family,given,_id` → 44 of 473).
  Sort every paged search with a final `_id`, and walk every page against `_summary=count` before trusting it.
- `[phoenix]` HAPI omits `Bundle.total` on a first page unless `_total=accurate` is sent; an earlier probe that
  read the total from "any page" hid this.
- `[phoenix]` R4 Appointment has no `note`; HAPI accepts and silently drops it (201). Read back any element you
  add to a resource type for the first time.

