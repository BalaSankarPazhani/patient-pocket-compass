import { Link } from "@tanstack/react-router";

import { renderInline, tourSteps } from "@/lib/help";
import { videoSrc, type ShowMe as ShowMeContent } from "@/lib/show-me";
import { cn } from "@/lib/utils";

/** The "Show me" panel's content (spec 12 A7); lazy-loaded by show-me.tsx. */
export default function ShowMeBody({ content }: { content: ShowMeContent }) {
  const steps = tourSteps();
  return (
    <div className="mt-4 space-y-6">
      {content.videos.map((v) => {
        const src = videoSrc(v);
        return (
          <figure key={v.id} className="space-y-2">
            <figcaption className="font-medium text-foreground">{v.title}</figcaption>
            <video
              controls
              preload="none"
              playsInline
              poster={src.poster}
              width={1280}
              height={720}
              className="aspect-video w-full rounded-lg border border-border bg-black"
            >
              <source src={src.mp4} type="video/mp4" />
              <track kind="captions" src={src.captions} srcLang="en" label="English" default />
            </video>
          </figure>
        );
      })}
      {content.steps.length > 0 && (
        <section aria-labelledby="show-me-steps" className="space-y-2">
          <h3 id="show-me-steps" className="font-display text-lg text-foreground">
            From the tour
          </h3>
          <ol className="space-y-2">
            {content.steps.map((n) => (
              <li key={n} className="flex gap-2 text-base">
                <span className="font-semibold tabular-nums text-muted-foreground">{n}.</span>
                <span>{steps[n - 1] ? renderInline(steps[n - 1]!, `s${n}`) : null}</span>
              </li>
            ))}
          </ol>
        </section>
      )}
      <Link
        to="/tour"
        className={cn(
          "inline-flex min-h-11 items-center rounded-md border border-border px-4 font-medium text-foreground hover:bg-muted",
          "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
        )}
      >
        Open the full tour
      </Link>
    </div>
  );
}
