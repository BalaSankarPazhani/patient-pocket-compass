import { useQuery } from "@tanstack/react-query";
import { Link, createFileRoute } from "@tanstack/react-router";
import { LogIn } from "lucide-react";

import { helpProse } from "@/components/help/help-text";
import { renderBlocks, tourSection } from "@/lib/help";
import { loginInfoQuery } from "@/lib/login";
import { cn } from "@/lib/utils";

export const Route = createFileRoute("/tour")({
  head: () => ({
    meta: [
      { title: "Tour · Phoenix" },
      { name: "description", content: "A 10-minute tour of Phoenix for the challenge judges." },
      { name: "robots", content: "noindex" },
    ],
  }),
  component: TourPage,
});

/**
 * The judges' tour (spec 10a C): the "Tour for judges" section of docs/help/help.md, public (no
 * sign-in), with the clinic's name and a big Sign in at the end. Its only request is the public
 * login info (the clinic's name), shared with /login.
 */
function TourPage() {
  const clinic = useQuery(loginInfoQuery).data?.clinic ?? null;
  const tour = tourSection();
  return (
    <div className="min-h-screen bg-background">
      <header className="bg-primary text-primary-foreground">
        <div className="mx-auto max-w-3xl px-4 py-6 sm:px-6 sm:py-8">
          <p className="min-h-5 text-sm uppercase tracking-wider text-[#F3E3CF]">
            {clinic?.name ?? "Phoenix"}
          </p>
          <h1 className="font-display text-3xl leading-tight sm:text-4xl">
            {tour?.title ?? "Tour"}
          </h1>
        </div>
      </header>
      <main className="mx-auto max-w-3xl px-4 py-8 sm:px-6 sm:py-10">
        {tour && (
          <div className={cn(helpProse, "[&_ol]:space-y-3")}>{renderBlocks(tour.blocks)}</div>
        )}
        <div className="mt-10 border-t border-border pt-8">
          <Link
            to="/login"
            className="inline-flex h-14 w-full items-center justify-center gap-3 rounded-full bg-primary px-8 text-lg font-medium text-primary-foreground shadow-card hover:bg-primary/90 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring sm:w-auto"
          >
            <LogIn className="h-5 w-5" aria-hidden="true" />
            Sign in
          </Link>
        </div>
      </main>
    </div>
  );
}
