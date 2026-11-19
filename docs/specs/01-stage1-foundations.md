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

Codio, CT110, 2026-11-19. Branch `stage1-foundations`, one commit per task (`stage1(A)`…`stage1(E)`).

### How things were verified

- **Checks** on the final tree: `bun run test` 36/36 passed (was 19), `tsc --noEmit` clean, `bun run build`
  OK. `bun run lint` was already failing on `github/main` (73 prettier errors and 6 warnings in 21 files).
  Bala said to leave that baseline alone. Lint is now 60 errors and 6 warnings, with **0 problems on any
  line this branch adds** (checked by matching ESLint output to `git diff -U0` line ranges).
- **Network**: there is no browser on CT110 (and none may be installed), and the Chrome extension was not
  connected. So I added a temporary log to the `/api/fhir/$` route (start/end ms, status, method, relative
  path; no tenant, no token). It was never committed and has been reverted. Bala ran the browser steps on
  the dev server (`:8080`). For the D.2 reproduction, unmodified `github/main` ran beside it on `:8081`
  from a temporary worktree (since removed), with the same log. "Started together" = start timestamps in
  that log.
- **Test data**: I created one patient, `ZZTest-Edit`, and deleted it at the end (GET → 410; a search for
  family `ZZTest` returns 0). The tenant is back to 11 patients. Seeded patients were not touched.

### Task A — active conditions and medications (`40d2cf3`)

Changed: `src/lib/fhir-client.ts` (`buildConditionsUrl` adds `clinical-status=active`,
`buildMedicationsUrl` adds `status=active` and keeps `_include`; both take `{ includeHistory }`),
`src/lib/clinical.ts` (`clinicalStatus` on condition rows, `semanticTag`, `groupConditionRows`,
`historyRows`) with tests, and `src/components/patient-details/clinical-tables.tsx`.

- The headers say "N active". A "Show history" switch per section turns on a second query (key
  `[..., "conditions" | "medications", "all"]`). It is off by default and not persisted. History rows =
  unfiltered rows not in the active list. They are muted and show their status.
- Diagnoses / "Social & other findings (N)": the findings group is a collapsed, keyboard-operable row
  (`aria-expanded`). I used a button row because Radix Collapsible renders a `div`, which is not valid
  inside `<tbody>`.
- **Accept**: Eliseo shows "12 active" conditions and "4 active" medications, and no Completed rows until
  history is on (Bala, in the browser; the server confirms 12 of 27 conditions and 4 active
  MedicationRequests). With history off, the log shows no unfiltered Condition/MedicationRequest request.
  Each unfiltered request appeared once, when its switch was turned on (03:10:09 and 03:10:11).
  Claudio Maria Ponti shows clean empty states (Bala).

### Task B — fresh patient for Edit, saved with a version check (`edcfd86`)

Changed: `patient-form-dialog.tsx`, `routes/index.tsx` (passes the id, not the list's copy),
`fhir-client.ts` (`updatePatient` sends `If-Match: W/"<versionId>"`; `isVersionConflict`),
`patient.ts` (`patientVersionId`), and the new `fhir-client.test.ts`.

- Edit uses `["patients", "detail", id]` and shows a skeleton until the data arrives. The form keeps the
  copy it opened with, so a background refetch never changes which version a save claims to be editing.
  Reload refetches and remounts the form.
- **Deviation (agreed with Bala in session):** this HAPI server answers a stale `If-Match` with **409
  Conflict** (`HAPI-0989 … not the current version`), not 412. Both 409 and 412 show the "changed
  elsewhere" message.
- **Accept, telecom survives**: I created `ZZTest-Edit` (v1) and added `telecom` with curl (v2). Bala
  edited the given name in the app. The log shows `PUT 200`, and the server then had v3, the new name,
  and the telecom entry.
- **Accept, conflict**: with Edit open on v3, I bumped the patient to v4 ("Bumped") with curl. Bala's
  Save got `PUT 409` and the message appeared. Reload made one `GET Patient` and the form showed
  "Bumped". The server stayed at v4, so nothing was overwritten.

### Task C — trimmed list payload (`b081762`)

Changed: `fhir-client.ts` (search adds `_elements=name,gender,birthDate`; `updatePatient(id, resource,
edited)` refuses to save a `SUBSETTED` copy) and `patient.ts` (`isSubsetted`), with tests.

- First page: 37.2 KB → 7.8 KB. Each entry carries `meta.tag` SUBSETTED (checked with curl).
- **Note:** `buildPatientResource` deletes `meta`, so a guard that looked only at the outgoing resource
  could never see the tag. `updatePatient` therefore takes the copy that was edited, reads `If-Match`
  from it, and throws (before any fetch) if either that copy or the outgoing resource is subsetted.
- **Accept**: Bala confirmed the list looks the same. The Task B telecom check was done after this commit,
  and telecom survived.

### Task D — caching defaults and duplicate requests (`e870c8c`)

Changed: `src/router.tsx` (`staleTime: 60_000`, `refetchOnWindowFocus: false`, `retry: false`; still one
client per request) and the per-query copies of those options were removed.

- **Reproduced on `github/main`.** In one session the log shows 9 identical `GET Patient?_count=50`. Six
  came from in-app navigation alone: every return to `/` refetched (5×), and clearing the search
  refetched once (the `""` key was cached but stale). **Cause: the default `staleTime: 0`**, so every
  remount of the list, or every switch back to a cached key, refetches. Window focus was not a cause:
  that query already had it off, and switching tabs fired nothing. The other 3 happened before any
  navigation (page loads in a new window). The 60 s `staleTime` fixes this.
- **Accept** (clean re-run, branch): loading `/` → 1 Patient search (03:18:13). `/` → Eliseo →
  "All patients" → **0** new list requests (none between 03:18:23 and the save at 03:19:11). Details page
  → 4 requests (Patient, Observation, Condition, MedicationRequest) with start times within 5 ms of each
  other (e.g. 03:09:28.792–.797). The first browser pass was mixed up by a **dev-only Vite full
  reload** ("optimized dependencies changed. reloading", for `@radix-ui/react-switch`, the new import),
  which wipes the in-memory cache. That is why Bala did a clean re-run.
- Observation: when a hover prefetch for one row overlaps another row's requests, the browser's
  HTTP/1.1 limit of 6 connections per host on the dev server holds the extra requests back. They are
  still all started together by the app. Production on HTTP/2 would not do this. I have not checked
  which protocol Lovable serves.

### Task E — prefetch on intent (`9ced017`)

Changed: new `src/lib/patient-queries.ts` (`patientQuery`, `vitalsQuery`, `conditionsQuery`,
`medicationsQuery`, `prefetchPatientDetails`) with tests, used by the details page, the edit dialog
and the list. `patient-table.tsx` prefetches after 150 ms of pointer dwell, or at once on keyboard
(`:focus-visible`) focus. Leaving the row cancels the timer, and only one row is ever pending.

- **Accept**: hovering a row ~½ s then clicking shows the page with no skeleton (Bala). The log shows the
  4 requests at hover time and none on click. Sweeping the 11-row list several times prefetched 3 rows
  (each started on its own) and never re-fetched fresh ones. A test checks that prefetch fills exactly
  the 4 keys the page reads, does not touch the history keys, and does not refetch fresh data.
- Side effect: hovering a row before clicking Edit also warms `["patients", "detail", id]`, so the edit
  dialog opened with no GET (log, 03:18:36 → Edit).

### Open questions for Bala / Claudio

1. **Grouping hides two clinical items.** Following the spec, `(finding)` goes to the collapsed group.
   For Eliseo that puts 10 of 12 active rows there, including **Prediabetes** and **Body mass index
   30+ - obesity**, leaving 2 Diagnoses. Should those count as diagnoses (e.g. an allow-list, or
   grouping by `Condition.category`)?
2. After a version conflict, Save stays enabled (a second click just gets 409 again). Disable it until
   Reload?
3. Git identity: CT110 has no `user.name`/`user.email`. Commits use `git -c` with
   `Claude <noreply@anthropic.com>`, matching the branch's earlier docs commit. Global config was not
   changed.

### Proposed scar-tissue entries (not edited)

- `[phoenix]` **The challenge FHIR server (HAPI) returns 409, not 412, for a stale If-Match.** A PUT with
  an old `W/"n"` gets `409 Conflict` with `HAPI-0989 … not the current version`. Code that only looks
  for 412 never shows its conflict message. Handle both.
- `[phoenix]` **Vite dev silently does a full page reload the first time a new dependency is imported**
  ("optimized dependencies changed. reloading"). That wipes React Query's cache in the middle of a
  network check, which looks like a caching bug. Before counting requests for cache-hit criteria, visit
  every route once (or run the check twice).
- `[phoenix]` **No browser on CT110: verify network criteria with a temporary proxy log.** Wrap the
  `/api/fhir/$` handlers to `console.log` start/end/status/method/path (no tenant, no token), have the
  Operator click through, then revert. Parallelism = start timestamps. On HTTP/1.1 dev, more than 6
  concurrent requests queue in the browser, which can look like a waterfall.

