import { Link } from "@tanstack/react-router";

import { PatientAvatar } from "@/components/patients/patient-avatar";
import { StageChip } from "@/components/visits/stage-chip";
import { VisitActions } from "@/components/visits/visit-actions";
import type { Role } from "@/hooks/use-role";
import { formatClinicTime, formatDuration } from "@/lib/clinic-time";
import { ageInYears, patientDisplayName } from "@/lib/patient";
import type { useVisitActions } from "@/lib/visit-queries";
import { waitingMinutes, type Visit } from "@/lib/visits";
import { cn } from "@/lib/utils";

type Variant = "queue" | "appointments";

const GRID: Record<Variant, string> = {
  queue: "md:grid-cols-[4.5rem_minmax(0,2.2fr)_minmax(0,2fr)_6.5rem_6rem_10rem_minmax(10rem,auto)]",
  appointments:
    "md:grid-cols-[4.5rem_6.5rem_minmax(0,2.2fr)_minmax(0,2fr)_6rem_10rem_minmax(10rem,auto)]",
};

const HEADERS: Record<Variant, string[]> = {
  queue: ["Token", "Patient", "Reason", "Arrived", "Waiting", "Status", ""],
  appointments: ["Token", "Time", "Patient", "Reason", "Type", "Status", ""],
};

function ageSex(visit: Visit): string {
  const p = visit.patient;
  if (!p) return "";
  const age = ageInYears(p.birthDate);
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
            className="block truncate text-base font-medium text-foreground underline-offset-4 hover:text-primary hover:underline"
          >
            {name}
          </Link>
        ) : (
          <span className="block truncate text-base font-medium">{name}</span>
        )}
        <span className="block text-sm text-muted-foreground">{ageSex(visit)}</span>
      </div>
    </div>
  );
}

/** Small label shown before a value only in the stacked (phone) layout. */
function MobileLabel({ children }: { children: string }) {
  return <span className="mr-1.5 text-sm text-muted-foreground md:hidden">{children}</span>;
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
          "hidden gap-4 border-b border-border px-6 py-3 text-sm font-medium text-muted-foreground md:grid",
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
                "grid grid-cols-[3.5rem_minmax(0,1fr)] items-center gap-x-4 gap-y-2 border-b border-border px-4 py-3 last:border-b-0 sm:px-6 md:gap-y-0",
                GRID[variant],
                v.stage === "with-doctor" && "bg-primary/5",
                v.stage === "ready" && "bg-signal/10",
              )}
            >
              <span
                className="self-start font-display text-3xl leading-none text-foreground md:self-center"
                aria-label={v.token !== null ? `Token ${v.token}` : "No token"}
              >
                {v.token ?? "—"}
              </span>

              {variant === "appointments" && (
                <span className="font-mono text-base text-foreground">
                  {formatClinicTime(v.start)}
                </span>
              )}

              <div className="col-start-2 md:col-start-auto">
                <PatientCell visit={v} from={variant} />
              </div>

              <p
                className={cn(
                  "col-start-2 line-clamp-2 text-base md:col-start-auto",
                  faded ? "text-muted-foreground" : "text-foreground",
                )}
              >
                {v.reason || "—"}
              </p>

              {variant === "queue" ? (
                <>
                  <span className="col-start-2 text-base md:col-start-auto">
                    <MobileLabel>Arrived</MobileLabel>
                    <span className="font-mono">
                      {v.arrivedAt ? formatClinicTime(v.arrivedAt) : "—"}
                    </span>
                  </span>
                  <span className="col-start-2 text-base md:col-start-auto">
                    {waiting !== null ? (
                      <>
                        <MobileLabel>Waiting</MobileLabel>
                        <span
                          className={cn("font-mono", waiting >= 30 && "font-semibold text-primary")}
                        >
                          {formatDuration(waiting)}
                        </span>
                      </>
                    ) : (
                      <span className="hidden text-muted-foreground md:inline">—</span>
                    )}
                  </span>
                </>
              ) : (
                <span className="col-start-2 text-base md:col-start-auto">
                  {v.type === "walk-in" ? "Walk-in" : "Booked"}
                </span>
              )}

              <span className="col-start-2 md:col-start-auto">
                <StageChip stage={v.stage} />
              </span>

              <div className="col-span-2 md:col-span-1">
                <VisitActions visit={v} role={role} now={now} actions={actions} />
              </div>
            </li>
          );
        })}
      </ul>
    </div>
  );
}
