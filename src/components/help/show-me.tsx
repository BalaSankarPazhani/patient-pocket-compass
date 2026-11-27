import { lazy, Suspense, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useLocation } from "@tanstack/react-router";
import { PlayCircle } from "lucide-react";

import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
} from "@/components/ui/sheet";
import { useRole } from "@/hooks/use-role";
import { hasOtherFacilities } from "@/lib/consent";
import { sessionQuery } from "@/lib/login";
import type { FhirPatient } from "@/lib/patient";
import { patientDetailKey } from "@/lib/patient-queries";
import { showMeFor, type ShowMe as ShowMeContent } from "@/lib/show-me";

// The body (videos, tour steps — and the help text it quotes) loads only when the panel opens.
const ShowMeBody = lazy(() => import("./show-me-body"));

/**
 * "Show me" (spec 12 A7), demo mode only: a header button opening a side panel (a full-height
 * sheet on phones) with this page's video(s), its steps from the tour and "Open the full tour".
 * The panel's content mounts only when it opens, and the videos are `preload="none"`, so nothing
 * is fetched before then. Captions (WebVTT) are on by default: the videos are silent.
 */
export function ShowMe() {
  const { data: session } = useQuery(sessionQuery);
  const role = useRole();
  const pathname = useLocation({ select: (l) => l.pathname });
  const queryClient = useQueryClient();
  const [open, setOpen] = useState(false);
  const [content, setContent] = useState<ShowMeContent | null>(null);
  if (!session?.demo) return null;

  const openPanel = () => {
    // The patient page: does it show "From other facilities"? Read from the page's own cache.
    const id = /^\/patient\/([^/]+)/.exec(pathname)?.[1];
    const patient = id
      ? queryClient.getQueryData<FhirPatient>(patientDetailKey(decodeURIComponent(id)))
      : undefined;
    setContent(showMeFor(pathname, role, hasOtherFacilities(patient)));
    setOpen(true);
  };

  return (
    <>
      <button
        type="button"
        onClick={openPanel}
        className="inline-flex min-h-9 items-center gap-1.5 rounded-full border border-white/30 px-3 text-sm font-medium text-primary-foreground hover:bg-white/10 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#F3E3CF]"
      >
        <PlayCircle className="h-4 w-4" aria-hidden="true" /> Show me
      </button>
      <Sheet open={open} onOpenChange={setOpen}>
        <SheetContent side="right" className="w-full overflow-y-auto sm:max-w-xl" data-show-me>
          <SheetHeader>
            <SheetTitle className="font-display text-2xl">Show me</SheetTitle>
            <SheetDescription>
              {content?.videos.length
                ? "A short video of this page, then the steps to try yourself."
                : "The steps to try on this page."}
            </SheetDescription>
          </SheetHeader>
          {content && (
            <Suspense fallback={<p className="mt-4 text-muted-foreground">Loading…</p>}>
              <ShowMeBody content={content} />
            </Suspense>
          )}
        </SheetContent>
      </Sheet>
    </>
  );
}
