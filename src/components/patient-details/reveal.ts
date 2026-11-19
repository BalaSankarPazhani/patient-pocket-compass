/**
 * Links from a reminder to its source record on the same page: each record's element has an id
 * from sourceAnchor(); revealSource() scrolls it into view and flashes it. Sections that hide
 * rows (the labs panel's expanded values) listen for REVEAL_EVENT to open first.
 */
export const REVEAL_EVENT = "phoenix:reveal";

export function sourceAnchor(kind: string, id: string): string {
  return `${kind}-${id}`.replace(/[^A-Za-z0-9_-]/g, "-");
}

export function revealSource(anchorId: string): void {
  window.dispatchEvent(new CustomEvent(REVEAL_EVENT, { detail: anchorId }));
  // After any section has re-rendered to show the row.
  requestAnimationFrame(() => {
    const el = document.getElementById(anchorId);
    if (!el) return;
    const reduce = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    el.scrollIntoView({ behavior: reduce ? "auto" : "smooth", block: "center" });
    el.animate?.([{ backgroundColor: "var(--secondary)" }, { backgroundColor: "transparent" }], {
      duration: 1800,
      easing: "ease-out",
    });
  });
}
