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
| Queue / day view | `GET Appointment?date=ge<dayStart>&date=lt<nextDayStart>&_include=Appointment:patient&_revinclude=Encounter:appointment&_elements=Patient.name,Patient.gender,Patient.birthDate,Patient.photo&_count=200` | One request per refresh (15 s). `_elements` must be type-qualified, or Appointments come back trimmed |
| Clinic lookup | `GET Organization|Location|Practitioner|PractitionerRole?identifier=<system>|<value>` | Cached for the session; never created by the app |

## 3. Writes

| Action | Requests | Resource changes |
|---|---|---|
| Create patient | `POST Patient` | `name[0]`: `use` official, `given`, `family` (only if entered), `text` = initials + given + family |
| Edit patient | `PUT Patient/{id}` + `If-Match` | Merged onto the fresh server copy; unshown fields kept. `name[0]` is kept exactly when the name fields are unchanged; otherwise rebuilt as above |
| Book (later) | `POST Appointment` | `status: booked`, `appointmentType` ROUTINE, `reasonCode[0].text`, participants (Patient, Dr. Anu, OPD), token identifier |
| Book walk-in | `POST Appointment` + `POST Encounter` | Appointment `arrived` (WALKIN); Encounter `arrived`, `period.start` = now |
| Check in | `PUT Appointment` + `POST Encounter` | Appointment `arrived`; Encounter `arrived` |
| Send to doctor | `PUT Encounter` | `arrived` → `triaged` |
| Call in | `PUT Encounter` | → `in-progress` |
| Finish visit | `PUT Encounter` + `PUT Appointment` | Encounter `finished`, `period.end`; Appointment `fulfilled` |
| No-show / Cancel | `PUT Appointment` (+ `PUT Encounter` if one exists) | `noshow` / `cancelled`; Encounter `cancelled` |

Every Encounter status change appends to `Encounter.statusHistory` (`{status, period.start}`) and closes the
previous entry. Waits are computed from these: **wait** = arrival → `in-progress`.

## 4. Status model

```mermaid
stateDiagram-v2
  [*] --> booked: Book (later)
  booked --> arrived: Check in
  [*] --> arrived: Book walk-in
  arrived --> triaged: Send to doctor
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
present. 409 and 412 on a PUT with `If-Match` = version conflict → the UI asks the user to reload. 404/410 on a
Patient read → "Patient not found".

## 6. Operator scripts

See [operations.md](operations.md). Scripts use conditional create (`If-None-Exist`) or GET → change → PUT with
`If-Match`, and are idempotent.
