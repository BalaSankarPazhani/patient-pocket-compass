import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { renderToString } from "react-dom/server";
import { describe, expect, it } from "vitest";

import { useRole } from "./use-role";
import { ShellContext, type ShellInfo } from "@/lib/shell";

function Probe() {
  return <span>{useRole() ?? "none"}</span>;
}

const serverRender = (shell: ShellInfo) =>
  renderToString(
    <QueryClientProvider client={new QueryClient()}>
      <ShellContext.Provider value={shell}>
        <Probe />
      </ShellContext.Provider>
    </QueryClientProvider>,
  );

describe("the role in the server's HTML (spec 12 B3)", () => {
  it("is the session the server read from the cookie, so the header renders whole", () => {
    const session = { role: "doctor" as const, name: "Dr. Anu Darshini", exp: 1, clock: null };
    expect(serverRender({ session, clinic: null })).toContain("doctor");
    expect(serverRender({ session: { ...session, role: "frontdesk" }, clinic: null })).toContain(
      "front-desk",
    );
  });

  it("is none without a session (signed out, public pages)", () => {
    expect(serverRender({ session: null, clinic: null })).toContain("none");
  });
});
