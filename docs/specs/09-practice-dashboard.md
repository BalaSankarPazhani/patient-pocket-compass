# Spec 09 — Practice dashboard (and the money, if the clinic records it)

| | |
|---|---|
| Author | Claudio (from Bala's backlog: "doctor admin dashboard — patients, trends, wait times"; finance view only if the payment setting isn't Off) |
| Implementer | Codio (CT110) |
| Branch | `stage9-practice-dashboard`, from `github/main` (0.11.0). Before the final push, `git merge --no-edit github/main` (Stage 8b may land meanwhile; never rebase) |
| Judging criteria served | 5 Business use case · 4 UX · 2 Performant FHIR (analytics without a warehouse, measured) |
| New dependencies | **None.** Charts use `recharts`, already in the project |
| Status | Ready for implementation |

## Why

Dr. Anu owns the practice. Today Phoenix tells her about *this* patient and *this* queue, never about the practice:
how many people came this month, how long they waited, when the clinic is busiest, what she is treating most, and
whether her follow-ups come back.

**Architecture (D-036):** this is the clinic's first *analytics* question on an *operational* FHIR server. For one
clinic, a few thousand visits a quarter, the right answer is to **query FHIR directly and count in the browser** — no
warehouse, no second database. (Medblocks' own newsletter, 20 Nov: step one is enough until it isn't.) The design
must make that cheap: few requests, small payloads, cached, measured.

---

## Task A — History to analyse: `scripts/seed-demo-history.mjs`

The tenant holds one demo day at a time; a dashboard over one day is pointless. Seed a believable past.

1. **Window:** the **60 clinic days** before today, following the clinic's opening hours from Settings (Mon–Sat,
   morning and evening sessions, Sunday closed). Never today, never future dates.
2. **Patients:** ~**350** generated local patients (Tamil Nadu / Kerala / Pondicherry names in the cast's style —
   initials, given names, optional family name — ages 1–85, both sexes, a few `birthDate` year-only with the estimate
   extension), MRNs continuing the `SWC-` series, `managingOrganization` = Swasthya, **no photos, no mobile numbers,
   emails only `@example.com` and rarely**. Plus the existing cast, who get a few past visits each where their
   authored history allows (don't contradict `demo-patients.json`).
3. **Visits per day:** 20–40, weighted: **Monday busiest**, Saturday morning busy, **evening session busier than
   morning**, a fever/viral bump in the last 3 weeks (NE monsoon in Pondicherry). ~**25% new patients**, the rest
   returning. **No-shows ~8%** of booked appointments; walk-ins ~60% of visits.
4. **Each visit** (finished): Appointment (`fulfilled`, token `YYYY-MM-DD/N`, `appointmentType` ROUTINE/WALKIN/FOLLOWUP)
   + Encounter (`finished`, `statusHistory` arrived → triaged → in-progress → finished with realistic minutes:
   **waits 5–60 min, longer in busy hours; consults 4–15 min**) + 1–2 encounter-diagnosis Conditions + vitals **only for the cast's visits** (the dashboard doesn't use vitals;
   ~14k resources is already plenty for a shared tenant) + a follow-up proposal for ~40% of chronic visits, whose
   outcome is a later fulfilled FOLLOWUP visit (~65%), a no-show (~15%) or still unbooked (~20%).
5. **Diagnoses:** ~25 common Indian OPD conditions with weights (viral fever, URTI, acute gastroenteritis, essential
   hypertension, type 2 diabetes, dyslipidaemia, hypothyroidism, asthma, COPD, low back pain, knee osteoarthritis,
   UTI, allergic rhinitis, gastritis/dyspepsia, anaemia, dengue (suspected, in the bump), skin infection, conjunctivitis,
   migraine, anxiety, …). **SNOMED codes checked active on tx.fhir.org** (`$lookup` with `property=inactive`, codes
   only — scar-tissue 2026-11-20). Chronic patients keep their diagnosis across visits.
6. **Payments** (so the finance view has something to show): an `Invoice` per fulfilled visit, as Stage 5 writes it
   in **amounts** mode (`totalGross` = the default fee, ~10% waived = ₹0, Cash ~40% / UPI ~60%). If the clinic's
   setting is Off at seed time, still write them (they're demo data); the dashboard decides what to show (Task D).
7. **Tagging and clearing:** every resource carries `meta.tag` `…/tag|demo-history` (a **new** tag — never `demo` or
   `demo-cast`). `--clear` deletes **only** resources carrying `demo-history`, in dependency order, with `--dry-run`
   first (counts per type and the date range). It refuses to delete anything without that tag. The cast patients are
   never deleted; their history visits are. Writes go in `transaction` Bundles of ≤ 100 entries; print progress.
   Report the total resources, requests and time.
8. **Safety:** check `seed-demo-day.mjs --clear` still selects only `demo`-tagged Appointments (it does since 7b), so
   clearing a demo day can never touch history, and vice versa. Add a test.

## Task B — The data layer: few requests, small payloads

`src/lib/practice-stats.ts` (pure, tested) + `src/lib/practice-queries.ts` (React Query, keys under `["practice", …]`).

1. **Anchor on Appointments, never `Encounter?date`** (scar-tissue 2026-11-20: period overlap).
   One search for the period:
   `Appointment?date=ge…&date=lt…&_revinclude=Encounter:appointment&_elements=Appointment.status,Appointment.start,
   Appointment.appointmentType,Appointment.participant,Encounter.status,Encounter.statusHistory,Encounter.appointment,
   Encounter.subject&_count=500` (type-qualified `_elements` — scar-tissue), following `next` links.
2. **Diagnoses:** `Condition?category=encounter-diagnosis&recorded-date=ge…&_elements=code,encounter,subject&_count=500`.
3. **Follow-ups:** `Appointment?appointment-type=FOLLOWUP&…` for proposals in the period, with their status.
4. **New vs returning:** a patient is *new* in the period if their first Swasthya Appointment falls in it. Get the set
   of patients seen **before** the period with the smallest query you can (e.g. `Appointment?date=lt…&_elements=participant`
   — measure it); report what you chose and its cost.
5. **Payments** (only if the setting isn't Off): `Invoice?date=ge…&_elements=…` with the fields Task D needs.
6. **Budget, measured on the live-sized data:** 30-day view **≤ 8 requests and ≤ 1.5 MB** of JSON (uncompressed),
   first chart on screen **≤ 2 s** on the deployed app; the 90-day view may take longer but shows progress ("Loading
   visits… 1,240"). Cache 5 minutes; no refetch on window focus. Report the real numbers per range.
7. Exclude Encounters without the timestamps a metric needs, and say **"based on N visits"** under every metric.

## Task C — `/practice`: the doctor's dashboard

Doctor only (Stage 8 roles: the front desk gets the nav item hidden, the route redirects; the proxy already
refuses Conditions to the desk). The desk's Invoice access is unchanged (it records payments). Nav: **Practice**, after Appointments.

1. **Range:** Last 7 days · **Last 30 days** (default) · Last 90 days (the seed covers 60; 90 shows what there is),
   each compared with the previous period of the same length. Clinic days only (closed days don't dilute averages).
2. **Headline tiles** (number, change vs previous period with ▲/▼ and colour that means *better/worse*, not up/down):
   - Visits · New patients (% of visits) · **Median wait** (arrived → called in) · **Median consult** (in progress →
     finished) · **No-show rate** · **Follow-ups kept** (%).
3. **Charts** (recharts, brand palette, each with a one-line takeaway written from the data, e.g. *"Mondays are 38%
   busier than the average day"*, and a **"Show as table"** toggle for accessibility):
   - **Visits per day** — bars, new vs returning stacked, closed days absent, weekends marked.
   - **When the clinic is busiest** — weekday × hour heatmap of arrivals (only open hours).
   - **Waiting time** — daily median and 90th percentile, with a reference line at 30 min.
   - **What you treated most** — top 10 diagnoses, horizontal bars, change vs previous period.
   - **Follow-ups** — kept · missed (no-show) · overdue (window passed, not booked) · still due, with the overdue list
     **linking to the patients** (names visible here: the doctor owns these records) so the desk can call them.
4. **No patient names anywhere else on the page**; aggregates only.
5. Layout: two columns ≥ 1280, one column < 1024, no horizontal page scroll at 375. Empty and error states per section
   (one failing query doesn't blank the page).

## Task D — Money, only if the clinic records it

The clinic chose what Phoenix knows about money (D-023). The dashboard follows that choice exactly:

| Setting | What the dashboard shows |
|---|---|
| **Off** (default) | **No money section at all** — not even an empty or disabled one. One quiet line in the page footer: "Payment recording is off (Settings)". |
| **Paid-flag** | "Visits marked paid" count and % of visits; unpaid visits per day. No amounts anywhere. |
| **Amounts** | Collections per day (bars), total and average per visit, **Cash vs UPI** split, waived visits (₹0) count. |

- Read the setting from the clinic settings query already cached; switching the setting changes the page without
  a reload.
- Money stays **doctor-only** on this page (she owns the practice). The doctor's *clinical* screens still never show
  money, and the front desk keeps only "Collected today" (D-023 unchanged).
- If the setting changed during the period, show what exists and say so ("Amounts recorded from 21 Nov").

## Task E — Docs

CHANGELOG; requirements.md (dashboard, finance by setting); architecture.md (analytics on the operational server,
query shapes, caching); fhir-api.md (the searches, with sizes measured); decisions.md (**D-036** analytics in the
browser on the operational FHIR server — when that stops being enough: many clinics, or > ~20k visits/quarter, add
a lake as Sidharth's article describes; **D-037** history seed with its own tag); operations.md (seeding and clearing
history, run time); security.md (dashboard doctor-only; aggregates; follow-up list names); roadmap.md.

## Out of scope

Exports (CSV/PDF), custom date ranges, per-diagnosis drill-down pages, patient-level analytics, comparing clinics,
lab-result trends across the practice, a waiting-room TV (dropped for Stage 10's consent work).

## Verification

Tests, tsc, build; lint ≤ baseline (now 23). Seed: `seed-demo-history.mjs --dry-run`, then for real; report counts,
requests, time; then `seed-demo-day.mjs` for today on top.

Headless as **doctor** at 1280 and 375: the page for 7/30/90 days (screenshots), each chart's table view, tiles with
comparisons. **Network per range:** number of requests, bytes, time to first chart — in the report as a table.
Front desk: no Practice nav, `/practice` redirects, zero 403s.
Finance: switch the setting Off → Paid-flag → Amounts → **back to its original value** (screenshot of each; verify the
Off page contains no currency symbol or the word "collected" in its DOM).

Check that the queue, patient page and Stage 8 slip/verify flows are unchanged in request count. Leave the history
seeded (the demo needs it); clean up anything else you created.

---

## Codio report

Codio, 2026-11-21. Branch `stage9-practice-dashboard`, merged `github/main` (0.11.1) at the start and again before
the final push.

### What changed

| Task | Commit(s) | Files |
|---|---|---|
| A history seed | `stage9(history)` ×2 | `scripts/seed-demo-history.mjs`, `scripts/lib/demo-history.mjs` (+ test), `scripts/lib/demo-day-clear.test.mjs` (A8), `scripts/lib/fhir.mjs` (`searchAll` takes headers) |
| B data layer | `stage9(data)` | `src/lib/fhir-client.ts` (practice URL builders, `postCountBatch`, `searchPages`), `src/lib/practice-stats.ts`, `src/lib/practice-queries.ts` (+ tests) |
| C page | `stage9(dashboard)` | `src/routes/practice.tsx`, `src/components/practice/{chart-card,practice-tiles,practice-charts}.tsx`, nav in `app-shell.tsx`, `routeTree.gen.ts` (regenerated by the build) |
| D money | `stage9(money)` | `src/components/practice/practice-money.tsx`, the money parts of `practice.tsx` |
| E docs | `stage9(docs)` | CHANGELOG, requirements (CL-40/41, NF-1, limitations), architecture §3, fhir-api §1–2, decisions D-036/D-037, operations §3–4, security §2, roadmap |

### Decisions and deviations (please read)

1. **Budget judged on gzipped bytes (Bala's call, asked mid-session).** ≤ 1.5 MB uncompressed for the 30-day view
   with comparisons isn't reachable on HAPI: one visit's Encounter (statusHistory + subject) is ~1 KB, ~330 B of it
   `meta`; `_elements` always adds meta, GraphQL is off. Measured 3.6 MB uncompressed / 276 KB gzipped.
2. **Not `Appointment?…&_revinclude=Encounter:appointment` (B1).** HAPI bug found: a `_revinclude` search that
   needs more than one page returns its **first page without any includes** (7 days at `_count=100`: page 1 = 100
   Appointments, 0 Encounters; page 2 = 100 and 97). One big page is capped at 2000 entries including includes and
   truncates them with no `next` link. So visits are `Encounter?appointment.date=ge…&appointment.date=lt…` — still
   anchored on the Appointment's date, never `Encounter?date`. The queue (one day, ≤ 200) fits one page: unaffected.
3. **Follow-ups (B3)** are one search of every FOLLOWUP Appointment (proposed ones have no date to filter by), with
   the participant display as the overdue list's name — no Patient include.
4. **No-show rate** = no-shows ÷ booked appointments whose day came (ROUTINE + FOLLOWUP: fulfilled, no-show,
   arrived), as one batch of four `_summary=count` searches. Follow-up no-shows count, so the page shows ~10%
   though the seed makes ~8% of routine bookings no-shows.
5. **New vs returning (B4):** `Patient?_has:Appointment:patient:date=lt<previous period start>&_elements=id` (ids
   only, 64–157 KB, ~1 s) plus the previous period's visits. Cast patients' authored visits have no Appointment, so
   a cast member's first Phoenix visit counts as new (documented as a limitation).
6. **Ranges end yesterday** (today is still happening on the queue); the subtitle shows the exact dates.
7. **Seed: ~450 patients, not ~350.** "New" = first visit, so ~25% new at 20–40 visits a day needs ~450 people
   (the early window is all-new: nobody has history). Result: 21% new in the last 30 days, 26% over 90.
8. **Cast history visits have vitals but no Conditions.** A repeat `encounter-diagnosis` Condition would show
   twice in the cast member's active problem list on the demo patient page (it doesn't dedupe). Cast with history:
   SWC-0103/0104/0105/0106/0107/0110; skipped 0101 (today's flare "since the rains"), 0102, 0108 ("after
   6 months"), 0109 (first seen 20 Sep, in the window).
9. **Follow-ups whose window ends after today** would have been booked at checkout for a future date; history never
   writes the future, so 70% of those are left out and 30% stay `proposed`. The Appointments page's "To book" list
   now shows ~57 (ask me to trim if that's too long for the demo).
10. **Consult time is "neither"** better nor worse (no colour); a longer wait is worse; more visits/new/kept better.

### Verification

- `bun run test` 35 files / **583 tests pass**; `tsc --noEmit` clean; `bun run build` passes; `bun run lint`
  **23 errors = baseline** (6 warnings, unchanged); all new/changed code prettier-clean.
- **Seed:** `--dry-run`, then for real: **7,888 resources** (452 Patient, 1,851 Appointment, 1,720 Encounter,
  2,065 Condition, 1,720 Invoice, 80 Observation), **94 requests, 62 s**, 81 transactions ≤ 100 entries. Window
  12 Sep – 20 Nov (60 clinic days, Mon–Sat). Mon 34.9 visits/day vs 26–30 other days; median wait 15 min, p90 38;
  consult median 9; walk-ins 59%; routine no-shows 7%; follow-ups whose window passed: 63% kept, 15% missed, 22%
  never booked; fee ₹250, 185 waived, Cash 588 / UPI 947. SNOMED: all 27 codes `$lookup`-ed on tx.fhir.org with
  `property=inactive` → all active.
- **`--clear`** proven first on a 7-resource `ZZTest-History` chain (visit → follow-up → visit, Invoice): 7/7.
  On the full set (re-seed after the arrival fix) HAPI answered 204 to batch DELETEs of **722 resources that were
  still there 70 s later** (read by id: 200). `--clear` now re-searches with `Cache-Control: no-cache` and repeats
  until zero; the second run cleared them, an uncached count confirmed 0, then the seed above.
- **A8:** `planClear` tests with `demo-history` Appointments on the same day → only `demo` ones selected; a day
  with only history → nothing. Live: `seed-demo-day.mjs` for today on top (13 visits); its `--clear --dry-run`
  listed 78 resources, all demo; history still 7,888; then cleared today (I created it).
- **Network per range** — production build (`NITRO_PRESET=node-server`) on CT110, headless Chromium as the doctor,
  fresh document each time; bytes from CDP response bodies, gzip computed with zlib; FHIR from CT110 is slow
  (~0.8 s per request), so the deployed app should be no slower:

  | Range | FHIR searches* | JSON | gzipped | first chart | all sections |
  |---|---|---|---|---|---|
  | 7 days | 7 | 1.20 MB | 94 KB | 1.54 s | 1.70 s |
  | 30 days | 8 | 3.61 MB | 276 KB | 1.86–2.09 s (2 runs) | 2.4–3.1 s |
  | 90 days | 11 (paging) | 4.56 MB | 340 KB | 1.69 s | 3.53 s, "Loading visits… N" meanwhile |

  \* plus the shell's clinic-profile request (once per session, cached). The 30-day first chart is at the 2 s line
  locally; please check it on the deployed app.
- **Doctor, 1280 and 375**, 7/30/90 days: screenshots in `09-screens/`; no horizontal overflow at 375 (0 px); all
  six "Show as table" toggles open a table (`practice-30-tables-1280.png`); 0 console errors.
- **Front desk:** nav = Queue, Patients, Appointments; `/practice` → `/`; **0** 4xx/5xx; **0** dashboard searches.
- **Finance:** via Settings (clicks scoped to the Payments section), back to /practice through the nav (no reload,
  checked with a window marker): **Off** — no money section, footer line, DOM has no `₹` and no "collected";
  **Mark as paid only** — "Payments", counts only, no `₹`, no "collected"; **Record amounts** — Collections.
  Restored to the original **Record amounts**, fee ₹250 unchanged (read back from the server).
- **Unchanged request counts** — `github/main` built in a temporary worktree and the branch, same tenant, same
  headless pass: queue 3, patient page (Fathima) 11, slip 3, verify 2 — identical lists, 0 errors.
- **Left on the tenant:** the history (7,888 `demo-history` resources). Removed: the `ZZTest-History` probe, today's
  demo day, the main worktree, both servers, every headless Chromium.

### Security findings — please read

1. **The tenant id reaches the browser in HAPI error messages.** HAPI's diagnostics name the bare tenant segment
   (`… [<tenant>/$graphql] …`, `Unknown search parameter "query" for resource Encounter in tenant "<tenant>"`).
   `rewriteBaseUrls` in `fhir-proxy.ts` only replaces the full base URL, and the app shows diagnostics in its error
   messages, so any 400 like that shows the tenant id on screen. Pre-existing, not touched here (out of scope).
   Suggested fix: also replace the bare tenant segment in proxied bodies. `scrub()` in `scripts/lib/fhir.mjs` has
   the same gap.
2. **My own slip:** while probing, my throwaway scripts printed the tenant segment to my terminal twice (once via
   an `http://` fullUrl, once in that error text). Nothing was committed, logged to a file in the repo, or sent
   anywhere, but it is in this Claude Code session's transcript. Rotate or treat as exposed as you see fit.

### Proposed scar-tissue entries

- `[phoenix]` **HAPI drops a multi-page `_revinclude` search's includes on page 1.** Pain: the first page comes back
  with zero included resources, later pages with them; a 2000-entry single page truncates includes with no `next`.
  Resolution: searches that need includes must fit one page; for analytics use a chained search
  (`Encounter?appointment.date=…`). Measure includes per page before trusting them.
- `[phoenix]` **HAPI's 204 on a batch DELETE isn't proof.** 722 of 7,767 deletes answered 204 and were still
  readable a minute later. Re-search with `Cache-Control: no-cache` after bulk deletes and repeat until zero; and a
  transaction that deletes a reference chain fails 409 — delete in reference order.
- `[global]` **Scrub the bare tenant segment, not just the base URL.** Server error text names the tenant on its own.

### Addendum (2026-11-22) — before release

Three follow-up items from Bala on this branch: `stage9(scrub)`, `stage9(to-book)` and this docs commit.

**1. Tenant scrubbing.** `src/lib/fhir-proxy.ts` gains `tenantSegments(baseUrl)` (path segments of 8+ characters
that aren't generic words like `fhir`, `R4`, `baseR4`) and `scrubFhirText`: the base-URL rewrite, then each bare
segment → `[tenant]`. It runs on every proxied text body (doctor and desk), `Location`/`Content-Location`, and the
upstream-error log line (now the error's name, message and cause, scrubbed, instead of the raw error object).
Raw Binary image bytes are not touched. `scripts/lib/fhir.mjs` gets the same rule (`scrubWith`, `<tenant>`), and
every script's top-level failure line now goes through `scrub()`; `scrub()` no longer exits when the env is
missing.
- Unit tests use a made-up tenant and assert only on absence: a HAPI-style 400 (`Unknown search parameter "bogus"
  … in tenant "<id>"`) through `proxyFhirRequest` for both roles comes back 400 without the segment and with
  `[tenant]`; an unreachable server logs nothing containing it; generic segments are left alone;
  `scripts/lib/fhir-scrub.test.mjs` covers `scrubWith`.
- Live, through the dev server's proxy against the tenant, the check printed only statuses and booleans:
  `Patient?zzbogus=1` and `Appointment?zzbogus=1` → HTTP 400, segment present **false**, `[tenant]` present true, for
  the doctor and the front desk; `Patient?_count=1` → 200, segment absent. The dev server log didn't contain it
  either. The segment was never printed.

**2. "To book".** `toBookList(rows, today)` in `src/lib/checkout.ts` (tested): shown = window ends on or after
today − 14 and starts on or before today + 14; older = window ended before today − 14. Overdue means the window has
ended, as on the dashboard. Sorted by window start. Overdue rows say "· overdue"; "Show older (n)" puts the older
ones above (they are earlier), "Hide older" folds them. Follow-ups whose window starts more than 14 days ahead are
not listed — the spec didn't ask for them; say if you want a "later (n)" line. Same single search; the dashboard
is unchanged and keeps its full overdue list.
- Verified in headless Chromium on 22 Nov: 30 shown (13 overdue), "Show older (20)" → 50 rows; Book buttons for
  the desk only; no sideways scroll at 1280 or 375; one To-book search per load. Screens:
  `09-screens/to-book-frontdesk-1280.png`, `09-screens/to-book-doctor-375.png`.
- A React hydration warning (session-dependent header) shows in **dev mode** on the queue page; it appears the same
  on `main` (checked side by side), so it isn't from this branch.

**Checks:** 36 files / 590 tests pass; `tsc` clean; build passes; lint 23 errors (baseline); changed files
prettier-clean. `github/main` merged before the push.

**Proposed scar-tissue entry** (replaces the `[global]` line above): `[global]` **A tenant id in the URL path is a
secret the server will repeat on its own.** Pain: HAPI quotes the bare tenant in error diagnostics, so replacing
the base URL isn't enough. Resolution: scrub the base URL *and* the bare segment in every proxied body, header and
log line; test with a fake tenant and assert absence, never print the real one.
