<!--
  Phoenix help — source text (written by Claudio, 23 Nov 2026).
  Rendered in the app at /help (role-aware) and /tour (public). Plain language, task-based.
  Every button name here must match the app exactly; Codio corrects any that differ and lists them in the report.
  Sections are tagged for who sees them: [desk] front desk, [doctor] doctor, [both], [tour] the judges' tour.
-->

# Help

Phoenix runs a small clinic's day: who has come, who is waiting, what the doctor did, and what the patient takes home.
Pick what you want to do.

## Getting started [both]

### Signing in
1. Open the clinic's Phoenix address, type your **Username** and **Password**, then press **Sign in**.
2. You stay signed in for 12 hours on this device. Use **Sign out** (top right) on a shared computer.
   In the demo, **Clinic clock · 11:00 am · demo** at the top right means the clinic's clock starts at the same
   working morning when you first sign in each day and then runs at real speed; signing out and in again on the
   same device keeps it running. The queue and every time you record use it.
3. What you see depends on who you are: the doctor sees everything; the front desk sees patients' details, the queue,
   appointments and payments, but not diagnoses, medicines or notes.

### The menu
- **Queue** — today's patients, from arrival to leaving.
- **Patients** — the clinic's register: Swasthya's own patients, each with their MRN (the clinic number, e.g.
  SWC-0103), sex · age, mobile and last visit; the front desk also sees **Follow-up due** for a patient to call.
  Search by name, MRN or mobile (all 10 digits, or the last 4 or more).
- **Appointments** — any day's bookings, and follow-ups to arrange.
- **Practice** (doctor) — how the clinic is doing: visits, waiting times, follow-ups, money.
- **Counter screen** — opens a second window for a screen on the desk, facing the patient you're serving. Optional.
- **Settings** (doctor) — clinic details, opening hours, payments, letterhead, signature.
- **Help** — this page. The **?** next to a page's title opens the part about that page. In the demo, **Show me**
  (top right) plays a short video of the page you're on, with captions, and lists its steps from the tour.

## A patient's visit, step by step [both]

Every visit moves through the same stages. The queue shows each patient's stage, and the button for the next step.

**Booked → Waiting for vitals → Ready for doctor → With doctor → Checkout → Done**

A patient the doctor sends for a test or treatment in between shows as **Sent out**, with a countdown to when they
should come back.

## Front desk [desk]

### Register a new patient
1. **Patients → New patient**.
2. Type the name as the patient says it. Initials go in **Initial(s)**; the family name is optional — many
   Tamil and Malayali names have none.
3. Date of birth: use **Exact date**, or **Age only** when the patient knows only their age (common with elderly
   patients). Phoenix records it as an estimate.
4. Mobile and email are optional. As you type, Phoenix shows **Possible existing patients** with the same name or
   number — check them before creating a duplicate.
   **Address** and **ABHA address or number** (the patient's health ID) are optional too. In this demo an ABHA looks
   like `name@sbx`.
5. **Add photo** (optional): take a picture with the webcam or a phone camera. Tick the consent box — the patient must
   agree. The photo helps the doctor recognise returning patients.
6. **Show to patient** lets the patient read what you typed and correct spellings before you save.
7. **Create patient**. Phoenix gives the patient the clinic's next number (MRN), e.g. SWC-0612.

### Check in
- **Booked patient arrives:** on the **Queue**, find them under **Booked** and press **Check in**. They get the
  day's next token number, e.g. **14 · FB**.
- **Walk-in:** **Appointments → Book appointment → Walk-in now**, choose the patient, **Book & check in**.

### Record vitals
1. On the **Queue**, press **Record vitals** on the patient's card.
2. Enter what you measured: blood pressure, heart rate, breathing rate, temperature (°F by default; switch to °C if
   your thermometer uses it), oxygen (SpO₂), height and weight. BMI is worked out for you.
3. **Save and send to doctor**. The patient moves to **Ready for doctor**.
4. Made a mistake? Open the card's **⋯** menu → **Edit vitals**.

### The queue as lanes
The front desk sees the queue as **lanes**, one per stage, left to right. Each card shows the token, the patient,
how long they have waited at this stage, and one button for your next job. The card's **⋯** menu holds the rarer
steps for its stage: **Send without vitals** (waiting for vitals), **Edit vitals** (ready for doctor), and **Mark
no-show** or **Cancel appointment** (booked). Prefer a list? Use **Lanes · List** at the top.

A card with a red line saying **Visit record missing** needs **Check in again** — the patient's visit wasn't saved
properly the first time.

### Checkout
When the doctor finishes, the patient appears under **Checkout**.
1. Press **Checkout** on their card.
2. **Print prescription** opens the slip to print. Each medicine's pattern is explained beside it, e.g. **1-0-1
   (morning and night · after food)**. The doctor's signature appears on it only if the doctor signed it and nothing
   has changed since; her qualifications and registration number are printed under it.
3. If the doctor asked for a follow-up, **book it** now: pick one of the days offered.
4. Payment: what you record depends on the clinic's setting — nothing, just **Paid**, or the amount and Cash/UPI.
   The clinic's UPI QR is shown for the patient to scan.
5. **Complete checkout**. The patient moves to **Done**.

### Reprints
A patient who lost their slip can get the **latest** prescription again: open the patient (**Patients**, search by
name or MRN) and press **Print latest prescription** next to **Edit** — it shows the date of that visit. The slip
opens in a new tab; press **Print**. It is marked **Copy · reprinted** with the time. Older prescriptions are
available only from the doctor — book an appointment.

### Link an ABHA and ask to share records
A patient may have records at other hospitals. Phoenix sees them only if the patient agrees.
1. Save the patient's **ABHA address or number** (**Edit**). The patient page then shows **From other facilities**.
2. Press **Look for records at other facilities**. If there are some, a card names the hospital, the patient's
   initial, birth year and what is there. Ask: is this you? **Confirm it's the patient**, or **Not this person**.
   If the name, birth year or sex there differ from what you registered, the card shows both side by side —
   **Registered here** and **In the record**. Check with the patient, then tick **I've checked it's the same
   person** to confirm.
3. **Send the code to the patient**: a 6-digit code appears on the patient's side — the counter screen, or press
   **Show the patient's phone** (demo: no SMS is sent). It is never on your screen. The patient reads it out; type it
   in **Enter the code the patient received** and press **Check the code**. Three wrong codes, or 5 minutes: start again.
4. The patient sees three big choices — **Share all my records**, **Share recent records only** (the last 12
   months), **Share my details only** — or **Don't share**. Press what they say, then **Patient agreed** (or
   **Patient declined**). Every choice leaves sensitive records out and lasts 30 days. **Choose in detail…** sets
   each part, including someone agreeing for the patient (a parent, a son or daughter).
5. Once the code is right, Phoenix shows each of the patient's details that would change, registered here → in
   the record. Name, date of birth and sex are copied from the record; the clinic's own address and phone stay
   unless the patient asks to add theirs (**Choose in detail…** → **Their details**).
6. An ABHA belongs to one patient. If it is already saved on someone else, Phoenix says so and offers to open
   that patient instead.

**Withdraw sharing** on the patient page stops it at once. When sharing has ended, **Ask to share again**.

> **Try the health network yourself.** Register a new patient with one of these demo ABHAs, then link it as
> above. Each ABHA belongs to one patient at a time; every night they are freed again.
>
> - `jody.monahan@sbx` — male, born 1943; has sensitive records (mental health)
> - `lindsay.zieme@sbx` — female, born 2007
> - `shalanda.treutel@sbx` — female, born 1996; has sensitive records (pregnancy, mental health): share with
>   **Leave out sensitive records** ticked and see them left out
> - `wilfredo.fritsch@sbx` — male, born 2010
> - `rosario.ortiz@sbx` — male, born 1944; has sensitive records (mental health)
> - `cristobal.montero@sbx` — male, born 1946; has sensitive records (mental health)
> - `eunice.fay@sbx` — female, born 2009

### Follow-up calls
**Appointments → Follow-up calls** lists patients the doctor asked to come back, overdue first, with their mobile
number. Call them during quiet hours, then press:
- **Book** — pick a day (for an overdue follow-up, Phoenix offers the next 14 open days).
- **No answer** — it stays on the list, showing when you last tried.
- **Declined** — the patient doesn't want to come back. It asks you to confirm; this can't be undone.

### The counter screen (optional)
A small screen on the desk, facing the patient you are serving, like a shop's billing display. Never put it on a
waiting-room TV: it shows one patient's details, medicines and payment. Press **Counter screen** in the menu, drag the
window to that screen and press F11. **Show to patient** (at checkout, **Show medicines** and **Show payment to
patient**) then shows the patient their details, or at checkout the amount, the QR and their medicines in plain
words. It never shows the diagnosis, and it clears itself after a minute.
No counter screen? **Show to patient** fills your own screen instead; turn the laptop round.

## Doctor [doctor]

### Your queue
**Queue** lists today's patients. **Call next** (top right) calls the patient who has waited longest among those ready
— or a patient whose recall time has come. **Call in** on a row calls that patient instead.

### The patient page
At a glance: who they are, allergies, **Today's vitals against the last visit**, active conditions and medicines,
lab trends (HbA1c, creatinine, and more), recent visits, and vital-sign charts. **Check during this visit** lists
rule-based reminders — for example an HbA1c that's overdue or rising. They are simple rules, not advice: verify before
acting.

### Records from other facilities
If the patient agreed to share records from another hospital, the patient page shows **From other facilities**, just
under the visit header:
their visits, conditions, medicines, lab results and so on — only what they chose, from the period they chose,
never sensitive records they left out — each with the hospital and date (e.g. "resolved 11 Sept 2025"), and until
when sharing lasts. Employment, schooling, housing and similar entries from the other hospital's system aren't
listed under conditions. These are
**not part of Swasthya's record**: they are not in your problem list, medicines, reminders, charts, the slip or
Practice. Copy anything you rely on into your note. **Withdraw sharing** stops it; when sharing has ended, **Ask to
share again**.

### Finish the visit
Press **Finish visit**.
1. **Notes:** what the patient said, what you found, your plan.
2. **Diagnosis:** pick from the patient's problems or add a new one; mark it suspected if unsure.
3. **Medicines:** type a few letters (e.g. "amlo") and pick from the list, or type any medicine not listed. Under
   **How often** choose **Pattern** (e.g. 1-0-1: morning · afternoon · night), **Every N hours**, **SOS** (when
   needed), **Bedtime**, **Once a week** or **Once**; then **Before food**, **After food** or **Empty stomach**, and
   the number of days. Eye and ear drops ask which side.
4. **Dictate** (optional): press the microphone and say the medicines, e.g. *"Amlodipine 5 mg, one zero zero, after
   food, thirty days. Next. Paracetamol 650 when needed, three days."* Each becomes a **Dictated — check** row: confirm
   or delete every one before you can finish. Don't dictate real patients' details on the demo: the browser sends audio
   to its speech service.
5. **From this visit's reminders** shows the patient page's reminders with quick actions — add a test or advice to
   the plan in one tap.
6. **Investigations:** tests to do; they print on the slip.
7. **Follow-up:** roughly when ("in 2 weeks") and why. The front desk books the exact day.
8. **Finish visit**. Phoenix signs the prescription for you; the patient goes to **Checkout**.

### Send out and recall
For a test or treatment in the clinic (a nebulisation, an ECG, waiting for a dilated eye), press **Send out**, choose
when to recall them and why. They show as **Sent out** with a countdown, then **Recall now** at the top of your queue.
What you had typed in **Finish visit** is kept until you finish.

### Signing prescriptions
Phoenix signs a prescription when you finish the visit. If anything on it changes afterwards, the slip prints
**Changed after signing — re-sign required** and no signature; open the visit and press **Sign prescription**.
Each signed slip carries a code like **RX-7K2M9-QXD5A**. Anyone — a pharmacist, say — can check it at **/verify**
on the clinic's Phoenix address. The check shows only that the prescription is valid, when it was issued, by whom,
the patient's initials and how many medicines; nothing clinical.

### Practice
**Practice** shows the last 7, 30 or 90 days against the period before: visits, new patients, waiting and consultation
times, no-shows, follow-ups kept, when the clinic is busiest, what you treated most, and the follow-ups the desk
should chase. Every chart has **Show as table**. If the clinic records payments, collections appear here too — and
only here and at the desk.

### Settings
- **Letterhead:** clinic name, short name, tagline, address, phone, email, website and social links — they appear on the slip.
- **Doctor:** qualifications and registration number, for the letterhead.
- **Opening hours:** days and sessions. Booking never offers a closed day. Swasthya is open Monday to Saturday
  9 am–1 pm and 5–8 pm, and Sunday 9 am–1 pm.
- **Payments:** **Off** (Phoenix records nothing about money), **Mark as paid only**, or **Record amounts**. Off is the
  default: what Phoenix knows about the clinic's income is the doctor's choice.
- **Payment QR:** your UPI QR for checkout. Phoenix shows when it was last changed, so a swapped QR is noticed.
- **Letterhead banner** (optional) and **Signature:** only the doctor can upload them. The signature is never shown to
  the front desk.

## Privacy, in short [both]
- The front desk never sees diagnoses, medicines or notes; the server refuses them, whatever the screen shows.
- The counter screen never shows a diagnosis.
- Photos need the patient's consent.
- Records from other hospitals are shown only with the patient's consent, only to the doctor, only what they chose,
  for treatment and for a limited time; every look is recorded. The patient can withdraw at any time. They never
  count in the clinic's statistics.
- In this demo the other hospital is simulated: the challenge's Synthea patients stand for records held elsewhere in
  India's health network (ABDM), and ABHAs end in `@sbx`.

---

# Tour for judges [tour]

Phoenix is an EHR for a one-doctor clinic in India — the fictional **Swasthya Clinic, Puducherry**, with
**Dr. Anu Darshini** and **Mr. Sheikh Rahman** at the front desk. All data is synthetic. Ten minutes:

1. **Sign in as the front desk** (`sheikh`, password on the sign-in page). The queue appears as **lanes**. Check a
   patient in, then press **Record vitals** and save — watch the card move.
2. Open **Appointments → Follow-up calls**: the desk's list of patients to phone.
3. **Sign out, sign in as the doctor** (`anu`). Open **Fathima Beevi**: today's vitals against the last visit, an
   HbA1c rising across three results, and rule-based reminders.
4. **Finish visit**: add a medicine by typing "metf", choose 1-0-1 after food for 30 days, accept a reminder's
   suggested test, set a follow-up, finish.
5. Back as the front desk: **Checkout**, then **Print prescription** — a letterhead, the medicines in plain words, a signature and a
   verification code. Check the code at **/verify**.
6. As the doctor: **Practice** — 60 days of clinic history in charts.
7. **Records from other facilities, only with consent (2 minutes).** As the front desk, register **Eliseo Nader**
   as a walk-in with the address *Auroville, Tamil Nadu 605101* and ABHA `eliseo.nader@sbx`. On his page press
   **Look for records at other facilities** → **Confirm it's the patient** (if what you typed differs from his
   record, Phoenix shows both and asks you to tick that you've checked) → **Send the code to the patient**, press
   **Show the patient's phone** and read the code off it, type it in, and press **Share all my records** →
   **Patient agreed** (his records end in 2025, so "recent" would share nothing). His address stays Auroville. As the doctor, open him: **From other facilities**, then
   **Withdraw sharing**. Clarinda O'Connell already shares hers. If he's already registered today, open him
   instead: Phoenix keeps one patient per ABHA.
8. Open your browser's network tab on the queue: **one request** for the whole day, compressed.

> **Try the health network yourself.** Register a new patient with one of these demo ABHAs, then link it as in
> step 7. Each ABHA belongs to one patient at a time; every night they are freed again.
>
> - `jody.monahan@sbx` — male, born 1943; has sensitive records (mental health)
> - `lindsay.zieme@sbx` — female, born 2007
> - `shalanda.treutel@sbx` — female, born 1996; has sensitive records (pregnancy, mental health): share with
>   **Leave out sensitive records** ticked and see them left out
> - `wilfredo.fritsch@sbx` — male, born 2010
> - `rosario.ortiz@sbx` — male, born 1944; has sensitive records (mental health)
> - `cristobal.montero@sbx` — male, born 1946; has sensitive records (mental health)
> - `eunice.fay@sbx` — female, born 2009

**What is real FHIR:** every record is a standard FHIR R4 resource on the challenge server — Patient, Appointment,
Encounter, Observation, Condition, MedicationRequest, ServiceRequest, DocumentReference, Invoice, Provenance,
AuditEvent. **What is simulated:** the health network — the challenge's Synthea patients stand for another hospital's records,
reached only through the patient's consent (stored as a FHIR `Consent`, enforced by the server), with demo ABHAs and
a demo code instead of ABDM's gateway and SMS — the demo payment QR (it pays no one) and the demo
signature (an invented scribble).
