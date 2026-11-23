# Roadmap

Plan to the Medblocks FHIR challenge: demo-ready **Nov 25 (T-7)**, video **Dec 1**, submit **Dec 2 (ET)**, demo
**Dec 3, 20:30 IST**. Updated 2026-11-20.

## Where we are

| Stage | What | Version | Status |
|---|---|---|---|
| 0 | Weeks 1–2 stock app (Lovable): registry, search, create/edit, details page | 0.1.0 | ✅ live Nov 18 |
| 1 | Foundations: active filters, safe edit (`If-Match`), lean list, caching, prefetch | 0.2.0 | ✅ live Nov 19 |
| 1c | Phoenix brand, clinic shell, problems vs findings | 0.3.0 | ✅ live Nov 19 |
| 2 | Clinic seed, appointments, check-in, queue home, photos | 0.4.0 | ✅ live Nov 19 |
| 2b | Demo cast (10 Pondicherry patients), Indian names, demo day | 0.5.0 | ✅ live Nov 19 |
| 3 | Vitals entry (one transaction), honest charts, clinic clock, sorted list | 0.6.0 | ✅ |
| 4 | Doctor's view: today vs last visit, labs panel (HbA1c, eGFR trends), compact problems/meds, finish-visit note, correct vitals | 0.7.0 | ✅ |
| 5 | Front-desk loop: no duplicates, checkout, follow-up, A5 Rx slip, payment setting (off by default), dictation | 0.8.0 | ✅ |
| 6 | Prescribing: medicine catalogue, structured dosage, reminder actions, investigations, send out and recall | 0.9.0 | ✅ |
| **7** | **Front desk and patient-facing: swimlanes, Show to patient / counter screen, letterhead and hours (Part 1); payment QR and images (2); patient photo (3); dictating medicines (4)** | 0.10.0 | 📝 Parts 1–4 in review |
| **8** | **Login and roles the server enforces (Part 1); slip openings audited, prescriptions signed (Provenance + server HMAC), the signature image restricted (2); public verification `/verify` (3)** | 0.11.0 | 📝 Parts 1–3 in review |
| **9** | **Practice dashboard (doctor): visits, waits, busy hours, diagnoses, follow-ups, money by setting; 60-day demo history** | — | 📝 in review |
| **10** | **Records from other facilities only with the patient's consent: simulated network, server enforcement, Swasthya's register (Part 1); ABHA, demo OTP, consent screen (2); the doctor's shared panel, withdrawal, expiry, audit (3)** | 0.15.0 | 📝 in review |
| H | Hardening: accessibility pass, performance audit on the live app, empty/error states, tenant clean, docs final | 1.0.0 | ⏳ Nov 28–30 |
| V | Demo video (≈3 min, one clinic evening), README final, submission | — | ⏳ Dec 1–2 |

**Covered:** 5 of 11 planned steps on day 2 of 15. All nine challenge requirements (CH-1…9) are done; 8 of 12
clinic requirements are done (CL-1…8).

## Judging criteria → where the points come from

| Criterion | Earned so far | Still to win |
|---|---|---|
| Basic requirements | All of Weeks 1–2, active filters | — keep from regressing |
| Performant FHIR | 1-request queue, 4 parallel details calls, `_elements`, caching, prefetch, optimistic updates | 1-request vitals save (3), live perf audit (H) |
| Deployed and accessible | Lovable live, no homelab dependency | MedGemma must degrade gracefully (6) |
| Visual design + UX | Brand, shell, tiles, phone layouts | Honest charts (3), doctor's view (4), TV screen (5) |
| Business use case | Clinic workflow, local cast, Indian names | Vitals at the desk (3), clinical nudges (4/6), the video |

## What we've uncovered along the way

**About the FHIR server and data**
- HAPI answers a stale `If-Match` with **409**, not the spec's 412.
- `_elements` on searches that return several resource types must be **type-qualified** (`Patient.name`), or the
  main resources come back trimmed — and could be saved back partial.
- The server echoes timestamps as **+05:30**; compare instants, never strings.
- Each account has a **tenant segment** in the base URL — a secret in practice.
- Synthea data has **no temperature or SpO₂** readings, **only doctors** (no nurses), and **no** PractitionerRole,
  Appointment, Schedule or Slot. Its patients are US records.
- SNOMED "finding" includes clinically important problems (**Prediabetes**, obesity) — grouping by semantic tag
  hides them.

**About the domain**
- Tamil Nadu / Kerala names: **initials, often no family name** → `name.text`, optional family.
- Indian clinics commonly record **temperature in °F**; **Asian BMI cut-offs** (≥ 23 overweight, ≥ 25 obese).
- Auto-scaled charts make trivial changes look alarming — clinical charts need fixed ranges and normal bands.
- A visible **clinic clock** matters when the audience is in another time zone.

**About the judging and the cohort**
- Code isn't reviewed; **perceived speed and the network tab** are. A **demo video** is part of the submission.
- Most of the cohort is building patient-facing apps; a clinic-operations EHR stands apart.

**About the toolchain**
- Lovable deploys only `main` and only after **Publish**; GitHub must be the source of truth.
- A fresh LXC needs its **git identity** set before merges; template caches can hold **arm64** images.
- Vite dev's first-import reload wipes in-memory caches mid-test; headless full-page screenshots leave lazy images
  blank; TanStack `Link` forces `aria-current`.
- Claude Code's auto mode refuses to edit agent-rules files or seeded data without explicit approval — good, and
  the spec must pre-authorise what it intends.
- Supply chain is a live risk (TanStack worm in May, Microsoft `agent-framework` hijack in Nov): throwaway dev box,
  deploy keys, lockfile-only installs.

**Gaps we have chosen to carry** (see security.md): shared demo passwords and no per-user accounts, shared
dev/prod tenant, no audit trail of ordinary writes (slip openings and signatures are recorded since Stage 8), a
clinic-secret signature rather than a legally recognised one. (No authentication and the open proxy were closed in
Stage 8.)

## Backlog (not scheduled)

Tamil localisation (font ready); blood glucose at the desk; household linking (`RelatedPerson`) and a master
patient index for shared mobiles/emails; waiting-room token screen (TV); lab ordering;
SMS/WhatsApp token updates; offline-tolerant front desk; separate dev tenant; SMART on FHIR login; `AuditEvent` /
`Provenance` on every write; an audit-log screen over the slip AuditEvents; **referral letter / medical history
summary** written by the doctor from past visits — the proper way to hand over older records (the front desk
reprints only the latest prescription); **Aadhaar eSign or a DSC** (digital signature certificate, IT Act) with the
doctor's own key instead of the clinic's HMAC; a QR code on the slip for `/verify` (needs a library).

**After the challenge — real ABDM:** register as an HIU/HIP with ABDM, verify ABHAs through ABDM and the patient's
own OTP, consent requests approved in the patient's consent manager (signed consent artefacts instead of a
counter-captured `Consent`), encrypted health-information exchange instead of the shared tenant; per-visit
(care-context) selection; sharing Swasthya's own records **out** to other facilities and to the patient's PHR app.
Emergency ("break-glass") access is not part of ABDM and stays out.
