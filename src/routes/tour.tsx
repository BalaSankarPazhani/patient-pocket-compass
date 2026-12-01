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
 * login info (the clinic's name), shared with /login. The demo video (spec 14) sits beside the
 * tour from lg (sticky, on the right) and above it below lg; preload="none", so a fresh load adds
 * only its poster.
 */
function TourPage() {
  const clinic = useQuery(loginInfoQuery).data?.clinic ?? null;
  const tour = tourSection();
  return (
    <div className="min-h-screen bg-background">
      <header className="bg-primary text-primary-foreground">
        <div className="mx-auto max-w-6xl px-4 py-6 sm:px-6 sm:py-8">
          <p className="min-h-5 text-sm uppercase tracking-wider text-[#F3E3CF]">
            {clinic?.name ?? "Phoenix"}
          </p>
          <h1 className="font-display text-3xl leading-tight sm:text-4xl">
            {tour?.title ?? "Tour"}
          </h1>
        </div>
      </header>
      <main className="mx-auto grid max-w-6xl gap-8 px-4 py-8 sm:px-6 sm:py-10 lg:grid-cols-[minmax(0,38rem)_minmax(0,1fr)] lg:items-start lg:gap-12">
        <DemoVideo />
        <div className="lg:col-start-1 lg:row-start-1">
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
        </div>
      </main>
    </div>
  );
}

/** The 4½-minute demo video (spec 14 B3). Captions are opt-in: the video has its own narration. */
function DemoVideo() {
  return (
    <section
      aria-labelledby="tour-demo-video"
      className="space-y-3 lg:sticky lg:top-6 lg:col-start-2 lg:row-start-1"
    >
      <h2 id="tour-demo-video" className="font-display text-xl text-foreground">
        Watch the demo (4½ min)
      </h2>
      <video
        controls
        preload="none"
        playsInline
        poster="/videos/demo.webp"
        width={1920}
        height={1080}
        className="aspect-video w-full rounded-lg border border-border bg-black"
      >
        <source src="/videos/demo.mp4" type="video/mp4" />
        <track kind="captions" src="/videos/demo.vtt" srcLang="en" label="English" />
      </video>
      <p className="text-sm text-muted-foreground">
        Synthetic clinic and patients. Every screen is the live app.
      </p>
    </section>
  );
}
