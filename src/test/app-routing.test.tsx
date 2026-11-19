import { QueryClient } from "@tanstack/react-query";
import { createRouter, rootRouteId } from "@tanstack/react-router";
import { describe, expect, it } from "vitest";

import { routeTree } from "@/routeTree.gen";

// Match routes without running loaders or rendering: loaders may need a server or
// network the test run lacks, and jsdom never loads the stylesheets React waits on.
describe("App routing", () => {
  it("matches a page for / instead of falling back to not found", () => {
    const router = createRouter({ routeTree, context: { queryClient: new QueryClient() } });

    const matches = router.matchRoutes("/");

    expect(matches.at(-1)?.routeId).not.toBe(rootRouteId);
  });
});

describe("Stage 2 routes", () => {
  it.each([
    ["/", "/"],
    ["/patients", "/patients"],
    ["/appointments", "/appointments"],
  ])("matches %s to its page", (path, routeId) => {
    const router = createRouter({ routeTree, context: { queryClient: new QueryClient() } });
    expect(router.matchRoutes(path).at(-1)?.routeId).toBe(routeId);
  });
});

describe("Patient details routing", () => {
  it("matches /patient/:id to the details page", () => {
    const router = createRouter({ routeTree, context: { queryClient: new QueryClient() } });
    const matches = router.matchRoutes("/patient/abc-123");
    expect(matches.at(-1)?.routeId).toBe("/patient/$id");
    expect(matches.at(-1)?.params).toMatchObject({ id: "abc-123" });
  });
});
