# FHIR API usage

All browser calls go to `/api/fhir/<path>` (the proxy), which forwards to `FHIR_BASE_URL/<path>` with
`Authorization: Bearer <FHIR_AUTH_TOKEN>`. Server: HAPI FHIR 8.8.1, FHIR 4.0.1, per-account tenant on the Medblocks
challenge server.

## 1. Identifier and tag systems (owned by Phoenix)

| System | Used on | Values |
|---|---|---|
| `https://phoenix-clinic.lovable.app/id` | Organization, Location, Practitioner, PractitionerRole | `swasthya-clinic`, `swasthya-opd`, `anu-darshini`, `sheikh-rahman`, `anu-darshini-doctor`, `sheikh-rahman-frontdesk` |
| `https://phoenix-clinic.lovable.app/id` | Demo cast records (seed only) | `<MRN>/condition/<snomed>`, `<MRN>/medication/<slug>`, `<MRN>/lab/<loinc>/<date>`, `<MRN>/smoking`, `<MRN>/visit/<date>` (Encounter), `<MRN>/vitals/<date>/<loinc>` |
| `https://phoenix-clinic.lovable.app/token` | Appointment.identifier | `YYYY-MM-DD/N` (clinic-local day; N shown as the token) |
| `https://phoenix-clinic.lovable.app/mrn` | Patient.identifier (clinic demo patients) | `SWC-0101` … `SWC-0110` |
| `https://phoenix-clinic.lovable.app/tag` | meta.tag | `demo` (demo-day visits and today's vitals), `demo-cast` (clinic demo patients and all their records) |

## 2. Reads

| Screen / use | Request | Notes |
|---|---|---|
| Patients list | `GET Patient?_count=50&_elements=name,gender,birthDate,photo[&name=<q>]` | Paging via `link[relation=next]`; results are SUBSETTED and never saved |
| Patient (details, edit) | `GET Patient/{id}` | Full resource; edit uses its `meta.versionId` |
| Vitals | `GET Observation?subject=Patient/{id}&code=<LOINC list>&_count=200` | 85354-9 (BP panel; components 8480-6 / 8462-4) also 55284-4, 8867-4, 8310-5, 9279-1, 59408-5 / 2708-6, 8302-2, 29463-7, 39156-5 |
| Active conditions | `GET Condition?patient={id}&clinical-status=active&_count=200` | History view drops `clinical-status` |
| Active medications | `GET MedicationRequest?patient={id}&status=active&_include=MedicationRequest:medication&_count=200` | History view drops `status` |
| Queue / day view | `GET Appointment?date=ge<dayStart>&date=lt<nextDayStart>&_include=Appointment:patient&_revinclude=Encounter:appointment&_revinclude:iterate=Observation:encounter&_elements=Patient.name,Patient.gender,Patient.birthDate,Patient.photo&_count=200` | One request per refresh (15 s). `:iterate` adds the Observations recorded on the day's Encounters (the queue's vitals line). `_elements` must be type-qualified, or Appointments and Observations come back trimmed |
| Clinic lookup | `GET PractitionerRole?identifier=<system>|anu-darshini-doctor,<system>|sheikh-rahman-frontdesk&_include=PractitionerRole:practitioner&_include=PractitionerRole:location&_include=PractitionerRole:organization` | One request, cached for the session; never created by the app. Practitioners are told apart by their own identifier (`anu-darshini`, `sheikh-rahman`) |
| Latest height (vitals form) | `GET Observation?subject=Patient/{id}&code=8302-2&_sort=-date&_count=1` | Prefills height when the vitals form opens; used only when in `cm` |

## 3. Writes

| Action | Requests | Resource changes |
|---|---|---|
| Create patient | `POST Patient` | `name[0]`: `use` official, `given`, `family` (only if entered), `text` = initials + given + family |
| Edit patient | `PUT Patient/{id}` + `If-Match` | Merged onto the fresh server copy; unshown fields kept. `name[0]` is kept exactly when the name fields are unchanged; otherwise rebuilt as above |
| Book (later) | `POST Appointment` | `status: booked`, `appointmentType` ROUTINE, `reasonCode[0].text`, participants (Patient, Dr. Anu, OPD), token identifier |
| Book walk-in | `POST Appointment` + `POST Encounter` | Appointment `arrived` (WALKIN); Encounter `arrived`, `period.start` = now |
| Check in | `PUT Appointment` + `POST Encounter` | Appointment `arrived`; Encounter `arrived` |
| Record vitals | `POST /` (server base) — one `transaction` Bundle | See "Vitals transaction" below; the Encounter goes `arrived` → `triaged` |
| Send without vitals | `PUT Encounter` | `arrived` → `triaged` (urgent cases; asks for confirmation) |
| Call in | `PUT Encounter` | → `in-progress` |
| Finish visit | `PUT Encounter` + `PUT Appointment` | Encounter `finished`, `period.end`; Appointment `fulfilled` |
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

## 4. Status model

```mermaid
stateDiagram-v2
  [*] --> booked: Book (later)
  booked --> arrived: Check in
  [*] --> arrived: Book walk-in
  arrived --> triaged: Record vitals (or Send without vitals)
  arrived --> in_progress: Call in
  triaged --> in_progress: Call in
  in_progress --> finished: Finish visit
  booked --> noshow: No-show
  booked --> cancelled: Cancel
```
(Appointment holds booked / arrived / fulfilled / noshow / cancelled; the Encounter holds arrived / triaged /
in-progress / finished / cancelled.)

Names display as `name[0].text` when present, else given + family. Initials are never stored in `prefix` (that is
for titles); the form reads them back from the part of `name.text` before the given and family names.

## 5. Errors

Non-2xx responses become `FhirRequestError(status, message)` with the server's `OperationOutcome` diagnostics when
present. 409 and 412 on a PUT with `If-Match` (or a transaction with `ifMatch`) = version conflict → the UI asks the
user to reload; the vitals form says nothing was saved and keeps its values. 404/410 on a
Patient read → "Patient not found".

## 6. Operator scripts

See [operations.md](operations.md). Scripts use conditional create (`If-None-Exist`) or GET → change → PUT with
`If-Match`, and are idempotent.
