# Spec 06 — Prescribing and the clinical flow

| | |
|---|---|
| Author | Claudio (from Bala's hands-on review, 20 Nov) |
| Implementer | Codio (CT110) |
| Branch | `stage6-prescribing` (from `github/main` at `9ab2b52` / v0.8.0 or later) |
| Judging criteria served | 5 Business use case · 4 UX · 1 · 2 (still one transaction per finish) |
| New dependencies | None |
| Status | Ready for implementation |

## Why

Bala clicked through v0.8.0 as both roles. The finish-visit panel is where a doctor's three minutes are won or
lost, and it has four problems: grey example values in empty medicine fields look like a real prescription (a
missed-medication risk); dosage is one free-text box that cannot say "before food", "every 6 hours", "SOS" or
"1 drop, left eye"; there is no medicine list to pick from; and the reminders panel — the part that knows an
HbA1c is due — is hidden behind the panel and cannot add anything to the plan. This stage fixes all four, adds the
GP version of an ophthalmologist's dilation wait ("send out and recall"), and two small items.

**Design rule from now on (Bala):** extra hardware (second monitor, webcam, printer) only ever *adds* usability.
Every feature works on a single screen with no peripherals.

---

## Task A — Medicine catalogue and search

`src/data/medicines.json` (written by Claudio; **do not edit the clinical content** — ask if something looks wrong):
110 common Indian OPD medicines by **generic name** with form, route, category and a typical **adult** default
dose. Fields are explained in its `_fields` block.

1. In Finish visit, the Medicine input becomes a **search-as-you-type combobox** (ARIA combobox pattern, full
   keyboard support): ≥ 2 characters, matches any word prefix in the name (case-insensitive; "amlo" → Amlodipine,
   "650" → Paracetamol 650 mg), up to 8 results showing name + category, ordered by prefix-of-first-word first.
2. Picking an item fills the dosage row with its `default` (Task B). The doctor can change anything.
3. **Free text always works**: typing a name not in the list and moving on keeps it as typed, with a generic dosage
   row (amount + "dose").
4. Search logic in `src/lib/medicines.ts` with tests.

## Task B — Structured dosage

Replace the single Dosage box with one compact row per medicine that adapts to the form:

| Part | Control | Notes |
|---|---|---|
| Amount | number (½ steps) + **unit** that follows the form: tablet, capsule, mL, drop, puff, spray, unit, application, sachet, respule | |
| How often | segmented: **Pattern** (morning–afternoon–night, three small inputs, ½ allowed, e.g. 1-0-1) · **Every N hours** (4/6/8/12) · **SOS** (as needed) · **Bedtime** · **Once a week** · **Once** | Pattern is the default |
| Food | chips: Before food · After food · Empty stomach · — | Hidden for non-oral routes |
| Site | Left eye · Right eye · Both eyes / Left ear · Right ear · Both ears / Nose | Only for eye/ear/nasal forms; **required** there |
| Duration | days, or **Continue** (long-term) | |

Saved as FHIR `MedicationRequest.dosageInstruction[0]`:
- `text` — the human sentence used everywhere (slip, patient page, counter later): e.g. "1 tablet · 1-0-1 · after food ·
  5 days", "1 drop · left eye · every 6 hours · 5 days", "2 puffs · when needed (SOS)".
- `patientInstruction` — the same in plainest words ("Take 1 tablet in the morning and 1 at night, after food, for 5 days").
- `timing.repeat`: Pattern → `when` with FHIR event-timing codes (after food: `PCM`/`PCD`/`PCV`; before food:
  `ACM`/`ACD`/`ACV`; empty stomach: `ACM` + additionalInstruction text; no food instruction: `MORN`/`AFT`/`EVE`;
  bedtime: `HS`), `frequency` = number of non-zero slots, `period` 1 `d`. Every N hours → `frequency 1, period N,
  periodUnit h`. Weekly → `frequency 1, period 1, periodUnit wk`. Once → `count 1`.
  Duration → `boundsDuration {value: days, unit: "d"}`; Continue → none.
- `asNeededBoolean: true` for SOS.
- `doseAndRate[0].doseQuantity {value, unit}` (UCUM `code` where it exists: `mL`, `[drp]`, `[iU]`/`U`; otherwise unit
  text only).
- `route` and `site`: SNOMED CT codes. Look the codes up on `https://tx.fhir.org/r4` (`CodeSystem/$lookup`, codes only —
  approved) before using them; if unsure, text only.
- Pure builders/formatters in `src/lib/dosage.ts` with tests (each "how often" type, ½ doses, site, continue, the text
  and patientInstruction strings).

Existing MedicationRequests (seeded ones with `dosageInstruction[0].text` only) keep displaying as now.

## Task C — The medicine row's example text

Remove grey example values from inputs entirely. One quiet helper line above the first medicine row:
*"e.g. Amlodipine 5 mg tablet · 1-0-0 · after food · 30 days"*. Inputs start **empty**.

## Task D — Reminders inside Finish visit, with actions

1. At the top of the Finish visit panel: **"From this visit's reminders"** — the same reminders as the panel on the
   page (titles + why line), each with its action buttons. Collapsible; open by default when there are any.
2. Actions (rules R1–R9 from Spec 04):

   | Reminder | Buttons |
   |---|---|
   | R1 HbA1c due · R2 HbA1c rising | **+ Investigation: HbA1c** |
   | R3 Kidney function due | **+ Investigation: Creatinine · + Investigation: eGFR** (or one "Renal function test") |
   | R4 BP above target | **+ Note to plan** |
   | R5 Low oxygen saturation | **+ Note to plan** |
   | R6 Fever on an NSAID | **+ Investigation: Dengue NS1 antigen · + Investigation: CBC with platelets · + Advice: avoid NSAIDs, paracetamol only** |
   | R7 Hypoglycaemia risk | **+ Investigation: Fasting blood glucose · + Note to plan** |
   | R8 Smoker | **+ Advice: smoking cessation** |
   | R9 Foot and eye check | **+ Investigation: Diabetic foot examination · + Investigation: Fundus examination** |

   *Note to plan* appends the reminder's title and why line to Plan / advice. *Advice* appends a plain sentence to Plan.
   Buttons turn into "Added ✓" (undo by removing the item). **No button ever adds a diagnosis or a medicine** — the rules
   suggest what to check; the doctor decides what it means and what to give.
3. **Investigations** also get their own section in the panel (below Diagnosis): a small searchable list of common OPD
   tests — CBC, platelet count, RBS, FBS, PPBS, HbA1c, lipid profile, creatinine, eGFR, urea, LFT, TSH, urine routine,
   dengue NS1 antigen, dengue IgM, malaria antigen/smear, ECG, chest X-ray, diabetic foot examination, fundus
   examination — plus free text.
4. Saved in the **same finish transaction** as `ServiceRequest`s: `status: active`, `intent: order`, `category` laboratory
   / imaging / procedure, `code` with LOINC (labs) or SNOMED (procedures, imaging) where confirmed on tx.fhir.org, else
   text only; `subject`, `encounter`, `requester` Dr. Anu, `authoredOn` now, `reasonReference` → the condition/observation
   that triggered the reminder when added from one.
5. The **prescription slip** (and "Today's note") gets an **Investigations** section between Diagnosis and ℞.
6. Rules → actions mapping in `src/lib/reminders.ts` (extend) with tests.

## Task E — Send out and recall (timed waits)

In a GP OPD a patient is often sent out and called back: nebulisation then reassess, watching 15–30 min after an
injection, a rapid test (NS1, urine dipstick, glucose, ECG), or dilation drops in an eye clinic.

1. Doctor, patient **With doctor**: **Send out** (in the sticky bar) → reason chips *Nebulisation · Observation after
   injection · Test · Dilation drops · Other* (+ optional text) and **recall in** *10 · 15 · 20 · 30 · 45 · 60 min*.
2. Saved as `PUT Encounter`: `status: onleave` (FHIR R4: "patient temporarily absent"), statusHistory appended, and
   one complex extension `https://phoenix-clinic.lovable.app/StructureDefinition/recall` with sub-extensions
   `recall-at` (`valueDateTime`) and `recall-reason` (`valueString`). Removed on Call in. `If-Match` as always.
3. Queue: new state **Sent out** (chip: dashed maroon outline) showing the reason and a **countdown** ("recall in 12 min").
   At zero it becomes **"Recall now"** (turmeric, bold) and sorts to the **top of Ready for doctor**. Doctor's
   **Call next** prefers due recalls. **Call in** moves it back to `in-progress` (history appended).
4. Tiles: **Total waiting** includes sent-out patients, with a small "N sent out" line. Average wait stays arrival →
   *first* in-progress.
5. Patient page header shows "Sent out for nebulisation · recall 3:40 pm".
6. Transitions + tests in `visits.ts`; state table and diagram in `fhir-api.md`.

## Task F — Token + initials on staff screens

Staff screens show the token as **"14 · FB"** (initials from the display name: first letters of up to three words,
counting single-letter initials, e.g. "M. Maragatham" → MM, "G. Subramania Iyer" → GSI). The prescription slip keeps
token number + full name. (The waiting-room TV, later, will show **numbers only** — privacy.)

## Task G — Small items

1. **ABHA, honestly:** under *Recent visits*, one muted line: *"Records from other facilities would arrive through
   ABHA consent (ABDM). Not connected in this demo."* Docs: an **Interoperability and consent** section in
   `architecture.md` (Phoenix as future ABDM **HIP** and **HIU**, ABHA linking at registration, consent manager, NRCeS
   FHIR R4 profiles; references to the NRCeS IG and ABDM HIE-CM / HIP-HIU guidelines), out of scope in
   `requirements.md`, and a consent paragraph in `security.md`.
2. **Midnight-flaky tests:** the Stage 3 tests that create a visit "10 minutes ago" under today's date fail between 00:00
   and 00:10 IST. Make them use a fixed clock (`vi.useFakeTimers` / `vi.setSystemTime`) like the rest of the suite.
3. **Scar-tissue proposals** from your Stage 5 report: list them again in this report so Claudio can file them.

## Task H — Docs and changelog

CHANGELOG; `fhir-api.md` (dosage mapping, ServiceRequest, onleave + recall extension, investigations on the slip);
`requirements.md` (new CL items: catalogue, structured dosage, reminder actions, investigations, send-out/recall,
token initials; ABHA out of scope); `decisions.md` (generic-name catalogue; rules add checks and advice, never
diagnoses or drugs; onleave for recall); `architecture.md` (interoperability and consent).

## Out of scope

Medicine stock/inventory, brand names, drug interaction checks, dose checks by weight/age, paediatric dosing, the
counter display and swimlanes (Spec 07), login (Spec 08).

## Verification

Tests, tsc, build; lint ≤ baseline. Headless at 1280 and 375 (Stage 3 screenshot method): Finish visit for **Shruthi**
(R6 → NS1 + CBC + advice added) and **Fathima** (R2/R9 investigations), the medicine combobox ("amlo", "650", "moxi" →
eye drops with site), the structured row for an eye drop and an SOS inhaler, the slip with Investigations, the queue
with a **Sent out** countdown and a due recall at the top. CDP on a `ZZTest` patient: walk-in → vitals → call in →
send out (10 min, fake clock) → recall → finish with two medicines (one catalogue, one free text), one investigation
from a reminder and one typed → assert **one** finish transaction and the stored Dosage/ServiceRequest shapes → clean
up. Demo day for checks: **2026-11-24** (seed and `--clear`). Leave the tenant clean.

---

## Codio report

_To be filled in by Codio._
