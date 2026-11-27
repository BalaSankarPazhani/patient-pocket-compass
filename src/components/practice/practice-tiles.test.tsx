import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import { PracticeTiles } from "./practice-tiles";
import type { PeriodSummary } from "@/lib/practice-stats";

const summary = (visits: number): PeriodSummary => ({
  visits,
  newPatients: 3,
  newShare: 3 / visits,
  medianWait: 22,
  waitBase: visits,
  medianConsult: 9,
  consultBase: visits,
  noShowRate: 0.08,
  noShowBase: 50,
  followUpsKept: 0.6,
  followUpBase: 20,
});

describe("the headline tiles (spec 12 B2)", () => {
  it("each tile shows as soon as its own data is in", () => {
    render(
      <PracticeTiles
        current={summary(120)}
        previous={summary(100)}
        days={30}
        ready={{ visits: false, newPatients: false, noShows: true, followUps: true }}
      />,
    );
    expect(screen.getByText("No-show rate")).toBeInTheDocument();
    expect(screen.getByText("Follow-ups kept")).toBeInTheDocument();
    expect(screen.queryByText("Visits")).toBeNull();
    expect(screen.getByLabelText("Visits: loading")).toBeInTheDocument();
    expect(screen.getByLabelText("New patients: loading")).toBeInTheDocument();
  });

  it("visits, wait and consult come together; new patients waits for who came before", () => {
    render(
      <PracticeTiles
        current={summary(120)}
        previous={summary(100)}
        days={30}
        ready={{ visits: true, newPatients: false, noShows: false, followUps: false }}
      />,
    );
    for (const label of ["Visits", "Median wait", "Median consult"]) {
      expect(screen.getByText(label)).toBeInTheDocument();
    }
    expect(screen.getByText("120")).toBeInTheDocument();
    expect(screen.getByLabelText("New patients: loading")).toBeInTheDocument();
  });
});
