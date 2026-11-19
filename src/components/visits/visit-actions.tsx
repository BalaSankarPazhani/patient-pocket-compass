import { useNavigate } from "@tanstack/react-router";
import {
  Ban,
  DoorOpen,
  Loader2,
  LogIn,
  MoreHorizontal,
  Send,
  UserX,
  CheckCheck,
} from "lucide-react";

import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import type { Role } from "@/hooks/use-role";
import { patientDisplayName } from "@/lib/patient";
import type { useVisitActions } from "@/lib/visit-queries";
import { canCheckIn, canMarkNoShow, type Visit } from "@/lib/visits";

type Actions = ReturnType<typeof useVisitActions>;

/** Opens the patient page for a visit the doctor is seeing; it shows the "Finish visit" bar. */
export function useOpenVisit() {
  const navigate = useNavigate();
  return (visit: Visit) => {
    if (!visit.patientId) return;
    void navigate({
      to: "/patient/$id",
      params: { id: visit.patientId },
      search: { visit: visit.id },
    });
  };
}

/**
 * The buttons a row offers the current role. Front desk: Check in, Send to doctor, and No-show /
 * Cancel for booked visits. Doctor: Call in (opens the patient) and Finish visit.
 */
export function VisitActions({
  visit,
  role,
  now,
  actions,
}: {
  visit: Visit;
  role: Role;
  now: Date;
  actions: Actions;
}) {
  const openVisit = useOpenVisit();
  const pending = actions.pendingIds.has(visit.id);
  const who = visit.patient ? patientDisplayName(visit.patient) : "patient";
  const spinner = pending ? <Loader2 className="animate-spin" /> : null;
  const big = "h-11 px-4 text-base";

  if (role === "front-desk") {
    const checkIn = canCheckIn(visit, now);
    const noShow = canMarkNoShow(visit, now);
    const booked = visit.stage === "booked";
    return (
      <div className="flex items-center justify-end gap-1">
        {checkIn && (
          <Button
            className={big}
            disabled={pending}
            onClick={() => actions.run("check-in", visit)}
            aria-label={`Check in ${who}`}
          >
            {spinner ?? <LogIn />} Check in
          </Button>
        )}
        {visit.stage === "front-desk" && visit.encounter && (
          <Button
            className={big}
            disabled={pending}
            onClick={() => actions.run("send-to-doctor", visit)}
            aria-label={`Send ${who} to the doctor`}
          >
            {spinner ?? <Send />} Send to doctor
          </Button>
        )}
        {booked && (
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button
                variant="outline"
                className="h-11 w-11 p-0"
                disabled={pending}
                aria-label={`More actions for ${who}`}
              >
                <MoreHorizontal />
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end">
              {noShow && (
                <DropdownMenuItem
                  className="min-h-11 text-base"
                  onSelect={() => actions.run("no-show", visit)}
                >
                  <UserX /> Mark no-show
                </DropdownMenuItem>
              )}
              <DropdownMenuItem
                className="min-h-11 text-base text-destructive focus:text-destructive"
                onSelect={() => actions.run("cancel", visit)}
              >
                <Ban /> Cancel appointment
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
        )}
      </div>
    );
  }

  const callable = (visit.stage === "ready" || visit.stage === "front-desk") && visit.encounter;
  return (
    <div className="flex items-center justify-end gap-1">
      {callable && (
        <Button
          className={big}
          disabled={pending}
          onClick={() => {
            actions.run("call-in", visit);
            openVisit(visit);
          }}
          aria-label={`Call in ${who}`}
        >
          {spinner ?? <DoorOpen />} Call in
        </Button>
      )}
      {visit.stage === "with-doctor" && (
        <Button
          variant="outline"
          className={big}
          disabled={pending}
          onClick={() => actions.run("finish", visit)}
          aria-label={`Finish visit for ${who}`}
        >
          {spinner ?? <CheckCheck />} Finish visit
        </Button>
      )}
    </div>
  );
}
