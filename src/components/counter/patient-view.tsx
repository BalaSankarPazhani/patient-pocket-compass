import { useEffect, useRef, useState } from "react";

import { formatRupees } from "@/lib/checkout";
import {
  counterDate,
  createCounterScreen,
  idlePayload,
  type CounterClinic,
  type CounterPayload,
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

/**
 * Drives a PatientView from messages: shows each payload and returns to idle after 60 s or on
 * Clear. Used by the overlay and by the /counter window.
 */
export function useCounterScreen(initial: CounterPayload) {
  const [payload, setPayload] = useState<CounterPayload>(initial);
  const screen = useRef<ReturnType<typeof createCounterScreen> | null>(null);
  if (!screen.current) screen.current = createCounterScreen(setPayload, undefined, initial.clinic);
  useEffect(() => () => screen.current?.dispose(), []);
  return { payload, screen: screen.current };
}

export const emptyClinic: CounterClinic = { name: "", tagline: "", links: [] };
export const emptyIdle = idlePayload(emptyClinic);
