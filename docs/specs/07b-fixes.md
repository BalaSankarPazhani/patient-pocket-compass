# 07b — Fixes after 0.10.0

Branch `stage7b-fixes` from `github/main` (0.10.0). Brief from Bala, 2026-11-20:

1. **Data-loss bug in `scripts/seed-demo-day.mjs --clear`** (most important). Clearing 2026-11-25 on 20 Nov also
   deleted six Encounters belonging to 2026-11-20 (Appointments 2026-11-20/4, 6–10 were left `arrived` with no
   Encounter; `Encounter/_history` shows them DELETEd in the same batch as the 25 Nov clean-up). Root cause
   (Claudio): `clear()` finds Encounters with `Encounter?date=ge…&date=lt…`; FHIR `date` on Encounter matches period
   overlap, and an unfinished Encounter (no `period.end`) overlaps every later day. Select the day's Encounters
   through its Appointments or by `period.start` within the day, never by the date search alone. Add `--dry-run`
   (lists what would be deleted, with each resource's date) and refuse to delete anything whose Appointment date
   differs from the target day. Test it. Then restore today's demo day and say how.
2. **Slip / counter print a medicine's duration twice** ("1-0-0 · 30 days · 30 days") when
   `dosageInstruction.text` already contains the days and `dispenseRequest.expectedSupplyDuration` is also set.
   Append the days only when the text doesn't already state a duration. Find which flow wrote Karthikeyan's
   MedicationRequests that way. Test.
3. **Lanes:** an Appointment that is `arrived` with no Encounter must not offer "Check in" in Waiting for vitals.
   Show it as needing attention ("Visit record missing — check in again"). Test.

One commit per item, CHANGELOG under Unreleased, a proposed scar-tissue entry for #1.

Decision during the work (Bala, in session): follow-ups booked by the day's visits are that day's data, so `--clear`
deletes them although they are dated later; a follow-up that has already been checked in makes the run refuse.

---

## Codio report

Commits: `stage7b(1)` c1615ef · `stage7b(2)` 8d57515 · `stage7b(3)` 8781ebe · `stage7b(docs)` 2678775 · `stage7b(3b)` (list + split label) · `stage7b(docs)` (this update).

### 1. `--clear` deleted another day's Encounters

**What changed.** The planner moved to `scripts/lib/demo-day-clear.mjs` (`planClear`, `checkDay`, `describe`); the
script only prints or deletes what it returns.

- It starts from the day's demo-tagged Appointments (`Appointment?date=…`, which is `Appointment.start`, a single
  instant; the IST date of `start` is checked again locally).
- It reaches Encounters **only** through `Encounter?appointment=`, then follow-ups through
  `Appointment?supporting-info=`, then everything written on the Encounters (Observation, DocumentReference,
  Condition, MedicationRequest, ServiceRequest, Invoice by extension). The `Encounter?date=` search is gone.
- **Guard** (`checkDay`). Before deleting anything it checks that every Appointment is dated the target day, or is
  a follow-up booked by one of that day's Encounters, and that every Encounter belongs to an Appointment dated
  that day. Otherwise it prints each offending resource and exits 1 with "refusing to clear … nothing deleted". A
  follow-up that has already been checked in (it has its own Encounter on a later day) is refused too.
- `--dry-run` (only with `--clear`) lists every resource in deletion order: `Type/id`, its date (Appointment
  start, Encounter `period.start`, Observation effective time, …), and for Appointments the token and status.
- `vitest.config.ts` now also runs `scripts/**/*.test.mjs`.

**How it was verified.**

| Check | Result |
|---|---|
| Unit tests (`demo-day-clear.test.mjs`, 12) | A fake server applies HAPI's semantics, **including Encounter `date` as period overlap**. One test first shows the trap is real (`Encounter?date` for 25 Nov returns 20 Nov's open Encounter). Then: clearing 25 Nov returns only 25 Nov's resources and never issues an `Encounter?date` search; clearing 20 Nov takes both of 20 Nov's visits and none of 25 Nov's; untagged appointments, and appointments a lenient server returns for another day, are dropped; a day's follow-up is deleted, before its Encounter; a checked-in follow-up refuses; Invoices only for the day's Encounters; BMI before the Observations it cites; `checkDay` refuses an Encounter whose Appointment is dated another day or belongs to no Appointment of the day |
| Trap reproduced on the real tenant | Seeded a throwaway demo day 2026-11-27. Raw `Encounter?date=ge 27 Nov&lt 28 Nov` returned **9 of 27 Nov + 6 of 20 Nov** (today's open visits), the same "six of another day" as the incident |
| Fixed script on the real tenant | `--clear --dry-run` for 27 Nov → 13 appointments, 9 encounters, 56 observations (78), every one dated 27 Nov. Real `--clear` → 78 deleted. 20 Nov's appointment/encounter listing was **byte-identical** before and after (13 appointments, each with its Encounter). 27 Nov dry-run afterwards: 0 |
| Damage audit | Every `arrived`/`fulfilled`/`checked-in` Appointment on the tenant (10) has an Encounter (one `Encounter?appointment=` count per Appointment) |
| App code | The app never searches Encounters by date for a day: the queue is `Appointment?date=…` + `_revinclude=Encounter:appointment`. The Encounter `date` uses in `fhir-client.ts` are `_sort=-date` per patient, which is unaffected |

**Restoring today's demo day.** It had already been restored before this session started. `Appointment/_history`
shows 13 DELETEs and then 13 POSTs at 22:59–23:00 IST on 20 Nov (`seed-demo-day.mjs --clear`, then
`seed-demo-day.mjs`). At 23:09 the day had 13 appointments, and every arrived or fulfilled one had its Encounter
(3 done, 1 with the doctor, 3 ready, 2 at the desk, 3 booked, 1 no-show). So I did not reseed. If it needs doing
again, with the fixed script:

```bash
set -a; source .env.local; set +a
node scripts/seed-demo-day.mjs 2026-11-20 --clear --dry-run   # read the list: every date must be 20 Nov
node scripts/seed-demo-day.mjs 2026-11-20 --clear
node scripts/seed-demo-day.mjs                                # today, "now" = real time
```

**Proposed scar-tissue entry** (not edited — for Bala):

```
## 2026-11-20 [phoenix] FHIR Encounter `date` is period overlap — an unfinished visit matches every later day
**Context**: `seed-demo-day.mjs --clear` found a day's Encounters with `Encounter?date=ge<day>&date=lt<next day>`.
**Pain**: On Encounter, the `date` search parameter is `Encounter.period` and matches by OVERLAP. An Encounter with no
`period.end` (arrived, triaged, in progress: every unfinished visit) is open-ended and overlaps every later day. Clearing
25 Nov therefore also deleted six of 20 Nov's live Encounters. Their Appointments stayed `arrived` with no Encounter,
and nothing errored. HAPI behaves exactly as the spec says, so this is not a server bug.
**Resolution**: Never select "a day's" Encounters with a `date` search alone. Start from the day's Appointments
(Appointment `date` = `start`, a single instant) and follow `Encounter?appointment=`, or filter on `period.start` within
the day. Before deleting in bulk, offer `--dry-run` with each resource's date, and refuse the whole run if anything
belongs to another day. Same trap with any Period-typed `date` search (EpisodeOfCare, CarePlan, Observation with
effectivePeriod).
**Applies to**: phoenix, global
```

### 2. Duration printed twice

**What changed.** `medicineLine` (`visit-record.ts`) appends the `expectedSupplyDuration` days only when
`statesDuration(text)` is false. It is true for a number followed by d / day(s) / wk(s) / week(s) / month(s), or for
"continue". The counter's prescription view used its own copy of the old line, so it now calls `medicineLine`.
The slip (`visit.$encounterId.print.tsx`) and the checkout panel already did.

**Which flow wrote Karthikeyan's records.** No app flow did. The two MedicationRequests (Amlodipine "1-0-0 · 30 days"
+ 30 d, Paracetamol "SOS · 3 days" + 3 d) were created at 20:59 IST on 20 Nov on Encounter 44e68ea4, a 25 Nov
seeded "done" visit. They carry the `demo` tag and no `requester`, and their text is not in Stage 6's
`dosageText` format. That matches the Stage 7 Part 1 report: "one given a diagnosis, two medicines and a test by a
scratch script, all demo-tagged". That was a Codio verification script, never committed, which wrote both the
days in the text and the supply duration. The app itself never writes both: Stage 4–5 (`ac9ab43`, `a537398`)
put the days only in `expectedSupplyDuration` with no days in the text, and Stage 6 (`5fa8662`) moved them into
the text and stopped writing `dispenseRequest`. Older Stage 4–5 records still on the tenant (Fathima Beevi
"1-0-1 AF" + 30 d) correctly keep showing "· 30 days" once. The two scratch records were deleted with the 25 Nov
clears.

**Verified.** `visit-record.test.ts`: both of Karthikeyan's lines print once; "1 day", "for 2 weeks", "x 5d" and
"continue" count as stated; "every 6 hours" and "after food" do not, so the days are still appended.
`counter.test.ts`: the fallback line doesn't repeat the days.

### 3. Lanes and list: arrived with no Encounter

**What changed.** `visitRecordMissing(visit)` (`visits.ts`) is true for an Appointment that is `arrived` or
`checked-in` with no Encounter. Such a visit never gets the ordinary Check in. `MissingRecordAction`
(`visit-actions.tsx`) shows a small red "⚠ Visit record missing" line above a normal **Check in again** button, in
both places:

- **Lanes:** the visit stays in Waiting for vitals, and its card has a red border.
- **List:** the row has a light destructive tint.

The button's aria-label is "Check in <name> again", and `aria-describedby` points at the red line. It runs the same
re-check-in as before, which creates just the Encounter.

Round 2 (Bala, 20 Nov): first version was one outlined button "Visit record missing — check in again", which
wrapped to 4 lines in a 165 px lane; split into line + button, and applied to the list.

**Verified.**
- `visits.test.ts`: only arrived or checked-in visits without an Encounter are flagged, and they stay in the
  front-desk lane.
- `visit-actions.test.tsx`, run for both the card and the row layout: there is no "Check in <name>" button, the red
  line is present, "Check in <name> again" is described by that line and runs `check-in`, and a booked visit still
  gets the ordinary Check in.
- Headless Chromium against the dev server and the real 20 Nov day (browser clock shifted to 23:30 IST because the
  check ran after midnight), 1280 px, front desk. Token 7's Encounter and vitals were removed **in the browser**
  with CDP `Fetch` interception; the tenant was not touched.
  - Lanes: the red line takes 1 line, and the button is 40 px tall on a single line. The card has the red border
    and no plain Check in.
  - List: the button is 44 px tall, and the row is tinted with no plain Check in.
  - Page width is 1265 in both views, so there is no horizontal scroll.
  - Screenshots: `07b-screens/lanes-visit-record-missing-1280.png` and `07b-screens/list-visit-record-missing-1280.png`.

### Checks

- `bun run test`: 390 passed (was 371 on 0.10.0).
- `tsc --noEmit`: clean.
- `bun run build`: OK.
- Lint: 32 errors / 6 warnings, the same as the baseline measured at the start. Every file I added or changed is
  prettier-clean.
- Dev server and Chromium were stopped by PID; no orphaned Chromium processes are left.

**Tenant at the end.** 20 Nov is as it was at session start (13 appointments); 25 Nov and 27 Nov have 0. No ZZTest
records were created.

### Docs updated

- **Docs.** `docs/operations.md` (script table and demo-day runbook: dry-run first), `README.md` (operator
  scripts) and `docs/requirements.md` (CL-27) were updated. `fhir-api.md` lists no script queries, so it is
  unchanged.
