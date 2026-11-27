/**
 * "Show me" (spec 12 A7): in demo mode, each page's help videos and its steps from the tour.
 * Pure; the panel (components/help/show-me.tsx) renders it. The videos are static files in
 * public/videos/ (scripts/video/web.mjs); nothing loads until the panel opens.
 */
import type { Role } from "@/hooks/use-role";

export interface ShowMeVideo {
  id: string;
  title: string;
}

export const VIDEOS: Record<string, ShowMeVideo> = {
  "01": { id: "01-desk-day", title: "The front desk's day" },
  "02": { id: "02-follow-up-calls", title: "Follow-up calls" },
  "03": { id: "03-doctor-fathima", title: "The doctor opens a patient" },
  "04": { id: "04-finish-visit", title: "Finish the visit" },
  "05": { id: "05-checkout-print-verify", title: "Checkout, print and verify" },
  "06": { id: "06-practice", title: "Practice" },
  "07a": { id: "07a-register", title: "Register with an ABHA" },
  "07b": { id: "07b-consent-desk", title: "Ask to share records" },
  "07c": { id: "07c-consent-doctor", title: "Records from other facilities" },
};

export const videoSrc = (v: ShowMeVideo) => ({
  mp4: `/videos/${v.id}.mp4`,
  poster: `/videos/${v.id}.webp`,
  captions: `/videos/${v.id}.vtt`,
});

/** What the panel shows: the videos (in order) and the tour steps (1-based). */
export interface ShowMe {
  videos: ShowMeVideo[];
  steps: number[];
}

/**
 * The page → videos table (spec 12 A7). `networkPanel`: the patient page shows "From other
 * facilities". Pages without a video get their tour steps only.
 */
export function showMeFor(pathname: string, role: Role | null, networkPanel = false): ShowMe {
  const v = (...keys: string[]) => keys.map((k) => VIDEOS[k]!);
  const desk = role === "front-desk";
  if (pathname === "/") {
    return desk ? { videos: v("01", "05"), steps: [1, 5] } : { videos: [], steps: [3, 8] };
  }
  if (pathname.startsWith("/appointments")) return { videos: v("02"), steps: [2] };
  if (pathname.startsWith("/practice")) return { videos: v("06"), steps: [6] };
  if (pathname.startsWith("/patient/")) {
    if (desk)
      return networkPanel ? { videos: v("07a", "07b"), steps: [7] } : { videos: [], steps: [1] };
    return networkPanel
      ? { videos: v("03", "04", "07c"), steps: [3, 4, 7] }
      : { videos: v("03", "04"), steps: [3, 4] };
  }
  if (pathname.startsWith("/patients")) return { videos: [], steps: desk ? [7] : [3] };
  return { videos: [], steps: [] };
}
