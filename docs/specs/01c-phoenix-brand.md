# Spec 01c — Phoenix brand, clinic shell, and two Stage 1 carry-overs

| | |
|---|---|
| Author | Claudio |
| Implementer | Codio (CT110) |
| Branch | `stage1c-phoenix-brand`. Start it from `github/main` **after** Stage 1 is merged there; if `main` does not yet contain the `stage1-foundations` merge, stop and tell Bala |
| Judging criteria served | 4 Visual design + UX · 5 Business use case · 1 Basic requirements (carry-over A) |
| New dependencies | **None.** Fonts load from Google Fonts via the existing `<link>` in `__root.tsx` |
| Status | Ready for implementation |

## Why

The app still looks like Lovable's default ("Patient registry", teal and Fraunces). Phoenix is a clinic EHR for
**Swasthya Clinic, Pondicherry** (Dr. Anu Darshini; front desk Mr. Sheikh Rahman). The look Bala approved:
**warm + local + OPD-tough** — rice-flour cream ground, kolam-maroon brand colour, turmeric highlights, a kolam
motif, large type and touch targets for a cheap tablet in a busy outpatient clinic. Bala reviewed mockups on a
Claudio design canvas; every value you need is in this spec.

Restyle through **design tokens and a shared shell**. Do **not** edit `src/components/ui/*` internals (Lovable
syncs those; big diffs there cause conflicts).

Tasks in order, one commit each.

---

## Task A — Carry-over: problems vs social findings (fixes Spec 01's grouping)

Spec 01 put every SNOMED `(finding)` / `(situation)` into the collapsed "Social & other findings" group. That hides
clinically important findings: Eliseo's **Prediabetes** and **Body mass index 30+ - obesity** are findings but
must show as problems.

1. Flip the rule: a condition is a **problem** unless its SNOMED **code** is on an explicit allow-list of social
   and administrative codes. Keep the list in `src/lib/clinical.ts` as a `Set` of codes with the display text in a
   comment beside each.
2. Build the list from the real tenant: through the proxy, list every distinct `Condition.code` whose display ends
   in `(finding)` or `(situation)` across all patients, with counts. Put that table in the Codio report.
   Classify as social/admin: employment status, education level, social isolation / limited social contact,
   stress, transport access, housing, criminal record, refugee status, intimate-partner or environmental violence,
   and administrative items such as "Medication review due". Everything else (prediabetes, obesity/BMI,
   anaemia findings, etc.) stays a problem. Anything you are unsure about: list it under "open questions" in the
   report and default it to **problem** (safer for a doctor to see too much than to miss something).
3. Rename the visible groups to **"Problems"** and **"Social & other findings"**.
4. Unit tests: a social code goes to findings; Prediabetes (`714628002`) and BMI 30+ obesity go to problems; a
   condition without a code goes to problems.

**Accept when** Eliseo's Problems include Prediabetes and BMI 30+ obesity alongside his disorders, and the social
group holds only employment, education, stress, isolation, transport and similar.

## Task B — Carry-over: Save disabled after a version conflict

After a 409/412 conflict, **Save** is disabled until **Reload** has fetched the latest version.

**Accept when** a conflict shows the message with Save disabled; Reload re-enables it with the fresh data.

## Task C — Identity

1. Root `head()` in `src/routes/__root.tsx`: title `Phoenix · Swasthya Clinic`; description
   `Clinic EHR for Swasthya Clinic, Pondicherry — built on FHIR R4.`; matching `og:title` / `og:description`;
   remove `twitter:site` `@Lovable`.
2. Each route sets its own title: `/` → `Patients · Phoenix`; `/patient/$id` → `<Patient name> · Phoenix`
   (fall back to `Patient · Phoenix` while loading).
3. Favicon: add `public/favicon.svg` with the kolam mark below (maroon rounded square, cream loops, turmeric
   centre dot) and link it with `type="image/svg+xml"` **before** the existing `.ico` link.
4. Visible copy: `/` heading **"Patients"**; subline **"Swasthya Clinic's patient register — read from and saved
   to FHIR R4."** Remove the "FHIR R4 · Patient resource" eyebrow (the subline keeps the FHIR mention).

Kolam mark (use as the favicon and, at 32–36 px, in the shell; decorative where a text label sits beside it):

```html
<svg viewBox="0 0 96 96" xmlns="http://www.w3.org/2000/svg">
  <rect width="96" height="96" rx="22" fill="#7A1F2B"/>
  <g fill="none" stroke="#FBF5EA" stroke-width="5" stroke-linecap="round">
    <path d="M48 14 C66 14 66 38 48 38 C30 38 30 14 48 14 Z"/>
    <path d="M82 48 C82 66 58 66 58 48 C58 30 82 30 82 48 Z"/>
    <path d="M48 82 C30 82 30 58 48 58 C66 58 66 82 48 82 Z"/>
    <path d="M14 48 C14 30 38 30 38 48 C38 66 14 66 14 48 Z"/>
  </g>
  <circle cx="48" cy="48" r="7" fill="#E9B44C"/>
</svg>
```
(In the shell, drop the background `rect` — the shell bar is already maroon.)

## Task D — Design tokens and type

In `src/styles.css` `:root`, replace the teal palette. Hex is fine (or the oklch equivalent):

| Token | Value | Use |
|---|---|---|
| `--background` | `#FBF5EA` | rice-flour cream ground |
| `--foreground` | `#2A1A17` | kohl text |
| `--card`, `--popover` | `#FFFDF8` | surfaces |
| `--card-foreground`, `--popover-foreground` | `#2A1A17` | |
| `--primary` | `#7A1F2B` | kolam maroon: brand, primary actions |
| `--primary-foreground` | `#FFFFFF` | |
| `--secondary` | `#F6E3B4` | turmeric-light fills |
| `--secondary-foreground` | `#5C3D00` | |
| `--muted` | `#F3EADB` | |
| `--muted-foreground` | `#6B5650` | secondary text (≥ 4.5:1 on cream and card) |
| `--accent` | `#E8D2BE` | hovers, selected rows |
| `--accent-foreground` | `#4A2A1E` | |
| `--border` | `#E3D5BF` | |
| `--input` | `#D8C7AE` | |
| `--ring` | `#7A1F2B` | |
| `--signal` | `#E9B44C` | turmeric highlight — **fills only, never text** |
| `--signal-foreground` | `#3D2800` | |
| `--destructive` | `#B42318` | |
| `--chart-1` … `--chart-5` | `#7A1F2B`, `#C98A14`, `#3E6B9E`, `#2F7D4F`, `#8C5A3C` | systolic/diastolic must stay distinguishable by lightness |
| `--sidebar-*` | mirror the matching values above | |
| `--radius` | `0.875rem` | 14 px |
| `--shadow-card` | `0 1px 0 rgb(42 26 23 / 4%), 0 10px 28px -16px rgb(42 26 23 / 20%)` | |
| `--gradient-ledger` | `none` (or remove its use) | no gradient washes |

Type:
- Google Fonts link becomes `DM Serif Display` (400) + `Mukta Malar` (400, 500, 600, 700) + keep `IBM Plex Mono`
  (400, 500) for FHIR ids.
- `--font-sans: "Mukta Malar", ui-sans-serif, system-ui, sans-serif;`
  `--font-display: "DM Serif Display", ui-serif, Georgia, serif;`
- DM Serif Display has **only weight 400**: remove `font-semibold` / `font-bold` from `font-display` headings so the
  browser doesn't fake-bold them.
- Body text ≥ 16 px; table body ≥ 16 px; secondary text ≥ 14 px.

## Task E — Clinic app shell

Create `src/components/app-shell.tsx` and use it on **both** routes (and the not-found/error screens), replacing
each page's own top header block.

1. **Top bar** (`bg-primary`, `text-primary-foreground`), content constrained to the page width:
   - Left: kolam mark (34 px) + wordmark **"Phoenix"** in the display font, linking to `/`.
   - Beside it: **"Swasthya Clinic · Pondicherry"** (muted cream `#F3E3CF`, ≥ 4.5:1 on maroon).
   - Nav: **Queue**, **Patients**, **Appointments**. Only Patients is live (links to `/`, `aria-current="page"` on
     `/` and `/patient/*`; styled as a cream pill with maroon text). Queue and Appointments render as **non-link**
     items with `aria-disabled="true"` and a small "Soon" tag — not clickable, not focusable.
   - Role switcher: a two-option segmented control, **"Dr. Anu Darshini"** / **"Front desk"**, real `<button>`s with
     `aria-pressed`. Selected = turmeric fill (`#E9B44C`) with kohl text. It changes nothing yet; remember the choice
     in `localStorage` key `phoenix.role` (wrap every read/write in try/catch; default Doctor; read it in an effect so
     SSR and the first client render match).
   - Wraps cleanly at phone width (nav and switcher drop to a second row); every control ≥ 44 px tall.
2. **Kolam strip** directly under the bar: a 22 px-tall inline SVG `<pattern>` on the cream ground — rotated
   rounded squares (16 px, rx 5, 1.3 px maroon stroke at 55% opacity) with a 1.8 px maroon dot in each, repeating
   every 28 px. `aria-hidden="true"`.
3. Content area keeps the existing `max-w-6xl` container.

**Accept when** both routes, not-found and error screens show the shell; the role choice survives a reload; no
hydration warnings in the browser console; nothing scrolls sideways at 375 px wide.

## Task F — Touch-ups on existing screens

- Patient list: row actions (Edit, chevron) ≥ 44 px targets; FHIR id stays mono but muted.
- Patient page: the patient header uses the display font for the name; vital cards keep their layout and pick up
  the tokens; an out-of-range vital (if the page already flags any) uses a maroon outline, not red.
- Medication status chips keep distinct lightness (active vs completed vs on-hold).

## Out of scope

Queue, appointments, token screen, vitals entry, MedGemma panel, Tamil text, renaming the Lovable project (Bala does
that in Lovable settings).

## Verification

- `test`, `tsc`, `build` pass; lint ≤ baseline (CLAUDE.md §6).
- **Contrast:** write a throwaway Node script (no packages; WCAG relative-luminance formula) that prints the ratio for
  every text/background pair used — foreground, muted-foreground, primary-foreground, secondary-foreground,
  accent-foreground, signal-foreground on their backgrounds; cream `#F3E3CF` on primary. Paste the table in the report;
  all body-text pairs ≥ 4.5:1. Don't commit the script.
- Ask Bala for a short visual pass at `:8080` (desktop and phone width via the browser's device toolbar), with a
  numbered checklist like Spec 01's.

---

## Codio report

Codio, CT110, 2026-11-19. Branch `stage1c-phoenix-brand`, branched from `github/stage1c-phoenix-brand` and then
merged with `github/main` (`ee7aba7`, which contains the `stage1-foundations` merge). One commit per task,
`stage1c(A)`…`stage1c(F)`. No packages were installed.

### Checks

| Check | Result |
|---|---|
| `bun run test` | 6 files, 37 tests pass |
| `tsc --noEmit` | clean |
| `bun run build` | succeeds |
| `bun run lint` | 53 errors / 6 warnings (baseline before this spec: 60 / 6). Every line I added or changed is prettier-clean; I didn't reformat other lines |

### Task A — problems vs social findings

- `ConditionRow` now carries `code`, the SNOMED CT code from `Condition.code` (only a coding whose system is
  `http://snomed.info/sct` counts).
- `groupConditionRows` returns `{ problems, findings }`. A row goes to findings only if its code is in
  `SOCIAL_FINDING_CODES`, a `Set` in `src/lib/clinical.ts` with the display text beside each code. Everything else,
  including rows with no code, goes to problems. I removed `semanticTag`; nothing uses it now.
- Visible group labels: **Problems (n)** and **Social & other findings (n)**.
- Tests: a social code goes to findings; Prediabetes `714628002` and BMI 30+ `162864005` go to problems; a row
  without a code goes to problems; the SNOMED code is read from a multi-coding `Condition.code`.

Every distinct finding/situation code on the tenant, from all 267 Conditions read through `/api/fhir`:

| Code | Display | Count | Patients | Group |
|---|---|---|---|---|
| 314529007 | Medication review due (situation) | 43 | 10 | social/admin |
| 160903007 | Full-time employment (finding) | 19 | 8 | social/admin |
| 73595000 | Stress (finding) | 18 | 7 | social/admin |
| 160904001 | Part-time employment (finding) | 13 | 6 | social/admin |
| 423315002 | Limited social contact (finding) | 9 | 6 | social/admin |
| 422650009 | Social isolation (finding) | 9 | 6 | social/admin |
| 714628002 | Prediabetes (finding) | 6 | 6 | **problem** |
| 162864005 | Body mass index 30+ - obesity (finding) | 5 | 5 | **problem** |
| 473461003 | Educated to high school level (finding) | 4 | 4 | social/admin |
| 741062008 | Not in labor force (finding) | 4 | 3 | social/admin |
| 424393004 | Reports of violence in the environment (finding) | 4 | 4 | social/admin |
| 224299000 | Received higher education (finding) | 4 | 4 | social/admin |
| 274531002 | Abnormal findings diagnostic imaging heart+coronary circulat (finding) | 3 | 3 | **problem** |
| 706893006 | Victim of intimate partner abuse (finding) | 3 | 3 | social/admin |
| 72892002 | Normal pregnancy (finding) | 3 | 1 | **problem** |
| 160968000 | Risk activity involvement (finding) | 3 | 2 | **problem** (open question) |
| 73438004 | Unemployed (finding) | 2 | 2 | social/admin |
| 266948004 | Has a criminal record (finding) | 2 | 2 | social/admin |
| 105531004 | Housing unsatisfactory (finding) | 2 | 2 | social/admin |
| 713458007 | Lack of access to transportation (finding) | 1 | 1 | social/admin |
| 266934004 | Transport problem (finding) | 1 | 1 | social/admin |
| 10939881000119105 | Unhealthy alcohol drinking behavior (finding) | 1 | 1 | **problem** (open question) |
| 183996000 | Sterilization requested (situation) | 1 | 1 | **problem** (open question) |
| 161744009 | Past pregnancy history of miscarriage (situation) | 1 | 1 | **problem** |
| 1121000119107 | Chronic neck pain (finding) | 1 | 1 | **problem** |
| 82423001 | Chronic pain (finding) | 1 | 1 | **problem** |
| 267020005 | History of tubal ligation (situation) | 1 | 1 | **problem** |
| 278588009 | Fractured dental filling (finding) | 1 | 1 | **problem** |
| 278602001 | Loose dental filling (finding) | 1 | 1 | **problem** |
| 1187604002 | Serving in military service (finding) | 1 | 1 | social/admin (open question) |
| 278598003 | Leaking dental filling (finding) | 1 | 1 | **problem** |
| 315268008 | Suspected prostate cancer (situation) | 1 | 1 | **problem** |

I also added `446654005` *Refugee (person)*, the Synthea refugee code. It isn't on the tenant, but the spec
names refugee status as social.

**Open questions (each defaulted as noted):**
1. *Serving in military service*: I filed it as social because it is employment status. Say if you want it as a problem.
2. *Unhealthy alcohol drinking behavior*: problem. It is social history, but clinically relevant.
3. *Risk activity involvement*: problem. The term is vague.
4. *Sterilization requested*: problem. It is closer to an administrative request, but it matters for a gynaecology visit.

**Accept: verified.** I grouped Eliseo's real active conditions with the new code:
- Problems: Abnormal findings diagnostic imaging heart+coronary, Ischemic heart disease, BMI 30+ obesity, Anemia,
  Prediabetes.
- Social & other findings: Full-time employment, Medication review due, Stress, Social isolation, Transport problem,
  Educated to high school level, Lack of access to transportation.

### Task B — Save disabled after a version conflict

`PatientForm` disables **Save** while `isVersionConflict(mutation.error)` is true, and `onSubmit` returns early, so
Enter can't submit either. **Reload** already remounts the form with the freshly fetched patient (from Stage 1). That
resets the mutation, so Save is enabled again with the new data. **Accept:** needs a browser. It is step 6 of the
visual pass below.

### Task C — Identity

- Root `head()`: title `Phoenix · Swasthya Clinic`, the new description, matching `og:*`. I removed
  `twitter:site @Lovable`.
- `/` sets `Patients · Phoenix`. `/patient/$id` sets `Patient · Phoenix` in `head()` for SSR and while loading, and an
  effect sets `document.title` to `<name> · Phoenix` once the patient loads.
  **Deviation (approach):** the patient is fetched client-side with no route loader. `head()` can't see it, and adding
  a loader would block navigation, which would hurt perceived speed. React only rewrites `<title>` when the route's
  title string changes, so the effect's title stays until you navigate away.
- `public/favicon.svg` is the spec's kolam mark, verbatim. It is linked with `type="image/svg+xml"` before the `.ico`,
  and it serves as `200 image/svg+xml`.
- `/` heading **Patients** with the new subline. I removed the eyebrow.

### Task D — Tokens and type

- `:root` uses the spec's hex values. The spec allows hex, so I updated the "MUST be oklch" comment in `styles.css`.
  `--sidebar-*` mirror the matching tokens. `--radius: 0.875rem`. New `--shadow-card`.
- I removed `--gradient-ledger` together with the `bg-ledger` utility. The shell replaced its only uses.
- Fonts: DM Serif Display, Mukta Malar 400–700 and IBM Plex Mono 400/500, set in `--font-sans` / `--font-display`.
  I removed `font-semibold` from every `font-display` heading.
- Sizes: all three tables are `text-base` (16 px), set by a className on `<Table>`; `ui/table.tsx` is untouched.
  Every `text-xs` in app components is now `text-sm` (14 px). The `eyebrow` utility went from 0.72 rem to 0.875 rem,
  with tracking reduced to 0.08em so it doesn't get too wide.

**Contrast** (throwaway Node script, WCAG relative luminance, not committed):

| Text | on | Ratio |
|---|---|---|
| foreground `#2A1A17` | background `#FBF5EA` | 15.38:1 |
| foreground `#2A1A17` | card `#FFFDF8` | 16.41:1 |
| foreground `#2A1A17` | muted `#F3EADB` | 13.99:1 |
| muted-foreground `#6B5650` | background `#FBF5EA` | 6.30:1 |
| muted-foreground `#6B5650` | card `#FFFDF8` | 6.72:1 |
| muted-foreground `#6B5650` | muted `#F3EADB` | 5.73:1 |
| muted-foreground `#6B5650` | accent `#E8D2BE` (hover/selected row) | 4.69:1 |
| primary-foreground `#FFFFFF` | primary `#7A1F2B` | 10.20:1 |
| secondary-foreground `#5C3D00` | secondary `#F6E3B4` | 7.80:1 |
| accent-foreground `#4A2A1E` | accent `#E8D2BE` | 8.77:1 |
| signal-foreground `#3D2800` | signal `#E9B44C` | 7.39:1 |
| kohl `#2A1A17` (selected role) | signal `#E9B44C` | 8.82:1 |
| shell cream `#F3E3CF` | primary `#7A1F2B` | 8.11:1 |
| primary `#7A1F2B` (Patients pill) | cream `#FBF5EA` | 9.40:1 |
| primary `#7A1F2B` | card `#FFFDF8` | 10.04:1 |
| destructive `#B42318` | card / background | 6.47:1 / 6.06:1 |

All pairs are ≥ 4.5:1. Chart lightness: chart-1 (systolic) has luminance 0.053 and chart-2 (diastolic) 0.306, a 3.46:1
contrast between them.

### Task E — Clinic app shell

`src/components/app-shell.tsx` wraps `/`, `/patient/$id` (including its not-found state), and the root not-found and
error screens.
- **Top bar:** maroon `max-w-6xl` bar with the kolam mark (34 px, no background rect, `aria-hidden`) and the
  **Phoenix** wordmark linking to `/`. Beside it, *Swasthya Clinic · Pondicherry* in `#F3E3CF`.
- **Nav:** a `<nav aria-label="Main">` list. Queue and Appointments are `<span aria-disabled="true">` with a "Soon"
  tag, so they are not links and can't be focused. **Patients** is a cream pill with maroon text and
  `aria-current="page"` on `/` and `/patient/*`.
- **Role switcher:** `role="group"` with two `<button aria-pressed>`. Selected = turmeric fill with kohl text. The choice
  is stored in `localStorage["phoenix.role"]`, with every access in try/catch. It defaults to Doctor and reads the
  stored value in an effect, so SSR and the first client render match.
- **Sizes and wrapping:** every control is `min-h-11` (44 px). The row is `flex-wrap`; nav and switcher sit on the
  right from `lg` up and drop below the brand on smaller screens.
- **Kolam strip:** 22 px inline SVG `<pattern>` with a 28 px repeat. Each repeat is a 16 px square, rx 5, rotated
  45°, with a 1.3 px stroke at 55% `--primary`, and an r 1.8 dot. It is `aria-hidden`.
- Note: TanStack `Link` forces `aria-current="page"` whenever it counts as active. I set the Patients link to exact
  matching, so `Link` marks `/` itself, and the component adds `aria-current` on `/patient/*`. Checked in SSR HTML:
  `/` and `/patient/<id>` have `aria-current` on Patients. `/nope` (404) renders the shell with no `aria-current`.
  The wordmark also gets `aria-current` on `/`, which is accurate because it links to the current page.

**Accept:** I checked the SSR markup with curl. Hydration warnings, reload persistence and 375 px overflow need a
browser; they are steps 1–4 below.

### Task F — Touch-ups

- **Patient list:** Edit is `h-11`. The chevron is now a 44 × 44 link to the patient. It is `tabIndex=-1` and
  `aria-hidden` because the name link already serves keyboard and screen-reader users. The loading skeleton matches
  the new action width. The FHIR id stays mono and muted.
- **Patient page:** the name was already in the display font; it now has no fake bold. Vital cards pick up the
  tokens.
- **Out-of-range vitals:** the page flags none today, so there was nothing to restyle.
- **Medication chips:**
  - **Deviation:** I changed the colours to meet the spec's "distinct lightness" requirement. Before, on-hold (`signal/15`
    ≈ `#FCF2DE`) and completed (`#F3EADB`) were almost the same lightness.
  - Now active = maroon fill / white text (luminance 0.053), on-hold = turmeric fill / `signal-foreground` (0.505),
    completed and the rest = muted (0.830). Text contrast is 10.2 and 7.39:1.

### Not verified on CT110

CT110 has no browser, so these are left for the visual pass:
- no hydration warnings
- role choice surviving a reload
- no sideways scroll at 375 px
- Save disabled after a conflict

At 375 px I expect the bar to take three rows: brand + clinic name, then nav, then the role switcher. Nav and switcher
together are wider than 343 px. Tell me if you want it tighter.

### Visual pass for Bala (`http://192.168.0.110:8080`, DevTools open on Console)

1. Load `/`. The maroon bar shows the kolam mark, **Phoenix** and *Swasthya Clinic · Pondicherry*, with the kolam strip
   below. The tab title is *Patients · Phoenix* and the favicon is the kolam. The console has no hydration warnings.
2. Click **Front desk** and reload. Front desk is still selected (turmeric) and there are no hydration warnings. Switch
   back to Doctor.
3. Tab through the bar. Focus moves Phoenix → Patients → role buttons. Queue and Appointments are skipped, and clicking
   them does nothing.
4. In the device toolbar at 375 px: no sideways scroll on `/` or on a patient page. The bar wraps cleanly and every
   button is easy to tap.
5. Open **Eliseo**. The tab title becomes *Eliseo … · Phoenix*. Problems lists Prediabetes and BMI 30+ obesity with his
   disorders. **Social & other findings** (collapsed) holds employment, stress, isolation, transport and education.
6. Conflict check: on `/`, create **New patient** `ZZTest-Conflict`. Open its **Edit** in tab A and in tab B. Save a
   change in tab B, then press Save in tab A. You should see the "changed elsewhere" message, and Save stays disabled
   (Enter does nothing). Click **Reload**: the form shows tab B's data and Save works again. Tell me when you're done
   and I'll delete `ZZTest-Conflict`.
7. Look at the medication status chips on a patient with history (Show history). Active (maroon), on-hold (turmeric)
   and completed (light) are easy to tell apart.
8. Visit `/nope`. The 404 page sits inside the shell, and Patients is not highlighted.
9. General look: cream ground, DM Serif headings (not bold), Mukta Malar body text, 16 px tables.

### Proposed scar-tissue entry

```
## 2026-11-19 [phoenix] TanStack Router `Link` forces aria-current="page" when it counts itself active
**Context**: Spec 01c nav needed aria-current on the Patients link for `/` and `/patient/*` only.
**Pain**: `Link` writes `aria-current="page"` (and `data-status`) over your own props whenever its activeOptions
match, and fuzzy matching on `to="/"` doesn't follow your route semantics (404 paths, sibling routes). Passing
`aria-current` yourself is ignored while the link is active.
**Resolution**: Use `activeOptions={{ exact: true, includeSearch: false }}` so the link only self-activates on the
exact path, compute the wider "section active" state from `useLocation` yourself, and pass `aria-current` only when
`Link` is inactive. Check the SSR HTML with curl on each route, including a 404 path.
**Applies to**: phoenix, global (TanStack Router)
```
