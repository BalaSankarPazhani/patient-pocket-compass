import { useId, useState } from "react";
import { LogOut } from "lucide-react";

import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  RECALL_MINUTES,
  SEND_OUT_NOTE_MAX,
  SEND_OUT_REASONS,
  type SendOut,
  type SendOutReason,
} from "@/lib/visits";
import { cn } from "@/lib/utils";

const chip = (on: boolean) =>
  cn(
    "inline-flex min-h-11 items-center rounded-full border px-4 text-base",
    "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
    on
      ? "border-primary bg-primary text-primary-foreground"
      : "border-border bg-card text-foreground hover:bg-muted",
  );

/**
 * "Send out" (spec 06 E): why the patient steps out (nebulisation, observation after an injection,
 * a rapid test, dilation drops, other) and when to call them back. The queue shows a countdown and
 * puts them first for the doctor once it is due.
 */
export function SendOutDialog({
  name,
  open,
  onOpenChange,
  onSend,
}: {
  name: string;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onSend: (out: SendOut) => void;
}) {
  const id = useId();
  const [reason, setReason] = useState<SendOutReason | null>(null);
  const [note, setNote] = useState("");
  const [minutes, setMinutes] = useState<number>(15);
  const [tried, setTried] = useState(false);
  const missing = !reason || (reason === "Other" && !note.trim());

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-lg">
        <DialogHeader>
          <DialogTitle className="font-display text-2xl">Send out {name}</DialogTitle>
          <DialogDescription className="text-base">
            The patient waits outside and is called back in.
          </DialogDescription>
        </DialogHeader>
        <div className="space-y-5">
          <div className="space-y-2">
            <p id={`${id}-why`} className="text-base font-medium">
              For
            </p>
            <div role="radiogroup" aria-labelledby={`${id}-why`} className="flex flex-wrap gap-2">
              {SEND_OUT_REASONS.map((r) => (
                <button
                  key={r}
                  type="button"
                  role="radio"
                  aria-checked={reason === r}
                  onClick={() => setReason(r)}
                  className={chip(reason === r)}
                >
                  {r}
                </button>
              ))}
            </div>
            <Label htmlFor={`${id}-note`} className="block pt-1 text-base">
              Details{" "}
              <span className="text-sm font-normal text-muted-foreground">
                {reason === "Other" ? "required for Other" : "optional · e.g. NS1 rapid test"}
              </span>
            </Label>
            <Input
              id={`${id}-note`}
              value={note}
              maxLength={SEND_OUT_NOTE_MAX}
              onChange={(e) => setNote(e.target.value)}
              className="h-11 text-base md:text-base"
            />
          </div>
          <div className="space-y-2">
            <p id={`${id}-when`} className="text-base font-medium">
              Recall in
            </p>
            <div role="radiogroup" aria-labelledby={`${id}-when`} className="flex flex-wrap gap-2">
              {RECALL_MINUTES.map((m) => (
                <button
                  key={m}
                  type="button"
                  role="radio"
                  aria-checked={minutes === m}
                  onClick={() => setMinutes(m)}
                  className={chip(minutes === m)}
                >
                  {m} min
                </button>
              ))}
            </div>
          </div>
          {tried && missing && (
            <p className="text-sm text-destructive">
              {reason
                ? "Write what the patient is sent out for."
                : "Choose what the patient is sent out for."}
            </p>
          )}
        </div>
        <DialogFooter className="gap-2">
          <Button
            type="button"
            variant="outline"
            className="h-12 px-5 text-base"
            onClick={() => onOpenChange(false)}
          >
            Go back
          </Button>
          <Button
            type="button"
            className="h-12 px-5 text-base"
            onClick={() => {
              setTried(true);
              if (missing) return;
              onSend({ reason: reason!, note, minutes });
            }}
          >
            <LogOut /> Send out
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
