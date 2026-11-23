import { useEffect, useState } from "react";
import { createFileRoute, useLocation } from "@tanstack/react-router";
import { ChevronDown } from "lucide-react";

import { AppShell } from "@/components/app-shell";
import { HelpContents, HelpSectionText, helpProse } from "@/components/help/help-text";
import { useRole } from "@/hooks/use-role";
import { HELP, helpFor, sectionOf, type HelpRole } from "@/lib/help";
import { cn } from "@/lib/utils";

export const Route = createFileRoute("/help")({
  head: () => ({
    meta: [
      { title: "Help · Phoenix" },
      { name: "description", content: "How to run the clinic's day in Phoenix." },
      { name: "robots", content: "noindex" },
    ],
  }),
  component: HelpPage,
});

/**
 * In-app help (spec 10a B): Getting started, A patient's visit, the role's own section and
 * Privacy, from docs/help/help.md (bundled; no FHIR requests). "Show the other role's help"
 * adds the other role's text. A context link to a task in the other role's section opens it too.
 */
function HelpPage() {
  const sessionRole = useRole();
  const role: HelpRole | null =
    sessionRole === null ? null : sessionRole === "doctor" ? "doctor" : "desk";
  const hash = useLocation({ select: (l) => l.hash });
  const [showOther, setShowOther] = useState(false);
  const [contentsOpen, setContentsOpen] = useState(false);

  // A link to the other role's task reveals that section.
  const target = hash ? sectionOf(hash) : null;
  const otherTag = role === "doctor" ? "desk" : "doctor";
  const linkedToOther = role !== null && target?.tag === otherTag;
  useEffect(() => {
    if (linkedToOther) setShowOther(true);
  }, [linkedToOther]);
  const other = showOther;
  const sections = helpFor(role, other);
  const otherSection = HELP.find((s) => s.tag === otherTag);

  // Scroll to the anchor once its section is on the page (the role's section waits for the role).
  const rendered = Boolean(hash && sections.some((s) => s === target));
  useEffect(() => {
    if (rendered && hash) document.getElementById(hash)?.scrollIntoView();
  }, [rendered, hash]);

  const [intro, ...rest] = sections;

  return (
    <AppShell title="Help">
      <main className="mx-auto max-w-6xl px-4 py-8 sm:px-6 sm:py-10">
        <div className="lg:grid lg:grid-cols-[15rem_minmax(0,1fr)] lg:gap-12">
          <nav aria-label="Contents" className="hidden lg:block">
            <div className="sticky top-6 max-h-[calc(100vh-3rem)] overflow-y-auto pb-6">
              <p className="eyebrow mb-3">On this page</p>
              <HelpContents sections={rest} />
            </div>
          </nav>

          <div className="min-w-0">
            <div className={helpProse}>
              {intro && <HelpSectionText section={intro} headingLevel={1} />}
            </div>

            <nav
              aria-label="Contents"
              className="mt-6 rounded-xl border border-border bg-card lg:hidden"
            >
              <button
                type="button"
                aria-expanded={contentsOpen}
                onClick={() => setContentsOpen((v) => !v)}
                className="flex min-h-12 w-full items-center justify-between px-4 text-base font-medium text-foreground"
              >
                On this page
                <ChevronDown
                  className={cn("h-5 w-5 transition-transform", contentsOpen && "rotate-180")}
                  aria-hidden="true"
                />
              </button>
              {contentsOpen && (
                <div className="border-t border-border px-4 py-4">
                  <HelpContents sections={rest} onNavigate={() => setContentsOpen(false)} />
                </div>
              )}
            </nav>

            <div className={cn(helpProse, "mt-2")}>
              {rest.map((s) => (
                <HelpSectionText key={s.id} section={s} />
              ))}
            </div>

            {role !== null && otherSection && (
              <p className="mt-12 border-t border-border pt-6 text-sm text-muted-foreground">
                <button
                  type="button"
                  onClick={() => setShowOther((v) => !v)}
                  className="font-medium text-primary underline-offset-2 hover:underline"
                >
                  {other ? "Hide the other role's help" : "Show the other role's help"}
                </button>{" "}
                ({otherSection.title}: text only.)
              </p>
            )}
          </div>
        </div>
      </main>
    </AppShell>
  );
}
