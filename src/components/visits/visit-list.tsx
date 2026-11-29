import { Link } from "@tanstack/react-router";

import { PatientAvatar } from "@/components/patients/patient-avatar";
import { StageChip } from "@/components/visits/stage-chip";
import { VisitActions } from "@/components/visits/visit-actions";
import type { Role } from "@/hooks/use-role";
import { useTempUnit } from "@/hooks/use-temp-unit";
import { formatClinicTime, formatDuration } from "@/lib/clinic-time";
import { patientAgeText, patientDisplayName, tokenInitials } from "@/lib/patient";
import type { useVisitActions } from "@/lib/visit-queries";
import {
  isRecallDue,
  recallMinutes,
  visitRecordMissing,
  waitingMinutes,
  type Visit,
} from "@/lib/visits";
import { vitalsLine } from "@/lib/vitals-entry";
import { cn } from "@/lib/utils";

type Variant = "queue" | "appointments";

/**
 * The table's columns from 1280 px (spec 12 C2): below that, the fixed columns (token, arrived,
 * waiting, status, the action) leave the patient and the reason too little room, so each visit is
 * a stacked row instead. Names wrap; they are never cut.
 */
const GRID: Record<Variant, string> = {
  queue: "xl:grid-cols-[4.5rem_minmax(0,2.2fr)_minmax(0,2fr)_6.5rem_6rem_10rem_minmax(10rem,auto)]",
  appointments:
    "xl:grid-cols-[4.5rem_6.5rem_minmax(0,2.2fr)_minmax(0,2fr)_6rem_10rem_minmax(10rem,auto)]",
};

const HEADERS: Record<Variant, string[]> = {
  queue: ["Token", "Patient", "Reason", "Arrived", "Waiting", "Status", ""],
  appointments: ["Token", "Time", "Patient", "Reason", "Type", "Status", ""],
};

function ageSex(visit: Visit): string {
  const p = visit.patient;
  if (!p) return "";
  const age = patientAgeText(p);
  const sex = p.gender === "male" ? "M" : p.gender === "female" ? "F" : "";
  return [age !== null ? `${age}y` : null, sex || null].filter(Boolean).join(" · ");
}

function PatientCell({ visit, from }: { visit: Visit; from: Variant }) {
  const name = visit.patient ? patientDisplayName(visit.patient) : "Unknown patient";
  return (
    <div className="flex min-w-0 items-center gap-3">
      <PatientAvatar patient={visit.patient} />
      <div className="min-w-0">
        {visit.patientId ? (
          <Link
            to="/patient/$id"
            params={{ id: visit.patientId }}
            search={{
              ...(from === "appointments" ? { from: "appointments" as const } : {}),
              // A visit with the doctor opens with its "Finish visit" bar.
              ...(visit.stage === "with-doctor" ? { visit: visit.id } : {}),
            }}
            className="block text-base font-medium leading-snug text-foreground underline-offset-4 [overflow-wrap:anywhere] hover:text-primary hover:underline"
          >
            {name}
          </Link>
        ) : (
          <span className="block text-base font-medium leading-snug [overflow-wrap:anywhere]">
            {name}
          </span>
        )}
        <span className="block text-sm text-muted-foreground">{ageSex(visit)}</span>
      </div>
    </div>
  );
}

/** The visit's vitals in one line, e.g. "BP 148/92 ▲ · HR 72 · 98.6 °F · SpO₂ 96 %". */
function VitalsLine({ visit }: { visit: Visit }) {
  const [tempUnit] = useTempUnit();
  const items = vitalsLine(visit.observations, tempUnit);
  if (items.length === 0) return null;
  return (
    <p className="mt-1 text-sm text-muted-foreground">
      <span className="sr-only">Vitals: </span>
      {items.map((item, i) => (
        <span key={`${item.label}-${i}`}>
          {/* The separator sits outside the no-wrap item, so the line can wrap between items. */}
          {i > 0 && <span aria-hidden="true"> · </span>}
          <span className={cn("whitespace-nowrap", item.flag && "font-medium text-primary")}>
            {item.label && `${item.label} `}
            {item.text}
            {item.flag && (
              <>
                <span aria-hidden="true">{item.flag === "H" ? " ▲" : " ▼"}</span>
                <span className="sr-only">{item.flag === "H" ? " (high)" : " (low)"}</span>
              </>
            )}
          </span>
        </span>
      ))}
    </p>
  );
}

/** "14 · FB": the token, and the patient's initials beneath it (spec 06 F). */
function TokenCell({ visit }: { visit: Visit }) {
  const initials = visit.token !== null && visit.patient ? tokenInitials(visit.patient) : "";
  return (
    <span
      className="self-start leading-none xl:self-center"
      aria-label={
        visit.token !== null ? `Token ${visit.token}${initials ? `, ${initials}` : ""}` : "No token"
      }
    >
      <span className="block font-display text-3xl text-foreground">{visit.token ?? "—"}</span>
      {initials && (
        <span className="mt-1 block text-sm font-medium tracking-wide text-muted-foreground">
          · {initials}
        </span>
      )}
    </span>
  );
}

/** Small label shown before a value only in the stacked (phone) layout. */
function MobileLabel({ children }: { children: string }) {
  return <span className="mr-1.5 text-sm text-muted-foreground xl:hidden">{children}</span>;
}

export function VisitList({
  visits,
  variant,
  role,
  now,
  actions,
  className,
}: {
  visits: Visit[];
  variant: Variant;
  role: Role;
  now: Date;
  actions: ReturnType<typeof useVisitActions>;
  className?: string;
}) {
  return (
    <div className={className}>
      <div
        aria-hidden="true"
        className={cn(
          "hidden gap-4 border-b border-border px-6 py-3 text-sm font-medium text-muted-foreground xl:grid",
          GRID[variant],
        )}
      >
        {HEADERS[variant].map((h, i) => (
          <span key={i} className={cn(i === HEADERS[variant].length - 1 && "text-right")}>
            {h}
          </span>
        ))}
      </div>
      <ul>
        {visits.map((v) => {
          const waiting = waitingMinutes(v, now);
          const faded = v.stage === "done" || v.stage === "no-show" || v.stage === "cancelled";
          return (
            <li
              key={v.id}
              className={cn(
                "grid grid-cols-[3.5rem_minmax(0,1fr)] items-center gap-x-4 gap-y-2 border-b border-border px-4 py-3 last:border-b-0 sm:px-6 xl:gap-y-0",
                GRID[variant],
                v.stage === "with-doctor" && "bg-primary/5",
                (v.stage === "ready" || isRecallDue(v, now)) && "bg-signal/10",
                visitRecordMissing(v) && "bg-destructive/5",
              )}
            >
              <TokenCell visit={v} />

              {variant === "appointments" && (
                <span className="text-base text-foreground">{formatClinicTime(v.start)}</span>
              )}

              <div className="col-start-2 xl:col-start-auto">
                <PatientCell visit={v} from={variant} />
              </div>

              <div className="col-start-2 min-w-0 xl:col-start-auto">
                <p
                  className={cn(
                    "line-clamp-2 text-base",
                    faded ? "text-muted-foreground" : "text-foreground",
                  )}
                >
                  {v.reason || "—"}
                </p>
                {v.stage === "sent-out" && (
                  <p className="mt-1 text-sm text-primary">
                    Sent out{v.recallReason ? `: ${v.recallReason}` : ""} ·{" "}
                    <span className={cn(isRecallDue(v, now) && "font-bold")}>
                      {isRecallDue(v, now)
                        ? "recall now"
                        : `recall in ${recallMinutes(v, now)} min`}
                    </span>
                  </p>
                )}
                <VitalsLine visit={v} />
              </div>

              {variant === "queue" ? (
                <>
                  <span className="col-start-2 text-base xl:col-start-auto">
                    <MobileLabel>Arrived</MobileLabel>
                    <span>{v.arrivedAt ? formatClinicTime(v.arrivedAt) : "—"}</span>
                  </span>
                  <span className="col-start-2 text-base xl:col-start-auto">
                    {waiting !== null ? (
                      <>
                        <MobileLabel>Waiting</MobileLabel>
                        <span className={cn(waiting >= 30 && "font-semibold text-primary")}>
                          {formatDuration(waiting)}
                        </span>
                      </>
                    ) : (
                      <span className="hidden text-muted-foreground xl:inline">—</span>
                    )}
                  </span>
                </>
              ) : (
                <span className="col-start-2 text-base xl:col-start-auto">
                  {v.type === "walk-in" ? "Walk-in" : "Booked"}
                </span>
              )}

              <span className="col-start-2 xl:col-start-auto">
                <StageChip stage={v.stage} due={isRecallDue(v, now)} />
              </span>

              <div className="col-span-2 xl:col-span-1">
                <VisitActions visit={v} role={role} now={now} actions={actions} />
              </div>
            </li>
          );
        })}
      </ul>
    </div>
  );
}
