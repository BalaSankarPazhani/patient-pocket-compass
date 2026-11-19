import { useMemo } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useNavigate } from "@tanstack/react-router";
import { CheckCheck, Loader2 } from "lucide-react";

import { StageChip } from "@/components/visits/stage-chip";
import { Button } from "@/components/ui/button";
import { useNow } from "@/hooks/use-now";
import { useRole } from "@/hooks/use-role";
import { clinicDate, formatClinicTime, formatDuration, minutesBetween } from "@/lib/clinic-time";
import { dayVisitsQuery, useVisitActions } from "@/lib/visit-queries";
import { toVisits } from "@/lib/visits";

/**
 * The visit the doctor is seeing, pinned above the patient page: token, status, reason and
 * Finish visit. Reads today's queue query (shared cache, so opening it from the queue costs no
 * request). Shows nothing for a visit that isn't today's.
 */
export function VisitBar({ appointmentId }: { appointmentId: string }) {
  const now = useNow();
  const [role] = useRole();
  const queryClient = useQueryClient();
  const navigate = useNavigate();
  const actions = useVisitActions();
  const query = useQuery(dayVisitsQuery(clinicDate(now), queryClient, true));
  const visit = useMemo(
    () => (query.data ? toVisits(query.data).find((v) => v.id === appointmentId) : undefined),
    [query.data, appointmentId],
  );
  if (!visit) return null;

  const pending = actions.pendingIds.has(visit.id);
  const since = visit.calledInAt;
  const finish = async () => {
    try {
      await actions.runAsync("finish", visit);
      void navigate({ to: "/" });
    } catch {
      // The mutation already rolled back and told the user.
    }
  };

  return (
    <div
      role="region"
      aria-label="Current visit"
      className="sticky top-0 z-20 border-b border-primary/20 bg-[#f7e9e4]/95 backdrop-blur"
    >
      <div className="mx-auto flex max-w-6xl flex-wrap items-center gap-x-5 gap-y-2 px-4 py-3 sm:px-6">
        <span className="font-display text-3xl leading-none text-foreground">
          <span className="sr-only">Token </span>
          {visit.token ?? "—"}
        </span>
        <StageChip stage={visit.stage} />
        <span className="min-w-0 flex-1 text-base text-foreground">
          <span className="line-clamp-1">{visit.reason}</span>
          {visit.stage === "with-doctor" && since && (
            <span className="block text-sm text-muted-foreground">
              With doctor since {formatClinicTime(since)} ·{" "}
              {formatDuration(minutesBetween(since, now))}
            </span>
          )}
        </span>
        {role === "doctor" && visit.stage === "with-doctor" && (
          <Button className="h-12 px-5 text-base" disabled={pending} onClick={() => void finish()}>
            {pending ? <Loader2 className="animate-spin" /> : <CheckCheck />} Finish visit
          </Button>
        )}
      </div>
    </div>
  );
}
