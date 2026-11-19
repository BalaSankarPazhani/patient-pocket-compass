# Spec 03 — Stage 3: vitals at the front desk, honest charts, clinic clock

| | |
|---|---|
| Author | Claudio (with Bala's clock decision) |
| Implementer | Codio (CT110) |
| Branch | `stage3-vitals` (from `github/main` at `bcacc87` / v0.5.0 or later) |
| Judging criteria served | 5 Business use case · 4 UX · 2 Performant FHIR (one transaction per save) · 1 |
| New dependencies | None |
| Status | Ready for implementation |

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

_To be filled in by Codio._
