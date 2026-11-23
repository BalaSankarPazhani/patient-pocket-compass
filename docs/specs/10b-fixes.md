# Spec 10b — Fixes: busy-day queue, desk reprint, hydration

Branch `stage10b-fixes` from `github/main` (0.14.0). Brief from Bala, 23 Nov (recorded here as given):

1. Queue day search: HAPI counts `_include`/`_revinclude` results against `_count` and drops the overflow
   silently (the 10a finding). Make the queue safe for a busy day (40 visits with full vitals): size `_count` for
   matches + includes, detect truncation (entries == `_count`, or a referenced Patient/Encounter missing) and fetch
   what's missing by id. Keep the common case at ONE request. Test with a fake server that truncates; verify with a
   ZZTest 40-visit day on the tenant (dry-run clear afterwards), then clean up.
2. Front desk: "Print latest prescription" on the patient page when they have a finished visit, through `/api/slip`
   (reprint label + AuditEvent as Stage 8). Older slips stay doctor-only.
3. React "Hydration failed" on the desk's Queue and Appointments: find the cause and fix it (judges may open
   DevTools).

CHANGELOG, help.md if wording changes, report, push both remotes.

## Codio report

Commits: `stage10b(queue)`, `stage10b(desk-rx)`, `stage10b(hydration)`, `stage10b(docs)`, `stage10b(report)`.
No new dependencies; no `npm`/`npx`.

**Verification:** `bun run test` 647 passed (was 633) · `tsc --noEmit` clean · `bun run build` ok · lint 22 errors,
6 warnings (baseline 22/6, measured at the start; none in changed files) · new and changed code prettier-clean. The
Markdown docs weren't prettier-formatted on `main` either and were left that way. Headless Chromium on CT110, one
browser at a time, crash reporter off, no orphans after the runs. Screenshots in `docs/specs/10b-screens/`.

### Task 1 — busy-day queue

- **Measured on the tenant** with a ZZTest 40-visit day (2026-12-20: 40 patients, appointments and finished
  Encounters, 8 vital signs each, 20 follow-ups; 460 resources). The old search (`_count=200`) returned exactly 200
  entries, no `next` link: 40 Appointments, **0 Patients**, 17 of 40 Encounters, 135 of 320 Observations, 8 of 20
  follow-ups. With `_count=1000`: 460 entries, everything, in 635 ms (vs 1315 ms). The server returned 1000 entries
  for `_count=1000` on a larger search, so there is no lower page cap.
- **Change** (`src/lib/fhir-client.ts`): `DAY_PAGE_SIZE` 200 → 1000 (~80 visits). `dayIncludeGaps` (pure) flags the
  page as full when entries ≥ `_count` or an included Observation/follow-up points at a missing Encounter; then
  `refetchDayIncludes` replaces the includes with plain searches: Encounters by `appointment` + missing Patients by
  `_id` in parallel, then vitals (`category=vital-signs`, so the desk's policy allows it) and follow-ups by
  encounter in parallel; paged with `next` links, `_sort=_id`, 100 ids per search. A Patient missing on its own →
  one `Patient?_id=` with the queue's fields. Encounters dropped without any other trace can't be detected by
  reference (nothing on the Appointment points at them); the full-page check covers that case.
- **Fake server tests** (`src/lib/day-visits.test.ts`, a HAPI that cuts includes at `_count` and pages plain
  searches): 40 visits → 1 request, complete; 100 visits (1150 entries) → day search + 3, complete; 1200 vitals →
  follows `next`; a dropped Patient → 1 extra `Patient?_id=` with `name,gender,birthDate,photo`; the gap detector's
  edges. Policy table: the four fallback searches are allowed for the desk.
- **Fallback searches on the tenant** (run directly with the 40-visit ids): 40 Encounters, 320 Observations, 20
  follow-ups, 40 Patients — all found.
- **In the browser** (desk, clock shifted to 20 Dec): the queue made one day request and showed 40 visits, all Done
  with their patients. That run shows the expected text-mismatch hydration message from the shifted clock (the SSR
  date differs; scar-tissue 2026-11-20); the unshifted runs in Task 3 are clean.
- **Clean-up:** `seed-demo-day.mjs 2026-12-20 --clear --dry-run` listed exactly what I created (60 Appointments incl.
  20 follow-ups, 40 Encounters, 320 Observations; 420). Then deleted by the exact recorded ids (plus the 40 Patients
  and the 4 AuditEvents from Task 2), referrers first; a second pass read every id back: all gone (410). Afterwards
  the day, 2027-01-20 (the follow-ups' date) and `Patient?family=ZZTest` all count 0.

### Task 2 — front desk "Print latest prescription"

- The button sits next to **Edit** in the patient header, front desk only, labelled with the visit's date
  (`desk-print-latest-1366.png`; the date is hidden below 640 px). It links to `/visit/{id}/print`, which calls
  `/api/slip/{id}?print=1` — the Stage 8 path, no server change.
- **Which visit:** the same search `/api/slip` uses to decide what the desk may open
  (`Encounter?patient=&status=finished&_sort=-date&_count=1`, plus `appointment,period`); a test keeps the client URL
  equal to `latestFinishedSearch`. **Deviation to confirm:** the button shows only when that Encounter is the
  clinic's own (it has an `appointment`). On the tenant, 13 patients' only finished visits are Synthea history from
  other facilities; `/api/slip` would open those for the desk and print a "prescription" this clinic never wrote. For
  all 499 patients with a Phoenix visit, the latest finished Encounter is ours, so nobody loses the button.
- Starts with the page (like the doctor's allergies) and is prefetched on hover for the desk, so no waterfall: the
  desk's patient page makes Patient, vitals and this search in parallel.
- **Checked:** printed twice as the desk for a ZZTest visit → 2 AuditEvents by "Mr. Sheikh Rahman", the later page
  reads "Copy · reprinted 24 Nov 12:15 am by front desk" (`desk-reprint-slip-1366.png`). Desk `GET /api/slip` on a
  patient's latest visit → 200, on their previous visit → 403 (older slips stay with the doctor; read without
  `print=1`, so nothing recorded).
- help.md **Reprints** described steps that didn't exist ("open the patient, then the visit, then Print"); it now
  says **Print latest prescription**.

### Task 3 — "Hydration failed"

- **Reproduced** headless as the desk on `/` and `/appointments`, every load. React's diff: on the Queue `<main>`
  had `max-w-screen-2xl` (lanes) on the client vs `max-w-6xl` on the server, plus the desk's view toggle and
  **Book appointment**; on Appointments, **Book appointment**.
- **Cause:** route components are lazy chunks and hydrate after the root. `SessionGate` (root) fetches
  `/api/session` at once, and in the time the route's chunk takes to load the session is already cached, so
  `useRole()` returned "front-desk" in the route's hydrating render while the server had rendered with no role. The
  app shell already guarded its role-dependent parts with a local `useHydrated`; `useRole` didn't.
- **Fix:** `useHydrated` moved to `src/hooks/use-hydrated.ts`; `useRole()` returns null until hydration is done (the
  value its comment already promised). Role-dependent parts appear one render later; requests unchanged.
- **Checked:** desk and doctor, `/`, `/appointments` twice each and `/patients`: 0 console errors or warnings, 0
  responses ≥ 400. Requests (including `/api/session`): desk queue 4 and appointments 4, the same as before the fix;
  doctor queue 3, appointments 4; patients 3 (the doctor wasn't measured before the fix).

### Proposed scar-tissue entry

```
## 2026-11-23 [phoenix] A lazy route hydrates after the root has fetched — client-only data in its first render mismatches
**Context**: The desk's Queue and Appointments threw "Hydration failed" on every load.
**Pain**: `useRole()` read the session from React Query, documented as null in the hydrating render. But the route
components are lazy chunks: the root (SessionGate) hydrates first and fetches `/api/session`, and by the time the
route chunk arrives the session is cached, so the route's hydrating render had a role the server never saw. Only
screens whose role-dependent markup differs from the no-role markup show it.
**Resolution**: Gate anything client-only behind `useSyncExternalStore(noop, () => true, () => false)` (useHydrated),
not behind "the query hasn't answered yet". Reproduce with headless Chromium reading `Runtime.exceptionThrown`.
**Applies to**: phoenix
```
