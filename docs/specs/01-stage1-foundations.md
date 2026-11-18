# Spec 01 — Stage 1: brief compliance + snappiness

| | |
|---|---|
| Author | Claudio |
| Implementer | Codio (CT110) |
| Branch | `stage1-foundations` (create from `github/main`) |
| Judging criteria served | 1 Basic requirements · 2 Performant FHIR · 4 UX |
| New dependencies | **None allowed** |
| Status | Ready for implementation |

## Why

The Week 2 brief says *active* conditions and *active* medications. Today the details page shows
everything: Eliseo Nader shows 27 conditions (12 active) and 7 medication requests (4 active).
Judges score FHIR performance by the network tab and perceived speed, so this stage also
removes wasted requests and makes navigation feel instant.

Reference patient for checks: **Eliseo Laverne Nader** `2c167999-289d-95fa-5c27-7d8b8d35348c`.
Server-verified on 2026-11-18: 12 active conditions, 4 active medications
(metoprolol, clopidogrel, nitroglycerin spray, simvastatin), 0 temperature and 0 SpO₂ readings.

Tasks are in dependency order. One commit per task.

---

## Task A — Active conditions and medications, filtered on the server

1. `buildConditionsUrl` adds `clinical-status=active`.
2. `buildMedicationsUrl` adds `status=active` (keep `_include=MedicationRequest:medication`).
3. Each section header count shows the active count ("12 active").
4. Each section gets a small **"Show history"** toggle. Only when toggled on does it fire a second
   query for the unfiltered list (its own query key, e.g. `[..., "conditions", "all"]`). History rows
   are visually secondary (muted text, status shown). Toggled off by default; not persisted.
5. Within active conditions, split rows into two groups using the SNOMED semantic tag at the end of
   the display text:
   - **Diagnoses**: everything except the groups below (e.g. `(disorder)`).
   - **Social & other findings**: `(finding)` and `(situation)`. Collapsed by default with a count,
     e.g. "Social & other findings (4)".
   The grouping logic lives in `src/lib/clinical.ts` with unit tests (include a display text with no
   tag → Diagnoses).

**Accept when**
- Eliseo: Conditions header says 12 active; Medications header says 4 active; no `Completed` rows
  visible until "Show history" is on.
- With history off, the details page makes **no** unfiltered Condition/MedicationRequest request.
- `Claudio Maria Ponti` still shows clean empty states.

## Task B — Edit loads a fresh patient and saves with a version check

Today the edit dialog edits the copy from the list. That silently overwrites newer changes, and it
blocks Task C.

1. Opening **Edit** fetches `GET /Patient/{id}` (reuse `getPatient`, query key
   `["patients", "detail", id]` so a cached copy is used if fresh). The form shows a skeleton
   until it arrives.
2. Save sends `PUT /Patient/{id}` with header `If-Match: W/"<meta.versionId>"` of the fetched copy.
   The proxy already forwards `if-match` and returns `etag`.
3. On **412 Precondition Failed**: keep the dialog open, show "This patient was changed elsewhere.
   Reload to see the latest version." with a Reload button that refetches and resets the form.
4. Keep the existing merge behaviour (unshown fields like `telecom`, extra `name` entries survive).

**Accept when**
- Create a `ZZTest-Edit` patient. Add a `telecom` entry directly with curl/PUT outside the app.
  Edit the name in the app: the save succeeds and `telecom` is still there (versionId increments).
- Open Edit, then bump the version outside the app, then Save: the 412 message appears and
  nothing is overwritten.
- Delete `ZZTest-Edit` afterwards.

## Task C — Trim the list payload (only after B is merged into the branch)

1. Patient search adds `_elements=name,gender,birthDate` (id and meta come back regardless).
2. Nothing that saves a patient may use a list (subsetted) resource. Task B guarantees this; add a
   guard in `updatePatient` that throws if the resource carries the `SUBSETTED` meta tag.

**Accept when**
- The list renders identically.
- Repeat Task B's telecom check: telecom survives.

## Task D — Caching defaults and duplicate requests

1. In `src/router.tsx`, give the per-request `QueryClient` defaults:
   `staleTime: 60_000`, `refetchOnWindowFocus: false`, `retry: false`. Keep it per-request (do not
   make it module-level; the comment there explains why). Remove now-redundant per-query options.
2. On 2026-11-18 Claudio saw 5 identical `GET /api/fhir/Patient?_count=50` requests in one browser
   session. That observation may include his own navigations, so **reproduce first**. If you find a
   cause (re-mounts, key churn from the debounced term, invalidation), fix it and say what it was.
   If you cannot reproduce it, say so in the report.

**Accept when** (cold browser, network tab):
- Load `/` → exactly **1** Patient search request.
- `/` → click Eliseo → back to `/` within 60 s → **0** new Patient search requests.
- Details page → **4** FHIR requests (Patient, Observation, Condition, MedicationRequest), all
  started together (no waterfall: none waits for another to finish).

## Task E — Prefetch details on intent

1. In the patient table, on row **pointer enter (after ~150 ms dwell)** or **keyboard focus**, prefetch
   the four details queries with exactly the same keys and query functions the details page uses
   (extract them into shared query-option factories so they can't drift).
2. Cancel the timer on pointer leave. Never prefetch more than one row at a time.

**Accept when**
- Hover Eliseo for ~½ s, then click: the details page renders vitals, conditions and medications
  with no skeleton flash.
- Moving the mouse quickly down the whole list does not fire requests for every row.

## Not a bug — no change

Claudio's earlier review reported the age running into the date ("2 Aug 197353y"). That was a
text-extraction artifact; the markup has `ml-2` and renders correctly. Leave it.

## Out of scope

Appointments, queue, vitals entry, roles, MedGemma, visual redesign, renaming the app.

---

## Codio report

_To be filled in by Codio: per task — what changed (files), how each acceptance criterion was
verified, deviations, open questions, proposed scar-tissue entries._
