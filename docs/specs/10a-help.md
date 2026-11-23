# Spec 10a — In-app Help and the judges' tour (+ three small fixes)

| | |
|---|---|
| Author | Claudio (Bala, 22 Nov: "do we have a help document? … that should be the first priority") |
| Implementer | Codio (CT110) |
| Branch | `stage10a-help`, from `github/main` (0.13.0) |
| New dependencies | **None** (no markdown library) |
| Status | Ready for implementation |

## Why

Judges arrive cold, and a clinic owner adopts software only if the front desk can learn it in an afternoon. Phoenix
has developer docs but nothing for its users. The help text is written: **`docs/help/help.md`** (Claudio). This stage
puts it in the app, checks every word against the real screens, and fixes three things found in 9c's screenshots.

## Task 0 — Three fixes from 9c

1. **Patients without an MRN in the follow-up call list** (e.g. "G. Senthil", "K. Lakshmi", "P. Revathi" show a "?"
   avatar and no MRN). Find why (history seed? name parsing?), fix the data with an idempotent seed step (give each
   clinic patient an `SWC-` MRN if missing; never touch Synthea patients), and make the avatar fall back to initials
   from `name.text` when `given` is empty.
2. **One patient, several open follow-ups** (e.g. Marie Josephine, due 3 Oct and 16 Oct): the call list shows **one row
   per patient** with "2 follow-ups" and the reasons; Book books the newest and closes the older ones as superseded
   (`cancelled`, `cancelationReason` "Superseded by a later follow-up"); No answer / Declined apply to all of that
   patient's open follow-ups. The dashboard counts superseded ones as neither kept nor missed.
3. Confirm the desktop patients list isn't faded at rest (Claudio's live check: it isn't; the 9c screenshot caught a
   transition). If a transition fades rows on load, shorten or drop it.

## Task A — Render the help without a library

1. `src/lib/help.ts`: parse **`docs/help/help.md`** at build time (import it with Vite's `?raw`) into sections, with a
   **minimal renderer for exactly the subset it uses**: `#`/`##`/`###` headings, paragraphs, numbered and bulleted
   lists (one level), `**bold**`, `*italics*`, `` `code` ``, and the `[desk] [doctor] [both] [tour]` tags on `##`
   headings. Output React elements, never `dangerouslySetInnerHTML`. Tests beside it (each construct; a tag filter).
2. Anything outside that subset is a build-time test failure, so the help can't silently render broken.

## Task B — `/help` in the app

1. A **Help** item at the end of the menu bar (icon + label, both roles) and on the narrow menu.
2. `/help` shows **Getting started**, **A patient's visit**, the role's own section (**Front desk** or **Doctor**), and
   **Privacy, in short**. A small "Show the other role's help" link at the bottom shows the rest (read-only text; it
   reveals no data).
3. Left: a sticky contents list (sections and `###` tasks); right: the text, max ~70 characters a line, brand
   typography. One column below 1024 px with the contents as a collapsible "On this page".
4. **Context links:** a small `?` link next to the page title on Queue, Patients, Appointments, Practice and Settings,
   and in the Finish visit and Checkout panels, opening `/help#<the right task>` (anchors from the headings).
5. No FHIR requests on `/help`.

## Task C — `/tour` for judges (public)

1. `/tour` renders the **Tour for judges** section, public (no sign-in), `noindex`, with the clinic name and a big
   **Sign in** button at the end.
2. On `/login`, under the demo accounts box: **"New here? Take the 10-minute tour →"**.
3. The README's top gets the same tour link.

## Task D — Check every word against the app

1. Walk **every step** of `help.md` in headless Chromium as the role it's written for (one Chromium at a time,
   crash reporter off, orphans checked). Every **bold** button or label must exist exactly as written on that screen.
2. Where the help names something differently from the app, **fix the help text** (not the app) unless the app's
   label is clearly worse — then ask Bala. List every change in the report as *was → now*.
3. Where a step can't be done as described (a missing feature, a different flow), say so in the report; don't invent.
4. The tour: run it end to end on a fresh demo day for today (dry run first), screenshots of each step.

## Task E — Docs

CHANGELOG, requirements.md (help, tour), README (tour link), AGENTS.md: *"When a change renames a button or changes a
flow, update `docs/help/help.md` in the same branch."*

## Task F — Counter screen privacy (Bala, 23 Nov)

1. `docs/help/help.md`: replace "The counter screen (optional)" with Claudio's paragraph; in the tour don't suggest a
   waiting-room display.
2. Opening **Counter screen** shows a one-time notice per device before the window opens: "Place this screen on the
   desk, facing the patient you're serving — not in the waiting room. It shows one patient's details."
   **[Open counter screen] [Cancel]**. Remember the acknowledgement per device (localStorage in try/catch).
3. The `/counter` idle view adds a small line under the clinic name: "For the patient at the desk".
4. security.md: the counter screen is for one patient at the desk; a waiting-room display must never show it
   (DPDP Act 2023 / medical confidentiality, not HIPAA).

## Verification

Tests, tsc, build; lint ≤ 22. Screenshots: `/help` as each role at 1280 and 375, `/tour`, the login link, two context
links landing on the right anchor. The DOM of `/help` contains no FHIR ids or patient data (assert). Clean up test
data; leave today's demo day seeded.

---

## Codio report

Branch `stage10a-help`, from `github/main` (0.13.0). Commits: `stage10a(spec)` (Task F added), `stage10a(counter-privacy)`,
`stage10a(task0)`, `stage10a(help-render)`, `stage10a(help-page)`, `stage10a(tour)`, `stage10a(help-check)`,
`stage10a(docs)` ×3. No new dependencies; no `npm`/`npx`.

**Verification:** `bun run test` 633 passed (was 615) · `tsc --noEmit` clean · `bun run build` ok · lint 22 errors
(baseline 22, measured at the start); new and changed code prettier-clean (Lovable lines in `patients.tsx` left as
they were). Headless Chromium on CT110, one browser at a time, crash reporter off, no orphans after each run.
Screenshots in `docs/specs/10a-screens/`.

### Task F — counter screen privacy (Bala, 23 Nov)

- `help.md`: Claudio's paragraph replaces "The counter screen (optional)"; the menu line says "a screen on the desk,
  facing the patient you're serving". The tour never mentioned a waiting-room display, so it is unchanged.
- First **Counter screen** on a device → the notice with **Open counter screen** / **Cancel**; the window opens only
  after acknowledging; `phoenix.counterNoticeSeen` in `localStorage` (try/catch; blocked storage → remembered for the
  page load). The idle counter says "For the patient at the desk" under the clinic name. security.md has the rule.
- Checked headless (14 checks): notice on first use, nothing opened before acknowledging, Cancel opens and stores
  nothing, Open opens `/counter` and is remembered across reloads, the narrow menu shows it, blocked storage doesn't
  break it, the counter makes 0 FHIR requests (`counter-notice-1280.png`, `counter-notice-375.png`,
  `counter-idle-1280.png`).

### Task 0 — three 9c fixes

1. **Missing MRNs — the data was fine.** All 462 clinic patients on the tenant have an `SWC-` MRN (only the 10
   Synthea patients and Claudio Maria Ponti have none). HAPI counts `_include`d resources against `_count` and drops
   what doesn't fit **without a `next` link**: the call list's search at `_count=100` returned 58 follow-ups + 42 of
   their 47 patients = 100. The 5 left out (Marie Josephine, P. Revathi, E. Lakshmi, L. Muthu, Manoj Kurian) fell back
   to the Appointment's `display`: no MRN, "?" avatar. **Fix:** `_count=500` (all 47 included; 294 ms vs 1 s) and, if
   any patient is still missing, one `GET Patient?_id=…` with the same elements. Initials fall back to `name.text`
   ("G. Senthil" → GS). **Deviation:** no seed step — there was no data to fix. Say if you still want one.
2. **One row per patient** (`groupByPatient`, `supersede`, `buildAppointmentsTransaction` in `checkout.ts`, tested):
   "2 follow-ups: Sugar review, BP review"; Book books the newest and supersedes the rest; No answer / Declined apply
   to all; several follow-ups go in one transaction (one POST), one follow-up stays a single PUT. Superseded counts as
   neither kept nor missed (dashboard test added). **Note:** "newest" = the doctor's latest request (`created`).
   Marie Josephine's newest was requested on 17 Sep (due by 3 Oct); the one due 16 Oct was requested on 14 Sep —
   so her row shows "was due by 3 Oct". If you meant "latest window", it is a one-line change.
3. The desktop list isn't faded at rest; rows had `animate-in fade-in duration-300` on mount (what the screenshot
   caught). Dropped on both layouts.
- Checked on the tenant with three `ZZTest` patients, two follow-ups each (23 checks): one follow-up search on load,
  no Patient refetch; every row has an MRN; no "?" avatars; no patient twice (by MRN — "Agnes" ×2 are two people);
  No answer → 1 POST, both noted; Declined → confirm says "All 2 follow-ups", 1 POST, both declined; Book → dialog
  says "This also closes the patient's older follow-up.", 1 POST, newest `booked`, older `cancelled`/superseded
  (`calls-one-row-per-patient.png`, `calls-book-supersedes.png`). ZZTest data deleted (0 left).

### Task A — the renderer

`src/lib/help.ts`: `parseHelp` (headings + tags, paragraphs, one-level lists, `**`/`*`/`` ` ``, comments and `---`
dropped) and `renderBlocks`/`renderInline` with `createElement` — no `dangerouslySetInnerHTML`. Links, images, HTML,
`_`, tables, quotes, code fences, nested lists, `####`, unknown tags and unclosed markers throw `HelpSyntaxError`
with the line. `help.test.tsx` (11 tests): each construct, each refusal, unique anchors, the role filter, and the real
`docs/help/help.md` parsed and rendered (every context-link anchor exists).

### Task B — `/help`

- **Help** last in the menu bar and the narrow menu, both roles (`aria-current` on `/help`).
- Desk: Help · Getting started · A patient's visit · Front desk · Privacy; doctor: the same with Doctor; never the
  tour. "Show the other role's help" adds the other section; a link into it opens it automatically.
- Sticky contents left (sections + tasks), text max 70ch; below 1024 px a collapsible "On this page"; no horizontal
  scroll at 375 (`help-desk-1280.png`, `help-desk-375.png`, `help-desk-375-contents.png`, `help-doctor-1280.png`,
  `help-doctor-375.png`).
- **? links:** Queue → `the-queue-as-lanes` (desk) / `your-queue` (doctor); Patients → `register-a-new-patient` /
  `the-patient-page`; Appointments → `follow-up-calls`; Practice → `practice`; Settings → `settings`; Finish visit →
  `finish-the-visit`; Checkout → `checkout`. The two panel links open in a new tab so typing isn't lost. Checked: the
  queue, appointments (both roles) and practice links land with the heading in view (`context-link-queue-desk.png`,
  `context-link-practice-doctor.png`).
- **Requests:** 0 FHIR requests opening `/help` from the app and 0 while on it (5 s). **Deviation:** a direct load
  of `/help` makes 1 — the shell's once-per-session clinic lookup (`PractitionerRole`) for the bar's clinic name, as
  on every page. The page itself fetches nothing.
- DOM of `/help`: asserted no FHIR ids (UUIDs) and no `Patient/`… references. The help text itself names the example
  MRN "SWC-0103" (Claudio's text).

### Task C — `/tour`

Public (`isPublicPath`, tested), `noindex`, clinic name from the public `login-info`, the tour section, big **Sign in**
→ `/login`; 0 FHIR requests; no horizontal scroll at 375. Login: "New here? Take the 10-minute tour →" under the demo
accounts box (shown only when demo accounts are). README: tour link under Live app (`tour-1280.png`, `tour-375.png`,
`login-tour-link.png`).

### Task D — every word against the app

Walked headless as each role on a fresh demo day; every screen, menu and dialog the help names was opened and its
text, `aria-label`s, titles and options compared with each **bold** term. Help changed (was → now):

| Where | Was | Now |
|---|---|---|
| Signing in | type your **username** and **password**, then **Sign in** | type your **Username** and **Password**, then press **Sign in** |
| The menu | (no Help item) | **Help** — this page; the **?** next to a page's title |
| Register | **possible existing patients** | **Possible existing patients** |
| Record vitals | pulse … oxygen, weight, height | heart rate … oxygen (SpO₂), height and weight (the dialog's names) |
| Queue as lanes | ⋯ menu has **No-show**, **Cancel**, **Send without vitals**, **Edit vitals** | per stage: **Send without vitals** (waiting), **Edit vitals** (ready), **Mark no-show** / **Cancel appointment** (booked) |
| Checkout 2 | **Print** the prescription slip | **Print prescription** opens the slip to print |
| Checkout 4 | just **paid** | just **Paid** |
| Counter screen | **Show to patient** then shows … at checkout | **Show to patient** (at checkout, **Show medicines** and **Show payment to patient**) then shows … |
| Patient page | **today's vitals against the last visit** | **Today's vitals against the last visit** |
| Finish visit 3 | pattern (**1-0-1**, every 6 hours, when needed, at bedtime), before or after food | **How often**: **Pattern** (e.g. 1-0-1), **Every N hours**, **SOS**, **Bedtime**, **Once a week**, **Once**; **Before food** / **After food** / **Empty stomach** |
| Finish visit 5 | **Reminders** from the patient page appear here | **From this visit's reminders** shows the patient page's reminders |
| Settings | **Clinic:** | **Letterhead:** |
| Settings | **Payment recording:** **Off**, **Paid only**, **Amounts** | **Payments:** **Off**, **Mark as paid only**, **Record amounts** |
| Tour 5 | **Checkout**, then **Print** | **Checkout**, then **Print prescription** |

Found exactly as written: the stages, Check in, Walk-in now, Book & check in, 14 · FB-style tokens, Record vitals,
Save and send to doctor, Edit vitals (ready card), Lanes · List, New patient, Initial(s), Exact date, Age only, Add
photo, Show to patient, Create patient, Follow-up calls with Book · No answer · Declined, Call next, Call in, Check
during this visit, Finish visit, Notes, Dictate (medicines), **Dictated — check** with Confirm (speech stubbed),
Investigations, Follow-up, Send out (For / Recall in), Show as table, Doctor, Opening hours, Payment QR, Letterhead
banner, Signature, Complete checkout, Done, Copy · reprinted (second opening of the slip), /verify.

**Can't be done as described (help unchanged — your call):**
- **Reprints:** "open the patient, then the visit, then **Print**". The front desk's patient page has no visit list
  and no print control (checked on Fathima Beevi after checkout: none). The desk can reopen the slip only from the
  Checkout panel's **Print prescription**, i.e. before **Complete checkout**; the doctor's **Prescription** button is
  in Today's note, today only. Either the help says so, or the desk needs a way to the latest slip.
- Not reachable in a headless run, checked in the code and existing tests instead: **Recall now** (needs the recall
  time to pass), **Changed after signing — re-sign required** / **Sign prescription** (needs a change after signing),
  **Visit record missing** / **Check in again** (needs a failed check-in), **Mark no-show** (only once the booked time
  has passed — the walk saw **Cancel appointment** on a later booking).

**The tour, end to end** (D4). At 23:14 IST a run on "today" would have crossed midnight, so it ran on a fresh
**24 Nov** demo day with the browser clock at 11:35 (scar-tissue 2026-11-20). One dry run (three passes while fixing
the script, the day reset between them), then the recorded run, 16/16 checks: login shows `sheikh`'s password; lanes;
M. Maragatham checked in, vitals saved, card moved to Ready for doctor; Follow-up calls; as `anu`, Fathima Beevi with
today's vs last visit, "HbA1c rising" and the reminders; Finish visit with Metformin 500 mg (typed "metf") 1-0-1
after food 30 days, the reminder's HbA1c, follow-up 2 weeks; desk Checkout with the follow-up booked (Mon 7 Dec) and
**Print prescription** → letterhead, "Metformin 500 mg tablet — 1 tablet · 1-0-1 · after food · 30 days", the
signature and RX code; `/verify` says valid; second opening → "Copy · reprinted"; Practice charts; the queue's whole
day in one `Appointment` request (screens `tour-01-login.png` … `tour-13-practice.png`). Notes: the signature line
shows the server's real time (23 Nov) — an artefact of shifting only the browser clock; **compression can't be seen
on the dev server** (Vite doesn't gzip: 110 KB transferred = decoded), production does (D-038).

**Clean-up:** the tour's Provenance and two AuditEvents deleted by id (`seed-demo-day --clear` doesn't remove them —
now in operations.md), then 24 Nov cleared (0 appointments), so your morning seed for 24 Nov works. **23 Nov's demo day
is untouched (13 appointments).** No ZZTest patients left.

### Task E — docs

CHANGELOG (Unreleased: Added / Fixed / Changed), requirements (CL-42, CL-44, new CL-45 help, CL-46 tour, NF-1),
architecture (routes, `help.ts`), fhir-api (follow-up search, `_id` fallback, transactions, supersede, `_count`
counts includes), decisions D-042 (one call per patient, superseded) and D-043 (help source and parser), security
(help/tour carry no data; counter placement), operations (signature clean-up), docs/README (help), README (tour
link), AGENTS.md (update the help when a button or flow changes).

### Seen, not changed (pre-existing)

- React "Hydration failed" errors in the dev console on the front desk's Queue and Appointments, the same count on
  `main` without this branch. Worth a look: the client re-renders the tree.
- **The queue's day search has the same `_count` trap.** `_count=200` counts the included Patients, Encounters and
  Observations: today's demo day is 92 entries, but a real day of ~20 visits with full vitals (≈ 11 entries each)
  would silently lose includes. Not touched — your call whether it gets a spec.

### Proposed scar-tissue entry

```
## 2026-11-23 [phoenix] HAPI counts `_include`d resources against `_count` — and drops the rest silently
**Context**: The follow-up call list (`Appointment?…&_include=Appointment:patient&_count=100`) showed some patients
with no MRN and a "?" avatar; the spec suspected missing MRNs in the data.
**Pain**: Every patient had an MRN. HAPI returned 58 Appointments + 42 of 47 Patients = exactly 100 entries, no `next`
link, no error: the 5 left out fell back to the reference's `display`. It looks like a data problem.
**Resolution**: Size `_count` for matches + includes (and check: entries == `_count` with includes missing is the
tell), then fetch any referenced resource still missing by `_id`. Applies to every search that relies on includes.
**Applies to**: phoenix
```

