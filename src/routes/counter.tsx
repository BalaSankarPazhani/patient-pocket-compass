import { useEffect } from "react";
import { createFileRoute } from "@tanstack/react-router";

import { PatientView } from "@/components/counter/patient-view";
import { emptyIdle, useCounterScreen } from "@/hooks/use-counter-screen";
import { useNow } from "@/hooks/use-now";
import { COUNTER_CHANNEL, isCounterMessage, type CounterMessage } from "@/lib/counter";

export const Route = createFileRoute("/counter")({
  head: () => ({
    meta: [{ title: "Counter · Phoenix" }, { name: "robots", content: "noindex" }],
  }),
  component: CounterPage,
});

/**
 * The second screen (spec 07 B3): only the patient view, no shell, no navigation. It fetches
 * nothing and remembers nothing; staff windows send it payloads over a BroadcastChannel (same
 * browser, same origin). The desk opens it from the shell, drags it to the external monitor and
 * presses F11.
 */
function CounterPage() {
  const now = useNow();
  const { payload, screen } = useCounterScreen(emptyIdle);

  useEffect(() => {
    if (typeof BroadcastChannel === "undefined") return;
    const channel = new BroadcastChannel(COUNTER_CHANNEL);
    const post = (m: CounterMessage) => channel.postMessage(m);
    channel.onmessage = (e: MessageEvent) => {
      if (!isCounterMessage(e.data)) return;
      const m = e.data;
      if (m.type === "hello") post({ type: "here" });
      else if (m.type === "show") screen.show(m.payload);
      else if (m.type === "clear") screen.clear(m.clinic);
      else if (m.type === "clinic") screen.setClinic(m.clinic);
    };
    // Announce, so open staff windows show "Counter screen connected" at once.
    post({ type: "here" });
    const bye = () => post({ type: "bye" });
    window.addEventListener("pagehide", bye);
    return () => {
      window.removeEventListener("pagehide", bye);
      bye();
      channel.close();
    };
  }, [screen]);

  return (
    <div className="flex min-h-screen bg-[#fbf5ea]">
      <PatientView payload={payload} now={now} />
    </div>
  );
}
