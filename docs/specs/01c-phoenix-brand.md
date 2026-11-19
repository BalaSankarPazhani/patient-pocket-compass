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

_To be filled in by Codio._
