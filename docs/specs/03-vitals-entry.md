# Spec 03 — Stage 3: vitals at the front desk, honest charts, clinic clock

| | |
|---|---|
| Author | Claudio (with Bala's clock decision) |
| Implementer | Codio (CT110) |
| Branch | `stage3-vitals` (from `github/main` at `bcacc87` / v0.5.0 or later) |
| Judging criteria served | 5 Business use case · 4 UX · 2 Performant FHIR (one transaction per save) · 1 |
| New dependencies | None |
| Status | Implemented — awaiting review |

## Why

Today "Send to doctor" moves a patient on with no vitals: the front desk's real job is missing. This stage lets
Mr. Sheikh Rahman record vitals in one quick form, saved as proper FHIR Observations on the visit in **one atomic
request**. It also fixes three things the demo cast exposed: vitals charts drawn at half width, y-axes that make a
0.1 °C change look like a crisis, and monospace numbers. And it adds a clinic clock, because the judges watch from
another time zone.

Tasks A–D are quick fixes; Task E is the stage.

---

## Task A — Honest vital-sign charts

1. **Full width.** Charts sometimes render at about half the card width (seen on Fathima's page on every headless
   capture, Meenakshi's sometimes). Find the cause (likely the chart measuring its container during the row
   fade-in or before layout settles; a grid/flex child without `min-width: 0`). Fix the cause, not with a timeout.
   Verify at 1280 and 375 px, cold load and after client-side navigation.
2. **Clinical y-axis ranges.** Replace `domain={["auto","auto"]}` with a fixed domain per vital, widened only if a
   reading falls outside it:

   | Vital | Axis | Normal band (shaded) |
   |---|---|---|
   | Blood pressure | 40–200 mmHg | systolic 90–129, diastolic 60–79 (two light bands, or reference lines at 130 / 80) |
   | Heart rate | 40–160 /min | 60–100 |
   | Temperature | 34–41 °C | 36.1–37.5 |
   | Respiratory rate | 6–40 /min | 12–20 |
   | SpO₂ | 80–100 % | 95–100 |
   | BMI | 12–40 kg/m² | **18.5–22.9** (Asian cut-offs: ≥ 23 overweight, ≥ 25 obese — note it in a tooltip/legend) |
   | Weight | last value ± 10 kg (min span 20 kg) | none |
   | Height | last value ± 10 cm | none |

   Band: `fill` = `--secondary` at low opacity, behind the line. Ranges and bands live in `src/lib/clinical.ts`
   (`VITAL_RANGES`) with tests. Adult ranges; a note in code that paediatric ranges are out of scope.
3. **Flags on the card.** The "latest" value shows ▲/▼ and maroon text when outside the normal band, and
   "Today" instead of a date when the reading is from today's Encounter.

## Task B — Numbers off monospace

Vital values, counters, ages and tile numbers use the display font (large numbers) or Mukta Malar (everything
else), with tabular numerals. **Monospace only for FHIR ids and LOINC/SNOMED codes.**

## Task C — Patients sorted by name

The Patients list is sorted by display name (case-insensitive, initials ignored for sorting — "M. Maragatham"
sorts under M for Maragatham). Sort client-side across loaded pages; note in the report that this is per loaded
pages, and how many patients fit in one page (50).

## Task D — Clinic clock

On the Queue and Appointments headers, beside the date: **`Thursday, 19 November · 6:08 pm IST`** — real clinic
time (Asia/Kolkata), Mukta Malar, muted, updated on the existing 30-second tick. Render it only after mount (no
SSR/hydration mismatch); until then show the date alone. Never a fake or frozen demo time.

**Accept when** the clock matches IST on a browser set to US Eastern, with no hydration warning.

## Task E — Vitals entry (the stage)

### E1. Where
- Front desk role, Queue row in **With front desk** (`arrived`): primary action **Record vitals** (replaces Send to
  doctor). A secondary, quieter **Send without vitals** remains (urgent cases), asking for confirmation.
- Opens a dialog (sheet at phone width) headed with the patient photo, name, token and reason for visit.

### E2. The form
| Field | Unit | Hard limits (reject) | Notes |
|---|---|---|---|
| BP systolic / diastolic | mmHg | 50–260 / 30–160, systolic > diastolic | Two inputs side by side, "/" between |
| Heart rate | /min | 25–250 | |
| Temperature | **°F or °C toggle** (default **°F** — common in Indian clinics) | 90–110 °F / 32–43.5 °C | Always **stored in °C** (`Cel`), 1 decimal; remember the toggle per device |
| Respiratory rate | /min | 4–70 | |
| SpO₂ | % | 50–100 | |
| Height | cm | 40–230 | **Prefilled** from the latest height; editable |
| Weight | kg | 2–300 | 1 decimal |
| BMI | kg/m² | — | **Calculated live**, read-only, shown with its Asian category |

- `inputmode="decimal"`/`numeric`, big inputs (≥ 44 px), Enter moves to the next field, the dialog opens with
  focus on systolic. Every field is optional, but **at least one** is required.
- Out of the **normal band** (Task A table) → amber hint under the field ("High — above 100 /min"). Never blocks
  saving; hard limits do.
- Validation rules and unit conversion in `src/lib/vitals-entry.ts` with tests (°F→°C, BMI, limits, partial
  entry, BP pairing — one of sys/dia without the other is an error).

### E3. What is saved — one FHIR transaction
`POST /api/fhir` (FHIR server base) with a `Bundle` of `type: transaction` containing:
- one `Observation` per entered vital, exactly the shape the details page already reads: `status: final`,
  `category` vital-signs, LOINC code (BP as **85354-9 panel with components 8480-6 / 8462-4**; 8867-4; 8310-5;
  9279-1; **59408-5** SpO₂; 8302-2; 29463-7; 39156-5 BMI with `derivedFrom` → the height and weight entries in the
  same bundle via `fullUrl` `urn:uuid:`), `subject`, **`encounter` → today's Encounter**, `effectiveDateTime` = now,
  **`performer` → Mr. Sheikh Rahman** (Practitioner), UCUM `valueQuantity`, `interpretation` H/L from the normal
  band;
- the Encounter update **arrived → triaged** with the usual `statusHistory` append, as a `PUT` entry with
  `request.ifMatch` = its version.

All or nothing: if the transaction fails (e.g. 409 on the Encounter version), nothing is saved; the dialog stays
open with the values and the conflict message. Check the proxy forwards `POST` to the server base (`/api/fhir`
with an empty path); if it does not, fix the route — stop and ask if that needs anything beyond the route file.

### E4. After saving
- The row moves to **Ready for doctor** (optimistic), and shows a compact vitals line with flags, e.g.
  `BP 148/92 ▲ · HR 72 · 98.6 °F · SpO₂ 96 %`.
- The doctor's patient page shows today's values as "Today" (Task A3) with the trend; no extra request beyond the
  existing vitals query (invalidate it).
- Correcting vitals after saving is **out of scope** (note for Stage 4).

**Accept when** (network log) one save = **1** FHIR request (the transaction) + the queue refetch; a demo-cast
patient recorded through the UI shows today's values on their details page with flags; a forced version conflict
saves nothing.

## Task F — Docs and changelog

Per CLAUDE.md §7.5: CHANGELOG (Unreleased), `fhir-api.md` (transaction write, performer, units), `requirements.md`
(CL-9 done; CL-10 partly), `decisions.md` (°F entry stored in °C; Asian BMI bands; clinical axis ranges),
`architecture.md` if the proxy route changes.

## Out of scope

Editing saved vitals, paediatric ranges, pain score, blood glucose at the desk (good idea for later), the doctor
board (Stage 4), MedGemma.

## Verification

Tests, tsc, build; lint ≤ baseline. Headless: screenshots of the vitals dialog (1280 and 375, °F and °C), a
patient page before/after a recorded visit, Fathima's and Joseph's charts (full width, bands visible, Joseph's
SpO₂ flagged). CDP: book walk-in for a `ZZTest` patient → record vitals → assert one transaction request and the
row's status → clean up. Leave the tenant as found (cast intact, no `ZZTest`, no test day).

---

## Codio report

Branch `stage3-vitals`, from `github/stage3-vitals` (spec commit on top of v0.5.0). Commits: `stage3(A)` charts,
`stage3(B)` monospace, `stage3(C)` sorted list, `stage3(D)` clock, `stage3(E)` vitals entry, `stage3(docs)`, this
report. No new dependencies; nothing installed.

**Checks:** `bun run test` 126 passed (89 before: +9 ranges/ticks, +4 name sort, +22 vitals entry, +2 record-vitals
hook). `tsc --noEmit` clean. `bun run build` OK. **Lint 40 errors / 6 warnings, baseline 44 / 6**: every line I
added or changed is prettier-clean (formatter applied only to my hunks, no Lovable file reformatted); four
baseline errors went away with lines Task B replaced.

**How it was verified:** headless Debian Chromium driven over CDP (Node built-ins only) against the dev server
on the shared tenant, network counted with CDP `Network.requestWillBeSent`, every route visited once first (Vite's
first-import reload). Test data: two `ZZTest` patients (one seeded with two earlier visits' vitals, for a trend),
walk-ins booked **through the UI**. Everything created was deleted afterwards (18 Observations, 2 Encounters,
2 Appointments, 2 Patients; final check: 0 `ZZTest` patients, 21 patients total). Screens in `03-screens/`.

### Task A — Honest vital-sign charts

- **A1, the half-width charts: not an app bug, so no app change.** I reproduced it, and only in headless
  *full-page* captures. A `ResizeObserver` wrapper showed that during `Page.captureScreenshot` with
  `captureBeyondViewport`, Chromium briefly lays the page out at **`innerWidth` = 1 px**. Cards collapse to
  min-content (231 px), Recharts redraws its SVG at 189 px, and the capture paints the restored layout with the
  stale SVG before the observer fires again. A race, hence "every capture" on some pages and "sometimes" on
  others. In live layouts charts were full width at 1280, 900 and 375, on cold load and after client-side
  navigation, and they followed resizes both ways (e.g. Fathima 375: card 343, chart 301 = card minus padding,
  cold and after navigation). The spec's suspects (fade-in, `min-width: 0`) were not involved. Verification
  screenshots now grow the emulated viewport to the page height instead of using `captureBeyondViewport`.
  **Deviation:** fixed in the method, not the code. Proposed scar-tissue entry below.
- **A2:** `VITAL_RANGES` in `clinical.ts` with the spec's axes and bands (adult; paediatric out of scope, noted in
  code). `vitalAxisDomain` keeps the fixed axis and widens to a whole step (5, or 1 for temperature) only for an
  outlying reading. Weight and height are the latest value ± 10 (span 20). `axisTicks` gives round-number ticks.
  Bands are a `ReferenceArea` in `--secondary` at 0.55 opacity behind the line (at lower opacity the cream band
  vanished on the cream card); BP has two bands. The BMI card says "Band: Asian cut-offs — 18.5–22.9 normal, ≥ 23
  overweight, ≥ 25 obese." A reading in an unexpected unit (e.g. `[degF]`) gets an auto axis and no band or flag
  rather than a wrong one.
- **A3:** the latest value shows ▲/▼ in maroon (`text-primary`), with screen-reader text "(high)"/"(low)".
  "Today" replaces the date when the reading's **clinic-local date** is today. *Small deviation:* the spec says
  "from today's Encounter"; the details page doesn't load Encounters, and today's readings come only from today's
  visit, so the date test gives the same result without another request.
- Verified: Joseph's SpO₂ 94 ▼, RR 22 ▲, systolic 134 ▲ flagged; bands visible (`fathima-charts-1280`,
  `joseph-charts-1280`, `joseph-charts-375`).

### Task B — Numbers off monospace
The vital card's latest value uses the display font; tooltip and table values and times, ages, list and queue
counters, "N active", the reason counter and the date inputs (booking date, birth date) use Mukta Malar (body
already sets tabular numerals). Monospace remains for the patient FHIR id, LOINC lines, the `eyebrow` labels
(words and FHIR API hints, no numbers) and **avatar initials** (letters, not numbers, left as designed — say if
you want them changed too).

### Task C — Patients sorted by name
`sortPatientsByName` / `patientSortKey` in `patient.ts` (tests): case-insensitive `Intl.Collator`, tokens that are
only initials (`M.`, `K.R.`) ignored, stable for equal names. **Per loaded pages:** the server returns 50 per
page, and "Load more" re-sorts everything loaded. Today all **21** patients fit in one page. Verified order: Aditya
Varma, Aishwarya Nair, … Fathima Beevi, Jody Monahan, **V. Joseph**, **R. Karthikeyan**, … **M. Maragatham**,
Meenakshi Ammal, … (`patients-sorted-1280`).

### Task D — Clinic clock
`ClinicDayLine` on Queue and Appointments: "Thursday, 19 November · 6:35 pm IST", on the existing 30 s tick,
rendered only after mount (date alone before). **Accepted:** with Chromium's time zone set to `America/New_York`
(local 8:05 AM) all three headers showed 6:35 pm IST, matching `TZ=Asia/Kolkata date`, and the console had no
hydration or other warnings. *Small addition:* on the Appointments page for another day the clock reads "Friday,
20 November · **now** 6:35 pm IST", so it isn't read as a time on that day. (The dev server renders the shell on
the client, so I could not check server HTML; the mount guard covers production SSR.)

### Task E — Vitals entry

- **E1:** front desk + "With front desk": **Record vitals** (primary) with **Send without vitals** stacked
  underneath (ghost, quieter), which asks "Send {name} without vitals?" first. Stacked, not side by side: two
  buttons widened that row's action column and threw its columns out of line with the header (each row is its
  own grid). The dialog header has photo, name, token and reason; at phone width it is a bottom sheet.
- **E2:** rules in `src/lib/vitals-entry.ts` (22 tests): hard limits in the unit typed, BP pairing and
  systolic > diastolic, whole numbers where the field has no decimals, decimal comma accepted, °F→°C to 1 decimal,
  BMI with its Asian category, amber hints from the Task A bands ("High — above 99.5 °F" in the unit typed).
  Inputs are 48 px, `inputmode` numeric/decimal, Enter goes to the next field (Save on the last), focus starts
  on systolic, the °F/°C toggle is remembered per device (`phoenix.tempUnit`, default °F). Height is prefilled
  from a lean `Observation?code=8302-2&_sort=-date&_count=1` read when the form opens, labelled "Height (last
  visit)". **Rule I had to choose:** an unchanged prefilled height alone does not count as "at least one" and
  isn't re-saved; it is saved with a new weight, because BMI's `derivedFrom` needs both in the bundle.
- **E3:** one `POST /api/fhir` transaction exactly as specified (BP 85354-9 with 8480-6/8462-4 components and
  per-component interpretation, 59408-5, `Cel`, UCUM `valueQuantity`, `encounter`, `performer`, H/L, BMI
  `derivedFrom` `urn:uuid`, Encounter `PUT` with `request.ifMatch`). The proxy already forwarded `POST` to the
  server base, so no route change. For `performer`, the session-cached clinic lookup now also returns Mr. Sheikh
  Rahman's Practitioner in its single request (OR on the two PractitionerRole identifiers).
- **E4:** the row moves to Ready for doctor optimistically and shows e.g. `BP 148/92 ▲ · HR 72 · 100.4 °F ▲ ·
  SpO₂ 93 % ▼ · BMI 26.6 ▲`: BP, HR, temperature in the device's unit and SpO₂ always; RR and BMI only when out
  of band. As you chose, the day request gained `_revinclude:iterate=Observation:encounter` (still **one**
  request, the line survives every refetch, and the doctor's queue shows it too). On success the patient's vitals
  query is invalidated, so it refetches only when the details page is shown. Correcting saved vitals is out of
  scope (Stage 4).

**Acceptance (network log, real tenant):**

| Criterion | Result |
|---|---|
| One save = 1 FHIR request + the queue refetch | ✅ After clicking Save: `POST /api/fhir` (the transaction) then `GET /api/fhir/Appointment` (the day query). Nothing else. Opening the form beforehand costs the latest-height GET, plus the clinic lookup once per session if this device hasn't checked anyone in yet; both are prefetched on open, so the save itself stays at 1 |
| Saved as specified | ✅ Server read-back: 8 Observations on the visit's Encounter, all `performer` Mr. Sheikh Rahman; `85354-9=148/92 H/H`, `8310-5=38 Cel H` (typed 100.4 °F), `59408-5=93 % L`, `39156-5=26.6 kg/m2 H` with `derivedFrom` → two `Observation/<id>`; Encounter `triaged`, history `arrived → triaged` |
| A patient recorded through the UI shows today's values with flags | ✅ on a **ZZTest** patient, not a demo-cast patient (**deviation**: your instruction to leave the cast untouched comes first). All 8 cards "Latest · Today", 148▲/92▲, 38▲ °C, 93▼, BMI 26.6▲, trend from two earlier visits (`patient-before-1280`, `patient-after-1280`). The same code path serves any patient; recording one cast member is a 30-second check for you on the dev server if you want it |
| A forced version conflict saves nothing | ✅ Form open, Encounter changed behind it (version 1 → 2), Save → `409` for the whole bundle: 0 Observations on the Encounter, status still `arrived`, the dialog stayed open with its values (88, 97) and said nothing was saved; the queue was refetched (`vitals-conflict-1280`). Before building on it I had confirmed with a throwaway ZZTest visit that HAPI rejects the entire transaction on a stale `ifMatch` |
| Screens: dialog 1280 and 375, °F and °C | ✅ `vitals-dialog-1280-F/C`, `vitals-sheet-375-F/C`; at 375 the page and sheet are exactly 375 wide |
| Console | ✅ no errors or warnings at 1280 or 375 |

**Bugs I found and fixed in my own work while verifying:** the stacked actions (column alignment, above); the
sheet overflowing at 375 (BP inputs without `min-w-0` kept the browser's default input width); and the queue's
vitals line not wrapping (the `·` separator sat inside each no-wrap item), which widened the page and made mobile
Chrome zoom out to 472 px.

**Tenant state:** as found. No `ZZTest` records, cast untouched. **One visit that isn't mine:** a walk-in for
**Aditya Varma** ("Persistent Headache", Encounter `arrived`), created 18:53 IST during my session, apparently by
someone using the app. I left it alone.

**Proposed scar-tissue entries** (not edited):

```
## 2026-11-19 [phoenix] Headless full-page screenshots draw Recharts charts too narrow — captureBeyondViewport lays out at 1 px
**Context**: Spec 03 A1: vital charts "half width on every headless capture".
**Pain**: Page.captureScreenshot with captureBeyondViewport briefly sets innerWidth to 1 px. Layout collapses to
min-content, Recharts' ResizeObserver redraws the SVG narrow, and the frame is painted with the stale SVG before
it resizes back. Measuring the DOM afterwards shows full width, and live browsers were never affected; it cost a
spec task chasing a non-bug.
**Resolution**: For full-page shots, set Emulation.setDeviceMetricsOverride height = content height, wait, then
capture without captureBeyondViewport. Before calling a layout bug from a headless screenshot, check it live
(viewport-only capture or getBoundingClientRect).
**Applies to**: phoenix, global (any ResizeObserver-driven chart)

## 2026-11-19 [phoenix] HAPI transactions are truly atomic, and _revinclude:iterate works through _revinclude
**Context**: Spec 03 vitals: Observations + Encounter update in one Bundle; queue needs each visit's vitals.
**Pain**: Unverified assumptions either way would mean orphan Observations or a second request every 15 s.
**Resolution**: Verified on the tenant: a stale request.ifMatch returns 409 and saves nothing from the bundle;
urn:uuid derivedFrom references are resolved; return=representation fills each response entry;
Appointment?…&_revinclude=Encounter:appointment&_revinclude:iterate=Observation:encounter returns the
Observations whole (with type-qualified _elements). POST to the server base goes through /api/fhir unchanged.
**Applies to**: phoenix
```
