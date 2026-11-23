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

_To be filled in by Codio._
