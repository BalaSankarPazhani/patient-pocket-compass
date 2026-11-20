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

function renderCard(a: FhirAppointment) {
  const actions = { pendingIds: new Set<string>(), run: vi.fn() };
  const visit = visitOf(a);
  render(
    <VisitActions
      visit={visit}
      role="front-desk"
      now={now}
      actions={actions as never}
      layout="card"
    />,
  );
  return { actions, visit };
}

describe("lane card actions", () => {
  it("flags an arrived visit with no Encounter instead of offering Check in", () => {
    const { actions, visit } = renderCard(appt("7", "arrived"));
    expect(screen.queryByRole("button", { name: /^Check in/ })).toBeNull();
    const fix = screen.getByRole("button", {
      name: "Visit record missing for Asha Rao. Check in again",
    });
    expect(fix.textContent).toContain("Visit record missing — check in again");
    fireEvent.click(fix);
    expect(actions.run).toHaveBeenCalledWith("check-in", visit);
  });

  it("still offers an ordinary Check in for a booked visit", () => {
    renderCard(appt("3", "booked"));
    expect(screen.getByRole("button", { name: "Check in Asha Rao" })).toBeTruthy();
    expect(screen.queryByText(/Visit record missing/)).toBeNull();
  });
});
