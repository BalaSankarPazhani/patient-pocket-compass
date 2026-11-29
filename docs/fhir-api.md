# FHIR API usage

All browser calls go to `/api/fhir/<path>` (the proxy), which forwards to `FHIR_BASE_URL/<path>` with
`Authorization: Bearer <FHIR_AUTH_TOKEN>`. Server: HAPI FHIR 8.8.1, FHIR 4.0.1, per-account tenant on the Medblocks
challenge server.

**Content types and compression** (D-038): the browser sends `Accept: application/fhir+json` and the proxy asks HAPI
for the same, but answers the browser with `Content-Type: application/json; charset=utf-8` (same FHIR JSON body), so
the host's edge gzips it; `application/fhir+json` went out uncompressed. The proxy never sets or forwards
`Content-Encoding`. Server → HAPI: `fetch()` sends `Accept-Encoding: gzip` and decodes, so the sizes quoted below as
"gzipped" are what the browser transfers. Raw `Binary` images keep their image type.

Since Stage 8 the proxy forwards only for a signed-in session (401 otherwise; 503 when sign-in isn't configured),
needs a same-site `Origin` on POST/PUT/DELETE (403), refuses top-level DELETE (405), `_history` and any write of
`Provenance` or `AuditEvent` (403), and applies the front desk's allow-list to every request and every transaction
or batch entry, filtering its responses (architecture.md §4, `src/lib/access-policy.ts`). Every request below marked
**doctor** is refused (403) for the front desk, which never sends it.

### Server endpoints (not FHIR)

| Endpoint | Who | Does |
|---|---|---|
| `GET /api/login-info` | anyone | The clinic's name, tagline and city (read with the server token: `PractitionerRole?identifier=…anu-darshini-doctor&_include=PractitionerRole:organization`, cached 5 min per isolate), whether sign-in is configured, and the demo accounts (`demoAccounts`: name, title, username, password) only with `DEMO_SHOW_PASSWORDS=true` |
| `POST /api/session` `{username, password}` | anyone, same `Origin` | The account decides the role (a `role` field is ignored). Sets the `phoenix_session` cookie (one `Set-Cookie`; with `DEMO_CLOCK_START` the session continues the demo clock of the browser's earlier session or signed-out cookie when it is for today) and answers `{role, name}`; an unknown username and a wrong password both wait 500 ms and answer the same 401 "Wrong username or password" |
| `GET /api/session` | signed in | `{role, name, exp}`, or 401 |
| `DELETE /api/session` | same `Origin` | Sign out, one `Set-Cookie`: clears the cookie, or with `DEMO_CLOCK_START` replaces it with a signed-out cookie holding only the demo clock's anchor (no role: not signed in, D-048a) |
| `GET /api/slip/{encounterId}[?print=1]` | signed in | One server batch: the visit-record searches (below) + `Provenance?target=Encounter/{id}&_sort=-recorded&_count=1` + `Practitioner?identifier=…|anu-darshini` + `PractitionerRole?identifier=…&_include=PractitionerRole:organization` (+ with `print=1`, `AuditEvent?entity=Encounter/{id}&type=110106&date=lt<now>&_summary=count`), cut to what the slip shows, with the signature block (the image as a `data:` URL only when the signature matches; then one more `GET Binary/{id}`). 404 no such visit, 409 not finished, 403 for the front desk unless it is the patient's latest finished visit (`Encounter?patient={id}&status=finished&_sort=-date&_count=1&_elements=id`). With `print=1` it also writes the opening's AuditEvent (below) and, after the first, returns the reprint label |
| `POST /api/sign/{encounterId}` | doctor, same `Origin` | Loads the visit (same batch), computes the HMAC, and `PUT Provenance/rx-{code}` (below) unless the latest Provenance already matches (returns its code; 200) — 201 when written; `GET Provenance/rx-{code}` first, a different signature under that id extends the code by two characters. 503 without `SIGNING_SECRET`, 403 for the front desk |
| `POST /api/network/discover` `{abha, patientId?}` | signed in, same `Origin` | The simulated network (spec 10 A, D-045): finds the ABHA in `src/data/network.json` and, if found, one server batch — `Patient/{network id}?_elements=name,gender,birthDate`, `_summary=count` of `Encounter`, `Condition`, `MedicationRequest`, `Observation?category=laboratory`, `Immunization`, `AllergyIntolerance` (`patient=`), and the first and latest `Encounter` (`_sort=date` / `-date`, `_count=1`, `_elements=period`) → `{profile: {facility, name (initial + family), birthYear, gender, counts, from, to}}`, else 404 "No records found for this ABHA". Never sooner than 300 ms. Writes an AuditEvent (below) |
| `POST /api/network/otp` `{action: "start", patientId}` | signed in, same `Origin` | Reads the local Patient; its saved ABHA must be in the network. Returns `{challenge, code, expiresAt}` — the code is for the patient view only. `{action: "verify", challenge, code}`: counts wrong tries (`AuditEvent?subtype=…/audit\|otp&entity-name=<challenge id>&outcome=4&_summary=count`, `Cache-Control: no-cache`), writes the try's AuditEvent, → `{proof, changes}` (after the right code: each detail copying would change, old → new, from one read of the local and the network Patient; spec 12 A2) / 400 (`triesLeft`) / 410 expired / 429 after 3 |
| `POST /api/network/not-this-person` `{patientId}` | signed in, same `Origin` | AuditEvent only |
| `POST /api/consent` `{patientId, proof?, choice}` or `{patientId, declined: true}` | signed in, same `Origin` | Declined: AuditEvent only. Agreed: reads the clinic Organization (`Organization?identifier=…\|swasthya-clinic`) and the network Patient, then ONE transaction — `POST RelatedPerson` (guardian), `POST Consent`, `PUT Patient/{id}` with `If-Match` (link + ticked details), `POST AuditEvent` → 201 `{consentId, until}`. Without `proof` only for an already linked patient |
| `GET /api/consent?patient={id}` | signed in | One batch: `Patient/{id}`, `Consent?patient=Patient/{id}&_sort=-date&_count=10` → `{linked, consent: {id, inForce, status, until, classes}}`. Asked only for a linked patient (the desk) |
| `POST /api/consent/{id}/withdraw` | signed in, same `Origin` | `GET Consent/{id}`, `PUT` with `If-Match`: `status` inactive, `provision.period.end` now; AuditEvent |
| `GET /api/shared/{patientId}` | doctor | One batch (`Patient/{id}` + the Consents), then — only if a Consent is in force (active, for treatment, before its end, and started or starting later the same clinic day) — ONE batch of the permitted searches for the linked network patient, each with `_elements` and the data period: `Encounter?…&date=ge`, `Condition?…&_sort=-recorded-date`, `MedicationRequest?…&authoredon=ge&_include=MedicationRequest:medication` (a referenced medicine's name; unresolved rows left out), `Observation?…&category=laboratory&date=ge`, `AllergyIntolerance?…`, `Immunization?…&date=ge`; denied codes and records before the period dropped on the server; AuditEvent (purpose TREAT). → `{state: "active", facility, until, groups[]}` or `{state: "ended", endedOn}` / `{state: "none"}` |
| `GET /api/verify?code=` | anyone | `GET Provenance/rx-{code}` (404/410 → unknown), then the visit batch to recompute the HMAC: `{result: "valid", issued, doctor, clinic, patient (initials), medicines (count)}`, `{result: "changed"}` or `{result: "unknown"}` — no sooner than 300 ms |

## 1. Identifier and tag systems (owned by Phoenix)

| System | Used on | Values |
|---|---|---|
| `https://phoenix-clinic.lovable.app/id` | Organization, Location, Practitioner, PractitionerRole | `swasthya-clinic`, `swasthya-opd`, `anu-darshini`, `sheikh-rahman`, `anu-darshini-doctor`, `sheikh-rahman-frontdesk` |
| `https://phoenix-clinic.lovable.app/id` | Demo cast records (seed only) | `<MRN>/condition/<snomed>`, `<MRN>/medication/<slug>`, `<MRN>/lab/<loinc>/<date>`, `<MRN>/smoking`, `<MRN>/visit/<date>` (Encounter), `<MRN>/vitals/<date>/<loinc>` |
| `https://phoenix-clinic.lovable.app/token` | Appointment.identifier | `YYYY-MM-DD/N` (clinic-local day; N shown as the token) |
| `https://phoenix-clinic.lovable.app/mrn` | Patient.identifier (clinic demo patients) | `SWC-0101` … `SWC-0110` (cast), `SWC-0111` on (history patients), `SWC-0901` Clarinda O'Connell, `SWC-0902` Ezekiel Walter (local records, spec 10 B) |
| `https://phoenix-clinic.lovable.app/id/abha-demo` | Patient.identifier | A demo ABHA address (`firstname.lastname@sbx`) or number (`91-0000-XXXX-XXXX`); never the real ABDM system |
| `https://phoenix-clinic.lovable.app/id` | Consent.identifier (seed only) | `consent/<MRN>/seed` (Clarinda's seeded consent) |
| `https://phoenix-clinic.lovable.app/audit` | AuditEvent.subtype (type `audit-event-type|rest`) | `discover` — and the consent steps (spec 10) |
| `https://phoenix-clinic.lovable.app/id/registration` | Practitioner.identifier (Dr. Anu), `type.text` "Medical council registration" | `DEMO-0001` (demo) |
| `https://phoenix-clinic.lovable.app/tag` | meta.tag | `demo` (demo-day visits and today's vitals), `demo-cast` (clinic demo patients and all their records), `demo-history` (the 60-day history for the dashboard: generated patients and every visit record, including the cast's past visits) |

### Extensions (base `https://phoenix-clinic.lovable.app/StructureDefinition/`)

| Extension | On | Value |
|---|---|---|
| `birthdate-estimated` | `Patient._birthDate` (the birthDate element) | `valueBoolean: true` when only the age was known ("Age only"); `birthDate` is then the year, e.g. `"1951"` |
| `payment-recording` | the clinic `Organization` | `valueCode`: `off` (default; also when absent) · `paid-flag` · `amounts` |
| `default-fee` | the clinic `Organization` | `valueMoney` `{value, currency: INR}`; prefilled at checkout in amounts mode |
| `invoice-encounter` | `Invoice` | `valueReference` → the visit's Encounter (R4 Invoice has no encounter element) |
| `signature` | Dr. Anu's `Practitioner` | `valueAttachment` `{contentType: image/png, url: "Binary/<id>", title: "Signature", creation}`; the Binary is **restricted** (below) |
| `payment-qr` | the clinic `Organization` | `valueAttachment` `{contentType: image/png, url: "Binary/<id>", title, creation}`; `creation` is shown as "QR last changed" |
| `letterhead-banner` | the clinic `Organization` | `valueAttachment` `{contentType: image/webp, url: "Binary/<id>", title, creation}`; printed instead of the text letterhead |
| `tagline` | the clinic `Organization` | `valueString`, ≤ 60 characters, printed under the clinic's name (FHIR has no element for it) |
| `recall` | `Encounter` while `onleave` (sent out) | complex: `recall-at` (`valueDateTime`, clinic offset) and `recall-reason` (`valueString`, e.g. "Nebulisation", "Test: NS1 rapid test"). Removed when the patient is called back in |

### Clinic identity (letterhead and hours, spec 07 D)

Standard elements first. **Organization**: `name`; `alias[0]` (short name); `address[0]` (`line`, `city`,
`postalCode`, `state`, `country` IN, `use` work); `telecom` phone and email (`use` work), website `{system: url,
rank: 1}`, up to four social links `{system: url, rank: 2…}` — https only, full URLs ≤ 200 characters, the platform
recognised from the host (`clinic-settings.ts`). **Practitioner** (Dr. Anu): `qualification[].code.text` in printed
order ("MBBS", "MD (General Medicine)"); the registration identifier above. **Location** (OPD): `hoursOfOperation`,
one entry per distinct session with the days that share it (`daysOfWeek` `mon`…`sun`, `openingTime`/`closingTime`
`HH:MM:SS`); `availabilityExceptions` free text ("Closed on public holidays"). A Location without
`hoursOfOperation` falls back to the built-in sessions (09:00–13:00, 17:00–20:00, every day).

### Patient photo (spec 07 E)

`Patient.photo[0]` `{contentType: image/webp, url: "Binary/<id>", title: "Photo taken with consent, 20 Nov 2026",
creation}` for a photo taken in Phoenix; the cast's published photos stay absolute `…/photos/…` URLs and are never
deleted by the app. Displayed as `/api/fhir/Binary/<id>` (raw through the proxy).

### Patient contact details

`telecom`: the mobile as `{system: phone, use: mobile, value: "+91XXXXXXXXXX"}` (10 digits starting 6–9), the
email as `{system: email, value}` stored **lower-cased** (HAPI's `email` search is case-sensitive). Other contact
points (e.g. Synthea's home phones) are kept untouched on edit. Phoenix never treats a shared mobile or email as the
same person.

## 2. Reads

| Screen / use | Request | Notes |
|---|---|---|
| Patients list | `GET Patient?organization.identifier=https://phoenix-clinic.lovable.app/id\|swasthya-clinic&_count=50&_sort=given,_id&_total=accurate&_elements=name,gender,birthDate,photo,identifier,telecom[&name=<q> \| &identifier=<mrn system>\|SWC-0412 \| &phone=%2B91<10 digits>]` | Swasthya's register only (spec 10 C3; the one chained parameter the front desk may use — measured the same ~280 ms as `organization=Organization/<id>`, and needs no clinic lookup first). `SWC-…` (any case, with or without the dash) searches the MRN; 10 digits search the mobile exactly. **The last 4–9 digits** can't be searched on HAPI (tokens match exactly; `_filter`, `:contains` on tokens and full text are off): `GET Patient?organization.identifier=…&_elements=telecom&_count=1000&_sort=_id` (~0.4 s, ~22 kB gzipped for 465 patients), matched in the browser, then `GET Patient?organization.identifier=…&_id=<matches>&_sort=given,_id&_elements=…` — two requests, up to 50 rows, no paging. Paging only via `link[relation=next]` (HAPI's `_offset` links: without `_sort` pages overlap, D-040); `Cache-Control: no-cache` only on a first page within 60 s of a save; deduped by id; results are SUBSETTED and never saved |
| Patient (details, edit) | `GET Patient/{id}` | Full resource; edit uses its `meta.versionId` |
| Vitals | `GET Observation?subject=Patient/{id}&category=vital-signs&code=<LOINC list>&_count=200` | 85354-9 (BP panel; components 8480-6 / 8462-4) also 55284-4, 8867-4, 8310-5, 9279-1, 59408-5 / 2708-6, 8302-2, 29463-7, 39156-5 |
| Active conditions (**doctor**) | `GET Condition?patient={id}&clinical-status=active&_count=200` | History view drops `clinical-status` |
| Active medications (**doctor**) | `GET MedicationRequest?patient={id}&status=active&_include=MedicationRequest:medication&_count=200` | History view drops `status` |
| Queue / day view | `GET Appointment?date=ge<dayStart>&date=lt<nextDayStart>&_include=Appointment:patient&_revinclude=Encounter:appointment&_revinclude:iterate=Observation:encounter&_revinclude:iterate=Appointment:supporting-info&_elements=Patient.name,Patient.gender,Patient.birthDate,Patient.photo&_count=1000` | One request per refresh (15 s). HAPI counts the includes against `_count` and drops what doesn't fit with no `next` link, so the page has room for ~80 visits (~12 entries each; a 40-visit day with full vitals is 460 entries). If the page comes back full, or an included Observation or follow-up points at a missing Encounter, the includes are fetched again with plain searches: `GET Encounter?appointment=<ids>&_sort=_id&_count=1000` and missing Patients by id in parallel, then `GET Observation?encounter=<ids>&category=vital-signs&_sort=_id&_count=1000` and `GET Appointment?supporting-info=Encounter/<id>,…&_sort=_id&_count=1000` in parallel (paged, 100 ids per search). A Patient missing on its own: `GET Patient?_id=a,b,…&_elements=name,gender,birthDate,photo`. `:iterate` adds the Observations recorded on the day's Encounters (the queue's vitals line) and the follow-up Appointments requested on them (entries with `search.mode = include`; checkout and "Follow-ups to book"). `_elements` must be type-qualified, or Appointments and Observations come back trimmed; `_birthDate` (the estimate flag) comes with `birthDate` |
| Clinic profile (shell, Settings, booking hours, checkout, slip letterhead; the references new visits carry) | `GET PractitionerRole?identifier=<system>|anu-darshini-doctor,<system>|sheikh-rahman-frontdesk&_include=PractitionerRole:practitioner&_include=PractitionerRole:location&_include=PractitionerRole:organization` | One request per session (cached 10 min; Settings saves update the cache): the Organization whole (name, letterhead, settings extensions), both Practitioners (told apart by their own identifier `anu-darshini`, `sheikh-rahman`) and the OPD Location (hours). Never created by the app |
| Latest height (vitals form) | `GET Observation?subject=Patient/{id}&category=vital-signs&code=8302-2&_sort=-date&_count=1` | Prefills height when the vitals form opens; used only when in `cm` |
| Labs (**doctor**) | `GET Observation?patient={id}&category=laboratory&_sort=-date&_count=100` | One page (the newest 100 results). Grouped by LOINC in `clinical.ts`; HbA1c 4548-4, fasting glucose 1558-6, creatinine 2160-0 / 38483-4 (Synthea), eGFR 33914-3 / 62238-1 / 98979-8, Hb 718-7, ferritin 2276-4, TSH 3016-3, LDL 18262-6 / 13457-7, ALT 1742-6, vitamin D 1989-3, platelets 777-3 first |
| Allergies (**doctor**) | `GET AllergyIntolerance?patient={id}&clinical-status=active` | Empty → "No known allergies recorded" (never "no allergies") |
| Smoking status (**doctor**) | `GET Observation?patient={id}&code=72166-2&_sort=-date&_count=1` | Current smoker from SNOMED (449868002 …) or text; reminder R8 |
| Latest prescription (**front desk**, patient page) | `GET Encounter?patient={id}&status=finished&_sort=-date&_count=1&_elements=id,appointment,period` | The same question `/api/slip` asks before opening a slip for the desk. **Print latest prescription** shows when that Encounter is the clinic's own (it has an `appointment`); it opens `/visit/{id}/print`. Starts with the page; prefetched on hover |
| Recent visits (**doctor**) | `GET Encounter?patient={id}&_sort=-date&_count=5` | Any facility; ours (`serviceProvider.display` = the clinic's Organization name) shown bold |
| Today's note (**doctor**) | `GET DocumentReference?encounter={encounterId}&type=34108-1` | Only for a finished visit today; after Finish visit the saved note is put in the cache, so no request |
| Duplicate check (new patient) | `GET Patient?given=<first 4 letters>&_count=20&_elements=name,gender,birthDate,photo,telecom`, `GET Patient?phone=+91…`, `GET Patient?email=…` | In parallel, 300 ms after typing stops: the given-name prefix once 3 letters are typed (HAPI's `given` is a case-insensitive prefix match); phone/email only once complete and valid. Each search is cached for 30 s per term. Filtered (sex; birth year ±1, ±2 when either side is an estimate) and ranked in `patient-match.ts` |
| Last visit of the matches | `GET Encounter?patient=<id>,<id>…&_sort=-date&_count=50&_elements=subject,period` | One request for the (up to five) matches; the first Encounter per patient is the latest |
| Visit record (checkout panel, prescription slip, counter) — **server-side**, behind `GET /api/slip/{encounterId}` | `POST /` with the server's token — one `batch` Bundle of seven GETs: `Encounter?_id={id}&_include=Encounter:patient&_include=Encounter:appointment`, `DocumentReference?encounter={id}&type=34108-1`, `Condition?encounter={id}`, `MedicationRequest?encounter={id}`, `Observation?encounter={id}&category=vital-signs`, `Appointment?supporting-info=Encounter/{id}`, `ServiceRequest?encounter={id}` | One request from the browser for a one-shot view (the slip opens in its own tab, cold); the browser never reads the visit's Conditions or MedicationRequests itself. The slip prints the investigations between Diagnosis and ℞ |
| Follow-ups to book / to call (Appointments page) | `GET Appointment?status=proposed&appointment-type=FOLLOWUP&_include=Appointment:patient&_elements=Patient.name,Patient.gender,Patient.birthDate,Patient.photo,Patient.identifier,Patient.telecom&_count=500` | One search for both roles; Appointments come whole (they are PUT back). HAPI counts the included Patients against `_count` and drops what doesn't fit without a `next` link, so the page has room for both; any patient still missing is fetched with `GET Patient?_id=a,b,…&_elements=name,gender,birthDate,photo,identifier,telecom`. The desk's list has one row per patient, led by the newest request (latest `created`). The desk's **Follow-up calls**: overdue first (longest overdue first), then due within 14 days; > 60 days overdue behind "Show older", > 14 days ahead behind "Later". The doctor's **To book**: 14 days either side, collapsed to a summary. Filtered in the browser (`callList` / `toBookList`) |
| A stored image (payment QR, banner, photo; the doctor's signature for the doctor) | `<img src="/api/fhir/Binary/{id}">`; the proxy always asks HAPI for `GET Binary/{id}` as FHIR JSON (since Stage 8, to see `meta.security`) | The proxy decodes `data` and serves the bytes **only** for `image/png`, `image/jpeg`, `image/webp` (else 415), with `nosniff` and `Cache-Control: private, max-age=31536000, immutable` — a Binary is never edited, replacing makes a new id. A restricted Binary: 403 for the front desk, `private, no-store` for the doctor |
| Practice: visits (**doctor**) | `GET Encounter?appointment.date=ge<start>&appointment.date=lt<end>&_elements=status,statusHistory,subject&_count=1000` | Once for the period, once for the period before. Chained on the Appointment's date: never `Encounter?date` (period overlap), never `Appointment?…&_revinclude=Encounter:appointment` (see below). 30 days ≈ 790 visits: 823 KB, 76 KB gzipped |
| Practice: diagnoses (**doctor**) | `GET Condition?category=encounter-diagnosis&recorded-date=ge<prevStart>&recorded-date=lt<end>&_elements=code,recordedDate&_count=1000` | Both periods in one search; counted by SNOMED code, free text by its text. 30-day view ≈ 1,800 Conditions, 2 pages, 1.28 MB / 80 KB gzipped |
| Practice: no-show counts (**doctor**) | `POST /` — a `batch` of four `GET Appointment?date=…&…&_summary=count`: per period, booked appointments whose day came (`appointment-type=ROUTINE,FOLLOWUP&status=fulfilled,noshow,arrived,checked-in`) and no-shows (`status=noshow`) | 2 KB |
| Practice: follow-ups (**doctor**) | `GET Appointment?appointment-type=FOLLOWUP&_elements=status,start,requestedPeriod,reasonCode,participant,cancelationReason&_count=1000` | Every follow-up, any date (proposed ones have none); the participant's display is the name on the overdue list; `cancelationReason` tells Declined from other cancellations. 188 KB / 15 KB gzipped for ~170 |
| Practice: seen before (**doctor**) | `GET Patient?_has:Appointment:patient:date=lt<prevStart>&_elements=id&_count=1000` | Ids only: who counts as returning. 64–157 KB |
| Practice: payments (**doctor**) | `GET Invoice?date=ge<start>&date=lt<end>&status=balanced&_elements=date[,totalGross,note]&_count=1000` | Not sent when payment recording is Off; amounts and method only in "Record amounts" mode. 30 days 498 KB / 29 KB gzipped |
| Collected today | `GET Invoice?date=ge<dayStart>&date=lt<nextDayStart>&status=balanced&_elements=status,totalGross&_count=200` | Only in "Record amounts" mode, front desk only; a checkout adds its amount locally (no refetch) |

The doctor's patient page starts with eight GETs in parallel (Patient, vitals, conditions, medications, labs, allergies,
smoking status, recent visits) plus today's queue query (shared with the queue, usually cached) to find the visit.
The front desk's page sends two (the Patient and its vitals) plus the shared queue query.
Hovering a patient in the list prefetches the eight (the doctor) or the two (the front desk). A FHIR `batch` of the same eight GETs was measured and not
adopted (decisions.md D-021). The "Check during this visit" reminders make no request of their own, and neither
do the same reminders at the top of Finish visit (shared hook over the same query keys). The medicine catalogue
(`src/data/medicines.json`) and the investigation list are local: searching them makes no request.

The **counter screen** (`/counter`) and the full-screen patient view make **no FHIR requests**: staff screens build
a minimal payload (`src/lib/counter.ts`) and pass it in memory or over `BroadcastChannel('phoenix-counter')`.
The front-desk **swimlanes** are a view over the queue request (`groupByLane` in `visits.ts`): no request of their own.

**HAPI drops the first page's includes.** On this server a search with `_revinclude` that needs more than one page
returns its **first page without any included resources** (measured: 7 days at `_count=100` → page 1 100
Appointments and 0 Encounters, page 2 100 and 97); a `_count` large enough for one page is capped at 2000 entries
*including* includes and then truncates the includes without a `next` link. Smaller pages do the same: `_count`
counts matches **and** includes (measured 23 Nov: the follow-up search at `_count=100` returned 58 Appointments and
42 of their 47 Patients, no `next`). Searches that rely on includes must fit
one page (the queue's day does: ≤ 200) or not use includes (the dashboard). `_count` is capped at 1000.

| Register: last visits (spec 12 A6) | `GET Encounter?patient=<the page's 50 ids>&_sort=-date&_count=500&_elements=subject,period` — one per page of the register shown, cached 5 min (~0.6 s, 119 kB before gzip in dev); the desk's **Follow-up due** reuses the Follow-up calls search (`followUpsToBookQuery`, cached) | A row without a date in a full answer shows nothing rather than "—" |

## 3. Writes

| Action | Requests | Resource changes |
|---|---|---|
| Create / edit a patient **with a new photo** | `POST /` — one `transaction`: `POST Binary` (`urn:uuid` placeholder, WebP 480²) + `POST Patient` (or `PUT Patient/{id}` with `ifMatch`) whose `photo[0]` points at it + `DELETE Binary/<old>` only when the photo it replaces was a Phoenix Binary | As below, plus the photo |
| ABHA already registered? (create/edit with a new ABHA, spec 12 0.3) | `GET Patient?identifier=<ABHA system>\|<value>&_elements=name,identifier&_count=5` before saving; the proxy repeats it server-side for every Patient write carrying an ABHA (both forms) | — (a holder other than the patient being saved refuses the save: 422 from the proxy) |
| Create patient | `POST Patient` (the proxy stamps the MRN first: `GET Basic?identifier=…/id\|mrn-counter`, `PUT Basic/{id}` + `If-Match` with `mrn-last` + n, retried on 409/412; the first time, a conditional `POST Basic` started from the highest MRN outside SWC-09xx) | `name[0]`: `use` official, `given`, `family` (only if entered), `text` = initials + given + family; `telecom` mobile/email when given; `birthDate` exact, or the year + `_birthDate` estimate flag ("Age only") |
| Edit patient | `PUT Patient/{id}` + `If-Match` | Merged onto the fresh server copy; unshown fields kept. `name[0]` is kept exactly when the name fields are unchanged; otherwise rebuilt as above. An estimated birth year is kept while the age is unchanged; an exact date never becomes an estimate unless the user switches to Age only |
| Book (later) | `POST Appointment` | `status: booked`, `appointmentType` ROUTINE, `reasonCode[0].text`, participants (Patient, Dr. Anu, OPD), token identifier |
| Book walk-in | `POST Appointment` + `POST Encounter` | Appointment `arrived` (WALKIN); Encounter `arrived`, `period.start` = now |
| Check in | `PUT Appointment` + `POST Encounter` | Appointment `arrived`; Encounter `arrived`. A follow-up booked without a token gets the day's next token (`identifier`) in the same PUT |
| Record vitals | `POST /` (server base) — one `transaction` Bundle | See "Vitals transaction" below; the Encounter goes `arrived` → `triaged` |
| Send without vitals | `PUT Encounter` | `arrived` → `triaged` (urgent cases; asks for confirmation) |
| Call in | `PUT Encounter` | → `in-progress` (also from `onleave`: the `recall` extension is removed) |
| Send out (doctor's bar, spec 06 E) | `PUT Encounter` + `If-Match` | `in-progress` → **`onleave`** (FHIR R4: patient temporarily absent), `statusHistory` appended, `recall` extension added |
| Finish visit (patient page; the queue row's button opens it) | `POST /` — one `transaction` Bundle | See "Finish-visit transaction" below. The Appointment stays `arrived` (Checkout) |
| Complete checkout | `POST /` — one `transaction` Bundle | See "Checkout transaction" below |
| Book a follow-up (Follow-up calls) | `PUT Appointment/{id}` + `If-Match`; a patient with older open follow-ups: one `transaction`, a `PUT` + `ifMatch` each | The older ones `proposed` → `cancelled`, `cancelationReason.text` "Superseded by a later follow-up" (D-042). The booked one: `proposed` → `booked`, `start`/`end` (15 min), participants `accepted`, the OPD added; no token. A window wholly past offers the next 14 open days from today |
| Record a follow-up call (desk) | `PUT Appointment/{id}` + `If-Match`; several open follow-ups for the patient: one `transaction`, the same change on each | A line "23 Nov 2:10 pm · No answer · front desk" appended to `comment` (R4 has no `note`; HAPI drops it silently). **Declined** also `proposed` → `cancelled`, `cancelationReason.text` "Patient declined follow-up" (D-039). The saved Appointment replaces the cached one: no refetch |
| Save settings (payments) | `PUT Organization/{id}` + `If-Match` (the version the page loaded) | `payment-recording`, `default-fee` extensions; other extensions kept |
| Upload / replace a clinic image (payment QR, banner) | `POST /` — one `transaction`: `POST Binary` (`fullUrl` `urn:uuid:…`, base64 `data` re-encoded in the browser) + `PUT Organization/{id}` with `ifMatch` (the extension's `valueAttachment.url` is the placeholder; HAPI resolves it to `Binary/<id>` — verified) + `DELETE Binary/<old>` when replacing | Other extensions kept |
| Remove a clinic image | `POST /` — one `transaction`: `PUT Organization/{id}` without the extension (`ifMatch`) + `DELETE Binary/<id>` | |
| Save clinic details (letterhead, hours) | `POST /` — one `transaction` of `PUT`s with `ifMatch`, only for the resources that changed (Organization, Dr. Anu's Practitioner, the OPD Location; compared ignoring key order and `meta`) | See "Clinic identity" above; a stale version fails the whole save (409 → "Changed elsewhere, reload") |
| Edit vitals (front desk, Ready for doctor) | `POST /` — one `transaction` Bundle | See "Vitals correction" below |
| No-show / Cancel | `PUT Appointment` (+ `PUT Encounter` if one exists) | `noshow` / `cancelled`; Encounter `cancelled` |

Every Encounter status change appends to `Encounter.statusHistory` (`{status, period.start}`) and closes the
previous entry. Waits are computed from these: **wait** = arrival → `in-progress`.

### Vitals transaction

One `POST /api/fhir` (the proxy forwards an empty path to the server base) with a `Bundle` of `type: transaction`.
The server applies every entry or none; with `Prefer: return=representation` each response entry carries the saved
resource.

| Entry | Request | Content |
|---|---|---|
| One per entered vital | `POST Observation`, `fullUrl` `urn:uuid:<random>` | `status: final`; `category` vital-signs; LOINC `code`; `subject`; `encounter` → today's Encounter; `effectiveDateTime` = now (clinic offset); `performer` → Mr. Sheikh Rahman (Practitioner); UCUM `valueQuantity`; `interpretation` H / L (v3-ObservationInterpretation) when outside the normal band |
| Blood pressure | as above | `code` **85354-9** panel; `component` 8480-6 systolic and 8462-4 diastolic, `mm[Hg]`, each with its own `interpretation` |
| BMI | as above | 39156-5, `kg/m2`; `derivedFrom` → the height and weight entries' `urn:uuid` (the server resolves them to `Observation/<id>`) |
| The visit | `PUT Encounter/{id}`, `request.ifMatch` = `W/"<versionId>"` | `arrived` → `triaged`, `statusHistory` appended |

Codes and units: heart rate 8867-4 `/min`; temperature 8310-5 **`Cel`** (entered in °F or °C, always stored in °C to
one decimal); respiratory rate 9279-1 `/min`; SpO₂ **59408-5** `%`; height 8302-2 `cm`; weight 29463-7 `kg`.
Height is saved only when changed from the prefilled value or together with a new weight (BMI cites both).
A stale `ifMatch` makes HAPI answer **409** for the whole Bundle and nothing is saved (verified on the tenant).

### Finish-visit transaction

| Entry | Request | Content |
|---|---|---|
| The note (when any text) | `POST DocumentReference` | `status: current`; `type` LOINC **34108-1** Outpatient Note; `subject`; `context.encounter`; `author` Dr. Anu; `date` now; `content[0].attachment` `text/plain`, base64 UTF-8 of Complaint / Findings / Plan / advice, plus "Reviewed, still active: …" for problems the doctor confirmed |
| One per diagnosis today | `POST Condition` | `category` **encounter-diagnosis**; `clinicalStatus` active; `verificationStatus` confirmed, or **provisional** when marked suspected; SNOMED `code` from the local list (or text only when typed free); `encounter`; `recorder` Dr. Anu; `onsetDateTime` today; `recordedDate` now |
| One per investigation | `POST ServiceRequest` | `status` active, `intent` order; `category` SNOMED 108252007 Laboratory procedure / 363679005 Imaging / 71388002 Procedure (none for free text); `code` LOINC (labs) or SNOMED (imaging, procedures) + `text`, or text only (free text, "Malaria antigen / smear"); `subject`, `encounter`, `requester` Dr. Anu, `authoredOn` now; `reasonReference` → the Conditions / Observations behind the reminder it was added from |
| One per medicine | `POST MedicationRequest` | `status` active, `intent` order, `medicationCodeableConcept.text` (generic name from the catalogue, or as typed), `encounter`, `authoredOn`, `requester` Dr. Anu, structured `dosageInstruction[0]` (see "Dosage" below). No `dispenseRequest`: the duration is in the dosage |
| The follow-up (when set) | `POST Appointment` | `status: proposed`; `appointmentType` v2-0276 **FOLLOWUP**; `requestedPeriod` [today + period − 2 d, today + period + 2 d] as clinic dates (3 days: ± 1 d; 1 month = 30 d, 3 months = 90 d); `reasonCode[0].text` the "for" text or "Follow-up"; `description` "Follow-up in about 2 weeks"; participants Patient and Dr. Anu `needs-action`; `supportingInformation` → the Encounter; no `start`, no token |
| The visit | `PUT Encounter/{id}` + `ifMatch` | `in-progress` → `finished`, `period.end`, `statusHistory` appended |

The note's text also lists the investigations ("Investigations:" section), so Today's note shows them without
another request. All or nothing: a stale `ifMatch` answers **409** and nothing is saved (verified on the tenant);
the panel stays open with everything typed (and keeps it, in memory, while the patient is sent out). Already-active problems are never re-created. Diagnoses from the list carry SNOMED
CT's preferred term as `coding.display` (e.g. "Dengue") and the doctor's label as `code.text`; all 33 codes were
checked with `CodeSystem/$lookup` on tx.fhir.org (2026-11-19).

#### Investigation codes (checked with `CodeSystem/$lookup` on tx.fhir.org, 2026-11-20)

CBC 58410-2 · platelet count 777-3 · RBS 2345-7 · FBS 1558-6 · PPBS 1521-4 · HbA1c 4548-4 · lipid profile 24331-1 ·
creatinine 2160-0 · eGFR 98979-8 · blood urea 3091-6 · LFT 24325-3 · TSH 3016-3 · urine routine 24356-8 · dengue
NS1 75377-2 · dengue IgM 25338-5 (all LOINC); ECG 29303009 · chest X-ray 399208008 · diabetic foot examination
401191002 · fundus examination 53524009 "Ophthalmoscopy" (SNOMED CT). Malaria antigen / smear: text only.

#### Dosage (`MedicationRequest.dosageInstruction[0]`, spec 06 B)

| Field | Content |
|---|---|
| `text` | The sentence shown everywhere: "1 tablet · 1-0-1 · after food · 5 days", "1 drop · left eye · every 6 hours · 5 days", "2 puffs · when needed (SOS) · continue" |
| `patientInstruction` | Plain words: "Take 1 tablet in the morning and 1 at night, after food, for 5 days" |
| `timing.repeat` | **Pattern** (morning-afternoon-night): `when` per non-zero slot — after food `PCM`/`PCD`/`PCV`, before food or empty stomach `ACM`/`ACD`/`ACV`, no food instruction `MORN`/`AFT`/`EVE` — `frequency` = number of non-zero slots, `period` 1 `d`. **Every N hours**: `frequency` 1, `period` N, `periodUnit` h. **Bedtime**: `when` HS, 1 per day. **Once a week**: 1 per 1 `wk`. **Once**: `count` 1. Days → `boundsDuration {value, unit: d, system: UCUM, code: d}`; Continue → none |
| `asNeededBoolean` | `true` for SOS (no timing unless days are given) |
| `additionalInstruction` | `[{text}]` for food the timing can't carry ("On an empty stomach"; "After food" with every N hours, etc.) |
| `doseAndRate[0].doseQuantity` | amount × the pattern's number, `unit` as shown; UCUM `code` for mL (`mL`), drop (`[drp]`), unit (`[iU]`); text only for tablets, puffs etc. Omitted when the pattern's numbers differ (1-0-½): the text carries it |
| `route` | SNOMED CT: oral 26643006, topical 6064005, inhalation 447694001 (Respiratory tract route), ophthalmic 54485002, nasal 46713006, otic 10547007, subcutaneous 34206005, sublingual 37839007, vaginal 16857009, intramuscular 78421000 (catalogue medicines only) |
| `site` | SNOMED CT, required for eye / ear / nose forms: left eye 1290031003, right eye 1290032005 ("… eye proper"; the older 8966001 / 18944008 are inactive), both eyes 40638003, left ear 89644007, right ear 25577004, both ears 34338003, nose 45206002 |

Food chips are offered only for oral (and free-text) medicines. MedicationRequests saved before spec 06 have
`dosageInstruction[0].text` only (and `dispenseRequest` days); they display as before.

### Checkout transaction

| Entry | Request | Content |
|---|---|---|
| The visit's appointment | `PUT Appointment/{id}` + `ifMatch` | `arrived` → `fulfilled` |
| The follow-up (when a slot was chosen) | `PUT Appointment/{id}` + `ifMatch` | `proposed` → `booked` as in "Book a follow-up" |
| The payment (when recorded) | `POST Invoice` | `status: balanced`; `subject` Patient; `participant` Mr. Sheikh Rahman (role "Front desk"); `issuer` the clinic; `date` now; `invoice-encounter` extension → the Encounter; `lineItem[0].chargeItemCodeableConcept.text` "Consultation"; in **amounts** mode only, `totalGross` `{value, INR}` (and the line's `priceComponent`) and the method as `note` ("Paid by UPI"); in **paid-flag** mode `note` "Paid" and no amount. Nothing in **off** mode |

A change on another device (stale `ifMatch`) saves nothing; the panel keeps the choices.

### Vitals correction

Before the doctor calls the patient in, the front desk can correct the visit's vitals. One transaction:

| Change | Request |
|---|---|
| A value changed | `PUT Observation/{id}` + `ifMatch`, `status: amended`, new value and interpretation |
| A vital typed that wasn't recorded | `POST Observation` (`status: final`, as in the vitals transaction) |
| A value cleared | `PUT Observation/{id}` + `ifMatch`, `status: entered-in-error` |
| BMI | follows height and weight: amended, added (`derivedFrom` both) or entered-in-error |
| The visit | `PUT Encounter/{id}` **unchanged** + `ifMatch` — HAPI keeps the version for a no-op PUT, so this only guards: once the doctor has called the patient in (new version), the whole correction answers 409 |

Nothing changed → no request.

## 4. Status model

| Stage (UI label) | Encounter | Appointment |
|---|---|---|
| Booked | — | `booked` |
| Waiting for vitals | `arrived` | `arrived` |
| Ready for doctor | `triaged` | `arrived` |
| With doctor | `in-progress` | `arrived` |
| Sent out (chip: dashed maroon; **Recall now** in turmeric once due) | `onleave` + `recall` extension | `arrived` |
| Checkout | `finished` | `arrived` |
| Done | `finished` | `fulfilled` |
| No-show / Cancelled | `cancelled` if any | `noshow` / `cancelled` |

```mermaid
stateDiagram-v2
  [*] --> booked: Book (later)
  [*] --> proposed: Doctor sets a follow-up
  proposed --> booked: Desk books it (checkout or Follow-up calls)
  proposed --> cancelled: Patient declined, or superseded by a later follow-up (desk, Follow-up calls)
  booked --> waiting_for_vitals: Check in
  [*] --> waiting_for_vitals: Book walk-in
  waiting_for_vitals --> ready: Record vitals (or Send without vitals)
  waiting_for_vitals --> with_doctor: Call in
  ready --> with_doctor: Call in
  with_doctor --> sent_out: Send out (Encounter onleave + recall)
  sent_out --> with_doctor: Call in (recall removed)
  with_doctor --> checkout: Finish visit (Encounter finished)
  checkout --> done: Complete checkout (Appointment fulfilled)
  booked --> noshow: No-show
  booked --> cancelled: Cancel
```
Tiles: **Done** (fulfilled, with "N at checkout" beneath) · **Waiting for vitals** · **With doctor** · **Total
waiting** (waiting for vitals + ready + sent out, with "N sent out" beneath). Average wait stays arrival → *first*
`in-progress`. Queue order: with doctor → recalls due → ready → waiting for vitals → sent out (by recall time) →
checkout → booked → done. The doctor's **Call next** takes a due recall first. Staff screens show the token as
"14 · FB" (initials of up to three words of the display name).

Names display as `name[0].text` when present, else given + family. Initials are never stored in `prefix` (that is
for titles); the form reads them back from the part of `name.text` before the given and family names.

## 4a. Signatures and slip openings (Stage 8, server-written only)

| Resource | Written by | Content |
|---|---|---|
| `Provenance/rx-{code}` | `POST /api/sign` (client-assigned id; HAPI accepts `rx-…` on this tenant — checked) | `target`: `Encounter/{id}` and the visit's `Condition`s, `MedicationRequest`s, note `DocumentReference`, `ServiceRequest`s · `recorded` · `agent[0]`: type `author` (provenance-participant-type), `who` → Dr. Anu's Practitioner · `signature[0]`: `type` `urn:iso-astm:E1762-95:2013#1.2.840.10065.1.12.1.1` Author's Signature, `when`, `who`, `sigFormat` `text/plain`, `data` = base64 HMAC-SHA-256 (`SIGNING_SECRET`) of `slipCanonical` (`src/lib/rx-signature.ts`). `code` = the first 10 Crockford base32 characters of the HMAC, printed `RX-XXXXX-XXXXX`. A re-sign writes a new Provenance; the old one stays |
| `AuditEvent` | `GET /api/slip/{id}?print=1` | `type` DICOM `110106` Export · `action` R · `recorded` · `outcome` 0 · `agent[0]`: `who` → the role's PractitionerRole (`anu-darshini-doctor` / `sheikh-rahman-frontdesk`), `requestor` true · `source.observer` → the clinic's Organization · `entity[0].what` → `Encounter/{id}` |
| `Binary` (the signature image) | Settings → Signature, `seed-clinic.mjs --signature` | `meta.security` = `v3-Confidentiality#R`, `securityContext` → the Practitioner, PNG ≤ 600 × 200, ≤ 100 KB. Written in one transaction with `PUT Practitioner` (ifMatch) and `DELETE` of the one it replaces |

The proxy refuses any `Provenance` or `AuditEvent` write from the browser (403), and reads every `Binary/{id}` as
FHIR JSON first: a restricted one is 403 for the front desk; the doctor gets its bytes with
`Cache-Control: private, no-store`. Other images: decoded and served as before.

## 4b. The simulated network (spec 10, D-045)

- **Network patients** are the 10 Synthea patients listed in `src/data/network.json` (never Claudio Ponti). The proxy
  refuses (403) any request whose path, search parameter or written body names one — every type, both roles — and
  drops from every response any resource that is a network Patient or has a `reference` to one anywhere (a local
  Patient's own `link` excepted). `Consent` is written only by the server.
- **Swasthya's patients** have `managingOrganization` = the clinic Organization; the app sets it on every new
  patient (`buildPatientResource`), `seed-network-cast.mjs` on Claudio Ponti if missing.
- **Discover AuditEvent**: `type` `http://terminology.hl7.org/CodeSystem/audit-event-type|rest`, `subtype`
  `https://phoenix-clinic.lovable.app/audit|discover`, `action` R, `outcome` 0 (found) or 4 (not found), `agent.who`
  the role's PractitionerRole by identifier (`…/id|anu-darshini-doctor` or `…|sheikh-rahman-frontdesk`),
  `entity` the local Patient when one was given. Never the ABHA.
- **Consent (spec 10 E2, D-046)**: as built by `buildConsent` (`src/lib/consent.ts`): `status` active, `scope`
  consentscope `patient-privacy`, `category` LOINC 59284-0, `patient`, `dateTime`, `performer` (Patient or the
  guardian's `RelatedPerson`, relationship v3-RoleCode PRN/CHILD/SPS/O), `organization` Swasthya, `policyRule`
  `https://phoenix-clinic.lovable.app/policy|network-share-demo`, `verification[0]` verified with the extension
  `…/StructureDefinition/consent-verification-method` = "approved at the clinic counter (assisted)", `provision`:
  `type` permit, `period`, `actor` (v3-ParticipationType IRCP → Swasthya), `purpose` v3-ActReason TREAT, `class`
  (`http://hl7.org/fhir/resource-types`: Patient when details are copied, Encounter, Condition, MedicationRequest,
  Observation = lab results, AllergyIntolerance, Immunization), `dataPeriod.start` (absent = all), and a nested
  `provision` of `type` deny with the sensitive codes. Withdrawn: `status` inactive, `period.end` = the withdrawal.
- **Audit subtypes** (`https://phoenix-clinic.lovable.app/audit`): `discover`, `not-this-person`, `otp` (entity name
  = the challenge id; outcome 4 = wrong code), `consent`, `consent-declined`, `consent-withdrawn`, `shared-read`
  (`purposeOfEvent` TREAT).
- **Seeded consent (Clarinda, `SWC-0901`)**: `Consent` (R4) active, scope patient-privacy, category LOINC 59284-0,
  `provision` permit for TREAT, recipient Swasthya, classes Patient + Condition + MedicationRequest + Observation,
  30 days, with a nested `deny` of the curated sensitive codes (`network.json` → `sensitive`); the local Patient's
  `link` (`seealso`) → her Synthea Patient.

## 5. Errors

Non-2xx responses become `FhirRequestError(status, message)` with the server's `OperationOutcome` diagnostics when
present. 409 and 412 on a PUT with `If-Match` (or a transaction with `ifMatch`) = version conflict → the UI asks the
user to reload; the vitals form says nothing was saved and keeps its values. 404/410 on a
Patient read → "Patient not found".

## 6. Operator scripts

**The nightly job** (spec 12 0.2): per day up to 7 back, `Appointment?date=ge…&date=lt…&_revinclude=Encounter:appointment&_count=500`
(one page, refused if there is a next link), then one `transaction` per open visit: `PUT Appointment` (`noshow` /
`fulfilled`) and `PUT Encounter` (`finished`, `statusHistory` closed at the session's end, `period.end`) with
`ifMatch`, and at checkout `POST Invoice` as the desk writes it. ABHAs:
`Patient?identifier=<ABHA system>|<all 20 forms>` and `Patient?link=<the 10 network ids>`, then per patient
`Consent?patient=` and one transaction (`PUT Consent` `inactive`, period ended; `PUT Patient` without link and ABHA).
Story: `Patient?identifier=<MRN>` per cast member, `PUT Patient` with `ifMatch` only when a story field differs;
Claudio Ponti is compared with `Patient/<id>/_history/5` (his record before judging).

See [operations.md](operations.md). Scripts use conditional create (`If-None-Exist`) or GET → change → PUT with
`If-Match`, and are idempotent.
