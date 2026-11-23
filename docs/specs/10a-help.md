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

_To be filled in by Codio._
