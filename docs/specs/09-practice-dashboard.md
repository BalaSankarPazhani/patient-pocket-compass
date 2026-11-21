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

_To be filled in by Codio._
