import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

import { VisitActions } from "@/components/visits/visit-actions";
import { TOKEN_SYSTEM, toVisits, type FhirAppointment } from "@/lib/visits";

vi.mock("@tanstack/react-router", () => ({ useNavigate: () => vi.fn() }));

const now = new Date("2026-11-20T11:00:00+05:30");
const appt = (id: string, status: FhirAppointment["status"]): FhirAppointment => ({
  resourceType: "Appointment",
  id,
  status,
  identifier: [{ system: TOKEN_SYSTEM, value: `2026-11-20/${id}` }],
  start: "2026-11-20T10:00:00+05:30",
  participant: [{ actor: { reference: `Patient/p-${id}` }, status: "accepted" }],
});
const visitOf = (a: FhirAppointment) =>
  toVisits({
    appointments: [a],
    encounters: [],
    patients: [{ resourceType: "Patient", id: `p-${a.id}`, name: [{ text: "Asha Rao" }] }],
  })[0]!;

function renderActions(a: FhirAppointment, layout: "card" | "row") {
  const actions = { pendingIds: new Set<string>(), run: vi.fn() };
  const visit = visitOf(a);
  render(
    <VisitActions
      visit={visit}
      role="front-desk"
      now={now}
      actions={actions as never}
      layout={layout}
    />,
  );
  return { actions, visit };
}

describe.each(["card", "row"] as const)("front-desk actions (%s)", (layout) => {
  it("flags an arrived visit with no Encounter: a red line above Check in again", () => {
    const { actions, visit } = renderActions(appt("7", "arrived"), layout);
    expect(screen.queryByRole("button", { name: "Check in Asha Rao" })).toBeNull();
    const again = screen.getByRole("button", { name: "Check in Asha Rao again" });
    expect(again.textContent?.trim()).toBe("Check in again");
    const note = screen.getByText("Visit record missing");
    expect(note.className).toContain("text-destructive");
    expect(again.getAttribute("aria-describedby")).toBe(note.id);
    fireEvent.click(again);
    expect(actions.run).toHaveBeenCalledWith("check-in", visit);
  });

  it("still offers an ordinary Check in for a booked visit", () => {
    renderActions(appt("3", "booked"), layout);
    expect(screen.getByRole("button", { name: "Check in Asha Rao" })).toBeTruthy();
    expect(screen.queryByText(/Visit record missing/)).toBeNull();
  });
});
