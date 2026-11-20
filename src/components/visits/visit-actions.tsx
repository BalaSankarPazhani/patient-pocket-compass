import { useId, useState } from "react";
import {
  Activity,
  Ban,
  PencilLine,
  DoorOpen,
  Loader2,
  LogIn,
  MoreHorizontal,
  UserX,
  CheckCheck,
  Receipt,
  TriangleAlert,
} from "lucide-react";

import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { CheckoutPanel } from "@/components/visits/checkout-panel";
import { RecordVitalsDialog } from "@/components/visits/record-vitals-dialog";
import { useOpenVisit } from "@/hooks/use-open-visit";
import type { Role } from "@/hooks/use-role";
import { patientDisplayName } from "@/lib/patient";
import type { useVisitActions } from "@/lib/visit-queries";
import { canCheckIn, canMarkNoShow, visitRecordMissing, type Visit } from "@/lib/visits";
import { cn } from "@/lib/utils";

type Actions = ReturnType<typeof useVisitActions>;

/**
 * The buttons a row offers the current role. Front desk: Check in, Record vitals (which also
 * sends the patient to the doctor) or, for urgent cases, Send without vitals, Edit vitals while
 * the patient is ready for the doctor, Checkout once the doctor has finished, and No-show /
 * Cancel for booked visits. Doctor: Call in (opens the patient) and Finish visit (opens the
 * patient page with its Finish visit panel — never a finish without notes).
 */
export function VisitActions({
  visit,
  role,
  now,
  actions,
  layout = "row",
}: {
  visit: Visit;
  role: Role;
  now: Date;
  actions: Actions;
  /**
   * "card": a swimlane card (spec 07 A) — one primary button for the desk's next step, and the
   * rarer actions (no-show, cancel, send without vitals, edit vitals) in a "More" menu.
   */
  layout?: "row" | "card";
}) {
  const openVisit = useOpenVisit();
  const [vitalsOpen, setVitalsOpen] = useState(false);
  const [editOpen, setEditOpen] = useState(false);
  const [confirmSend, setConfirmSend] = useState(false);
  const [checkoutOpen, setCheckoutOpen] = useState(false);
  const pending = actions.pendingIds.has(visit.id);
  const who = visit.patient ? patientDisplayName(visit.patient) : "patient";
  const spinner = pending ? <Loader2 className="animate-spin" /> : null;
  const big = "h-11 px-4 text-base";

  if (role === "front-desk" && layout === "card") {
    return (
      <DeskCardActions
        visit={visit}
        now={now}
        actions={actions}
        who={who}
        pending={pending}
        spinner={spinner}
      />
    );
  }

  if (role === "front-desk") {
    const checkIn = canCheckIn(visit, now);
    const noShow = canMarkNoShow(visit, now);
    const booked = visit.stage === "booked";
    return (
      <div className="flex items-center justify-end gap-1">
        {visitRecordMissing(visit) ? (
          <MissingRecordAction
            visit={visit}
            now={now}
            actions={actions}
            who={who}
            pending={pending}
            spinner={spinner}
            className={big}
            align="end"
          />
        ) : (
          checkIn && (
            <Button
              className={big}
              disabled={pending}
              onClick={() => actions.run("check-in", visit)}
              aria-label={`Check in ${who}`}
            >
              {spinner ?? <LogIn />} Check in
            </Button>
          )
        )}
        {visit.stage === "front-desk" && visit.encounter && (
          // Stacked, so the action column keeps the width of one button and rows stay aligned.
          <div className="flex flex-col items-end gap-0.5">
            <Button
              className={big}
              disabled={pending}
              onClick={() => setVitalsOpen(true)}
              aria-label={`Record vitals for ${who}`}
            >
              {spinner ?? <Activity />} Record vitals
            </Button>
            <Button
              variant="ghost"
              className="h-10 px-2 text-sm font-normal text-muted-foreground"
              disabled={pending}
              onClick={() => setConfirmSend(true)}
              aria-label={`Send ${who} to the doctor without vitals`}
            >
              Send without vitals
            </Button>
          </div>
        )}
        {visit.stage === "checkout" && (
          <Button
            className={big}
            disabled={pending}
            onClick={() => setCheckoutOpen(true)}
            aria-label={`Check out ${who}`}
          >
            {spinner ?? <Receipt />} Checkout
          </Button>
        )}
        {(checkoutOpen || visit.stage === "checkout") && (
          <CheckoutPanel
            visit={visit}
            open={checkoutOpen}
            onOpenChange={setCheckoutOpen}
            now={now}
          />
        )}
        {/* Mounted while open even if the row moves on, so a failed save keeps its values. */}
        {(vitalsOpen || (visit.stage === "front-desk" && visit.encounter)) && (
          <RecordVitalsDialog visit={visit} open={vitalsOpen} onOpenChange={setVitalsOpen} />
        )}
        {/* Correcting vitals: only until the doctor calls the patient in. */}
        {visit.stage === "ready" && visit.encounter && visit.observations.length > 0 && (
          <Button
            variant="outline"
            className={big}
            disabled={pending}
            onClick={() => setEditOpen(true)}
            aria-label={`Edit vitals for ${who}`}
          >
            {spinner ?? <PencilLine />} Edit vitals
          </Button>
        )}
        {(editOpen || (visit.stage === "ready" && visit.encounter)) && (
          <RecordVitalsDialog
            visit={visit}
            open={editOpen}
            onOpenChange={setEditOpen}
            mode="edit"
          />
        )}
        <AlertDialog open={confirmSend} onOpenChange={setConfirmSend}>
          <AlertDialogContent>
            <AlertDialogHeader>
              <AlertDialogTitle>Send {who} without vitals?</AlertDialogTitle>
              <AlertDialogDescription className="text-base">
                For urgent cases. The doctor will see no vitals for this visit, and they can't be
                added from the desk afterwards.
              </AlertDialogDescription>
            </AlertDialogHeader>
            <AlertDialogFooter>
              <AlertDialogCancel className="h-11 text-base">Go back</AlertDialogCancel>
              <AlertDialogAction
                className="h-11 text-base"
                onClick={() => actions.run("send-to-doctor", visit)}
              >
                Send to doctor
              </AlertDialogAction>
            </AlertDialogFooter>
          </AlertDialogContent>
        </AlertDialog>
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

  const callable =
    (visit.stage === "ready" || visit.stage === "front-desk" || visit.stage === "sent-out") &&
    visit.encounter;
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
          onClick={() => openVisit(visit, { finish: true })}
          aria-label={`Finish visit for ${who}`}
        >
          {spinner ?? <CheckCheck />} Finish visit
        </Button>
      )}
    </div>
  );
}

/**
 * An arrived visit with no Encounter (bad data — its create failed or it was deleted): a small red
 * "Visit record missing" line above "Check in again", which creates just the Encounter. Used by
 * the list's row and the lane card instead of the ordinary Check in.
 */
function MissingRecordAction({
  visit,
  now,
  actions,
  who,
  pending,
  spinner,
  className,
  align,
}: {
  visit: Visit;
  now: Date;
  actions: Actions;
  who: string;
  pending: boolean;
  spinner: React.ReactNode;
  className: string;
  align: "end" | "stretch";
}) {
  const noteId = useId();
  return (
    <div
      className={cn("flex flex-col gap-1", align === "end" ? "items-end" : "w-full items-stretch")}
    >
      <p
        id={noteId}
        className="flex items-center gap-1 text-xs font-medium leading-tight text-destructive"
      >
        <TriangleAlert className="size-3.5 shrink-0" aria-hidden="true" /> Visit record missing
      </p>
      <Button
        className={className}
        disabled={pending || !canCheckIn(visit, now)}
        onClick={() => actions.run("check-in", visit)}
        aria-label={`Check in ${who} again`}
        aria-describedby={noteId}
      >
        {spinner ?? <LogIn />} Check in again
      </Button>
    </div>
  );
}

/**
 * A swimlane card's actions: at most one primary button (Check in · Record vitals · Checkout) and
 * a "More" menu for the rest. The same dialogs and single FHIR writes as the list's row.
 */
function DeskCardActions({
  visit,
  now,
  actions,
  who,
  pending,
  spinner,
}: {
  visit: Visit;
  now: Date;
  actions: Actions;
  who: string;
  pending: boolean;
  spinner: React.ReactNode;
}) {
  const [vitalsOpen, setVitalsOpen] = useState(false);
  const [editOpen, setEditOpen] = useState(false);
  const [confirmSend, setConfirmSend] = useState(false);
  const [checkoutOpen, setCheckoutOpen] = useState(false);
  const checkIn = canCheckIn(visit, now);
  const noShow = canMarkNoShow(visit, now);
  const booked = visit.stage === "booked";
  // Arrived with no Encounter is bad data: flag it instead of offering an ordinary Check in.
  const missing = visitRecordMissing(visit);
  const atDesk = visit.stage === "front-desk" && Boolean(visit.encounter);
  const canEditVitals =
    visit.stage === "ready" && Boolean(visit.encounter) && visit.observations.length > 0;
  const hasMore = booked || atDesk || canEditVitals;
  const primary = "relative z-10 h-10 w-full px-3 text-sm";

  return (
    <div className="flex items-center">
      {missing ? (
        <MissingRecordAction
          visit={visit}
          now={now}
          actions={actions}
          who={who}
          pending={pending}
          spinner={spinner}
          className={primary}
          align="stretch"
        />
      ) : (
        checkIn && (
          <Button
            className={primary}
            disabled={pending}
            onClick={() => actions.run("check-in", visit)}
            aria-label={`Check in ${who}`}
          >
            {spinner ?? <LogIn />} Check in
          </Button>
        )
      )}
      {atDesk && (
        <Button
          className={primary}
          disabled={pending}
          onClick={() => setVitalsOpen(true)}
          aria-label={`Record vitals for ${who}`}
        >
          {spinner ?? <Activity />} Record vitals
        </Button>
      )}
      {visit.stage === "checkout" && (
        <Button
          className={primary}
          disabled={pending}
          onClick={() => setCheckoutOpen(true)}
          aria-label={`Check out ${who}`}
        >
          {spinner ?? <Receipt />} Checkout
        </Button>
      )}
      {hasMore && (
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button
              variant="ghost"
              // Top-right corner of the card (the card is the positioning parent).
              className="absolute right-1 top-1 z-10 h-10 w-10 p-0"
              disabled={pending}
              aria-label={`More actions for ${who}`}
            >
              <MoreHorizontal />
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end">
            {atDesk && (
              <DropdownMenuItem
                className="min-h-11 text-base"
                onSelect={() => setConfirmSend(true)}
              >
                <DoorOpen /> Send without vitals
              </DropdownMenuItem>
            )}
            {canEditVitals && (
              <DropdownMenuItem className="min-h-11 text-base" onSelect={() => setEditOpen(true)}>
                <PencilLine /> Edit vitals
              </DropdownMenuItem>
            )}
            {booked && noShow && (
              <DropdownMenuItem
                className="min-h-11 text-base"
                onSelect={() => actions.run("no-show", visit)}
              >
                <UserX /> Mark no-show
              </DropdownMenuItem>
            )}
            {booked && (
              <DropdownMenuItem
                className="min-h-11 text-base text-destructive focus:text-destructive"
                onSelect={() => actions.run("cancel", visit)}
              >
                <Ban /> Cancel appointment
              </DropdownMenuItem>
            )}
          </DropdownMenuContent>
        </DropdownMenu>
      )}
      {(checkoutOpen || visit.stage === "checkout") && (
        <CheckoutPanel visit={visit} open={checkoutOpen} onOpenChange={setCheckoutOpen} now={now} />
      )}
      {(vitalsOpen || atDesk) && (
        <RecordVitalsDialog visit={visit} open={vitalsOpen} onOpenChange={setVitalsOpen} />
      )}
      {(editOpen || (visit.stage === "ready" && visit.encounter)) && (
        <RecordVitalsDialog visit={visit} open={editOpen} onOpenChange={setEditOpen} mode="edit" />
      )}
      <AlertDialog open={confirmSend} onOpenChange={setConfirmSend}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Send {who} without vitals?</AlertDialogTitle>
            <AlertDialogDescription className="text-base">
              For urgent cases. The doctor will see no vitals for this visit, and they can't be
              added from the desk afterwards.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel className="h-11 text-base">Go back</AlertDialogCancel>
            <AlertDialogAction
              className="h-11 text-base"
              onClick={() => actions.run("send-to-doctor", visit)}
            >
              Send to doctor
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}
