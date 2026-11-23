import { formatRupees } from "@/lib/checkout";
import { PRESETS } from "@/lib/consent";
import {
  counterDate,
  type ConsentPayload,
  type CounterClinic,
  type CounterPayload,
  type OtpPayload,
} from "@/lib/counter";
import { cn } from "@/lib/utils";

/**
 * The patient-facing view (spec 07 B1): large type on cream, high contrast, the clinic's name at
 * the top, nothing clickable. It renders a ready-made payload and never fetches anything.
 */
export function PatientView({ payload, now }: { payload: CounterPayload; now: Date }) {
  const { clinic } = payload;
  return (
    <div
      className="flex min-h-full w-full flex-col bg-[#fbf5ea] px-8 py-8 text-[28px] leading-snug text-[#2a1a17] sm:px-14 sm:py-10"
      data-counter-mode={payload.mode}
    >
      {payload.mode !== "idle" && clinic.name && (
        <p className="font-display text-[32px] leading-tight text-[#7a1f2b]">{clinic.name}</p>
      )}
      <div className="flex flex-1 flex-col justify-center py-6">
        {payload.mode === "idle" && <Idle clinic={clinic} now={now} />}
        {payload.mode === "enrolment" && (
          <section aria-label="Your details" className="space-y-8">
            <h1 className="font-display text-[48px] leading-tight sm:text-[56px]">
              Please check your details
            </h1>
            <div className="flex flex-col gap-8 sm:flex-row sm:items-start">
              {payload.photo && (
                <img
                  src={payload.photo}
                  alt=""
                  width={180}
                  height={180}
                  className="h-[180px] w-[180px] shrink-0 rounded-2xl bg-[#e8d2be] object-cover"
                />
              )}
              <dl className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-8 gap-y-4">
                <Row label="Name" value={payload.name || "—"} big />
                <Row label="Age" value={payload.age ?? "—"} />
                <Row label="Sex" value={payload.sex ?? "—"} />
                {payload.mobile && <Row label="Mobile" value={payload.mobile} />}
                {payload.email && <Row label="Email" value={payload.email} />}
              </dl>
            </div>
          </section>
        )}
        {payload.mode === "checkout" && (
          <section aria-label="Payment" className="space-y-8 text-center">
            <h1 className="font-display text-[48px] leading-tight sm:text-[56px]">
              Pay at the desk
            </h1>
            {payload.amount !== null && (
              <p>
                Consultation{" "}
                <span className="font-display text-[64px] leading-none">
                  {formatRupees(payload.amount)}
                </span>
              </p>
            )}
            {payload.qr && (
              <img
                src={payload.qr.src}
                alt="The clinic's payment QR code"
                className="mx-auto aspect-square w-[min(60vh,420px)] rounded-xl bg-white object-contain p-4"
              />
            )}
          </section>
        )}
        {payload.mode === "prescription" && (
          <section aria-label="Your medicines" className="space-y-10">
            {payload.medicines.length > 0 && (
              <div>
                <h1 className="font-display text-[48px] leading-tight sm:text-[56px]">
                  Your medicines
                </h1>
                <ol className="mt-5 space-y-5">
                  {payload.medicines.map((m, i) => (
                    <li key={i}>
                      <p className="font-semibold">{m.name}</p>
                      {m.instruction && <p>{m.instruction}</p>}
                    </li>
                  ))}
                </ol>
              </div>
            )}
            {payload.tests.length > 0 && (
              <div>
                <h2 className="font-display text-[48px] leading-tight">Tests to do</h2>
                <p className="mt-3">{payload.tests.join(" · ")}</p>
              </div>
            )}
            {payload.followUp && (
              <div>
                <h2 className="font-display text-[48px] leading-tight">Next visit</h2>
                <p className="mt-3">{payload.followUp}</p>
              </div>
            )}
            {payload.medicines.length === 0 && payload.tests.length === 0 && !payload.followUp && (
              <h1 className="font-display text-[48px] leading-tight">No medicines today</h1>
            )}
          </section>
        )}
        {payload.mode === "otp" && <OtpPhone payload={payload} clinic={clinic} />}
        {payload.mode === "consent" && <ConsentView payload={payload} />}
      </div>
    </div>
  );
}

function Row({ label, value, big }: { label: string; value: string; big?: boolean }) {
  return (
    <>
      <dt className="text-[#6b5650]">{label}</dt>
      <dd className={cn("min-w-0 [overflow-wrap:anywhere]", big && "text-[40px] font-semibold")}>
        {value}
      </dd>
    </>
  );
}

function Idle({ clinic, now }: { clinic: CounterClinic; now: Date }) {
  return (
    <section aria-label="Welcome" className="space-y-6 text-center">
      {clinic.name && (
        <p className="font-display text-[64px] leading-tight text-[#7a1f2b] sm:text-[80px]">
          {clinic.name}
        </p>
      )}
      <p className="text-[24px] text-[#6b5650]">For the patient at the desk</p>
      {clinic.tagline && <p className="text-[32px] italic">{clinic.tagline}</p>}
      <h1 className="font-display text-[48px] leading-tight">Welcome</h1>
      <p>{counterDate(now)}</p>
      {clinic.links.length > 0 && (
        <p className="text-[28px] text-[#6b5650] [overflow-wrap:anywhere]">
          {clinic.links.join(" · ")}
        </p>
      )}
    </section>
  );
}

/** The demo OTP as the patient's phone would show it (spec 10 D3). No SMS is ever sent. */
function OtpPhone({ payload, clinic }: { payload: OtpPayload; clinic: CounterClinic }) {
  return (
    <section aria-label="Patient's phone (demo — no SMS is sent)" className="space-y-6">
      <p className="text-[24px] font-semibold uppercase tracking-wide text-[#6b5650]">
        Patient's phone (demo — no SMS is sent)
      </p>
      <div className="mx-auto w-full max-w-[34rem] rounded-[2.5rem] border-[10px] border-[#2a1a17] bg-white px-8 py-10 shadow-lg">
        <p className="text-[22px] text-[#6b5650]">Message · {clinic.name || "the clinic"}</p>
        <p className="mt-4">Your code to share your records from other facilities:</p>
        <p
          className="mt-4 text-center font-display text-[72px] tracking-[0.2em] text-[#7a1f2b]"
          data-otp-code
        >
          {payload.code.slice(0, 3)} {payload.code.slice(3)}
        </p>
        <p className="mt-4 text-[22px] text-[#6b5650]">
          Valid for 5 minutes. Read it out only to the clinic desk.
        </p>
      </div>
    </section>
  );
}

const BIG_CHOICES = [PRESETS.all, PRESETS.recent, PRESETS.details] as const;

/** The consent screen the patient reads (spec 10 E1). Nothing is clickable: the desk presses. */
function ConsentView({ payload }: { payload: ConsentPayload }) {
  if (payload.step === "done") {
    return (
      <section aria-label="Sharing recorded" className="space-y-6">
        <h1 className="font-display text-[48px] leading-tight">Thank you</h1>
        <p>
          Your records from {payload.facility} are shared with the clinic
          {payload.until ? ` until ${payload.until}` : ""}, for your treatment.
        </p>
        <p className="text-[#6b5650]">You can stop sharing at any time — ask at the desk.</p>
      </section>
    );
  }
  if (payload.step === "declined") {
    return (
      <section aria-label="Not shared" className="space-y-6">
        <h1 className="font-display text-[48px] leading-tight">Nothing was shared</h1>
        <p>You chose not to share your records. That is fine — your care here does not change.</p>
      </section>
    );
  }
  const d = payload.detail;
  return (
    <section aria-label="Share your records?" className="space-y-8">
      <h1 className="font-display text-[44px] leading-tight sm:text-[52px]">
        Share your records from {payload.facility}?
      </h1>
      <p>
        {payload.asker}, asks to see them, for your treatment here. Tell the desk what you choose.
      </p>
      {payload.step === "choices" && (
        <ol className="space-y-4">
          {BIG_CHOICES.map((c, i) => (
            <li
              key={c.preset}
              className={cn(
                "rounded-2xl border-4 px-6 py-4",
                payload.selected === c.preset
                  ? "border-[#7a1f2b] bg-[#f3e3d3]"
                  : "border-[#e8d2be] bg-white",
              )}
            >
              <p className="font-semibold">
                {i + 1}. {c.title}
              </p>
              <p className="text-[24px] text-[#6b5650]">{c.hint}</p>
            </li>
          ))}
          <li className="rounded-2xl border-4 border-[#e8d2be] bg-white px-6 py-4 font-semibold">
            Or: Don't share
          </li>
        </ol>
      )}
      {payload.step === "detail" && d && (
        <dl className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-8 gap-y-4 text-[26px]">
          <Row label="Why" value="For your treatment at this clinic" />
          <Row label="Your details" value={d.details.join(", ") || "None"} />
          <Row label="Records" value={d.records.join(", ") || "None"} />
          <Row label="Sensitive records" value={d.sensitiveLeftOut ? "Left out" : "Shared"} />
          <Row label="From" value={d.from} />
          <Row label="For how long" value={d.duration} />
          <Row label="Who agrees" value={d.agreedBy} />
        </dl>
      )}
      {payload.step === "choices" && (
        <p className="text-[24px] text-[#6b5650]">
          In every choice: sensitive records (mental health, sexual and reproductive health, HIV)
          are left out, sharing lasts 30 days, and you can stop it at any time.
        </p>
      )}
    </section>
  );
}
