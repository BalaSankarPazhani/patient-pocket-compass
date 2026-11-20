import { useEffect, useState } from "react";
import * as DialogPrimitive from "@radix-ui/react-dialog";
import { ArrowLeft, MonitorUp } from "lucide-react";
import { toast } from "sonner";

import { PatientView } from "@/components/counter/patient-view";
import { useCounterScreen } from "@/hooks/use-counter-screen";
import { Button } from "@/components/ui/button";
import { useNow } from "@/hooks/use-now";
import { useShowToPatient } from "@/hooks/use-counter";
import type { CounterPayload } from "@/lib/counter";
import { cn } from "@/lib/utils";

/**
 * The patient view full-screen on this same screen (spec 07 B2): the desk turns the laptop round.
 * A small Back on the staff side (top-left) or Esc closes it; after 60 s without a new payload
 * it shows the idle screen.
 */
export function PatientViewOverlay({
  payload,
  onClose,
}: {
  payload: CounterPayload | null;
  onClose: () => void;
}) {
  return (
    <DialogPrimitive.Root open={payload !== null} onOpenChange={(open) => !open && onClose()}>
      <DialogPrimitive.Portal>
        <DialogPrimitive.Content
          aria-describedby={undefined}
          className="fixed inset-0 z-[200] overflow-y-auto bg-[#fbf5ea] focus:outline-none"
        >
          <DialogPrimitive.Title className="sr-only">Shown to the patient</DialogPrimitive.Title>
          {payload && <OverlayBody payload={payload} />}
          <DialogPrimitive.Close asChild>
            <Button
              variant="ghost"
              className="fixed left-2 top-2 h-9 px-2 text-sm text-[#6b5650] hover:bg-black/5"
            >
              <ArrowLeft /> Back
            </Button>
          </DialogPrimitive.Close>
        </DialogPrimitive.Content>
      </DialogPrimitive.Portal>
    </DialogPrimitive.Root>
  );
}

function OverlayBody({ payload }: { payload: CounterPayload }) {
  const now = useNow();
  const { payload: shown, screen } = useCounterScreen(payload);
  useEffect(() => {
    screen.show(payload);
  }, [payload, screen]);
  return (
    <div className="min-h-full pt-10">
      <PatientView payload={shown} now={now} />
    </div>
  );
}

/**
 * "Show to patient": sends the payload to the counter window when one answers within 300 ms,
 * otherwise opens the full-screen overlay. `getPayload` is called on click, so it shows exactly
 * what is on the staff screen at that moment.
 */
export function ShowToPatientButton({
  getPayload,
  label = "Show to patient",
  className,
  variant = "outline",
}: {
  getPayload: () => CounterPayload | null;
  label?: string;
  className?: string;
  variant?: "outline" | "ghost";
}) {
  const show = useShowToPatient();
  const [overlay, setOverlay] = useState<CounterPayload | null>(null);
  const [busy, setBusy] = useState(false);
  return (
    <>
      <Button
        type="button"
        variant={variant}
        className={cn("h-11 text-base", className)}
        disabled={busy}
        onClick={async () => {
          const payload = getPayload();
          if (!payload) return;
          setBusy(true);
          try {
            const where = await show(payload);
            if (where === "overlay") setOverlay(payload);
            else toast.success("Shown on the counter screen");
          } finally {
            setBusy(false);
          }
        }}
      >
        <MonitorUp /> {label}
      </Button>
      <PatientViewOverlay payload={overlay} onClose={() => setOverlay(null)} />
    </>
  );
}
