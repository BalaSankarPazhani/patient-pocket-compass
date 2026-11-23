import { renderBlocks, type HelpSection } from "@/lib/help";
import { cn } from "@/lib/utils";

/** The help's text: one section, headed, its tasks as `h3`s with anchors (spec 10a B3). */
export function HelpSectionText({
  section,
  headingLevel = 2,
}: {
  section: HelpSection;
  headingLevel?: 1 | 2;
}) {
  const Heading = headingLevel === 1 ? "h1" : "h2";
  return (
    <section aria-labelledby={section.id} className="space-y-4">
      <Heading
        id={section.id}
        className={cn(
          "scroll-mt-24 font-display tracking-tight text-foreground",
          headingLevel === 1 ? "text-4xl sm:text-5xl" : "pt-6 text-3xl",
        )}
      >
        {section.title}
      </Heading>
      {renderBlocks(section.blocks)}
    </section>
  );
}

/** Body typography for help text: about 70 characters a line. */
export const helpProse = "max-w-[70ch] space-y-4 text-[17px] leading-relaxed text-foreground/90";

/** The contents list: sections and their tasks, as in-page links. */
export function HelpContents({
  sections,
  onNavigate,
}: {
  sections: HelpSection[];
  onNavigate?: () => void;
}) {
  return (
    <ol className="space-y-3 text-[15px]">
      {sections.map((s) => (
        <li key={s.id}>
          <a
            href={`#${s.id}`}
            onClick={onNavigate}
            className="font-medium text-foreground hover:text-primary hover:underline"
          >
            {s.title}
          </a>
          {s.tasks.length > 0 && (
            <ol className="mt-1.5 space-y-1 border-l border-border pl-3">
              {s.tasks.map((t) => (
                <li key={t.id}>
                  <a
                    href={`#${t.id}`}
                    onClick={onNavigate}
                    className="text-muted-foreground hover:text-primary hover:underline"
                  >
                    {t.title}
                  </a>
                </li>
              ))}
            </ol>
          )}
        </li>
      ))}
    </ol>
  );
}
