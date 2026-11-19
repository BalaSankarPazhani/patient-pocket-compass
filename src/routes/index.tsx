import { createFileRoute } from "@tanstack/react-router";

import { AppShell } from "@/components/app-shell";

export const Route = createFileRoute("/")({
  head: () => ({
    meta: [
      { title: "Queue · Phoenix" },
      {
        name: "description",
        content: "Today's patients at Swasthya Clinic, from arrival to done.",
      },
      { property: "og:title", content: "Queue · Phoenix" },
      {
        property: "og:description",
        content: "Today's patients at Swasthya Clinic, from arrival to done.",
      },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary_large_image" },
    ],
  }),
  component: QueuePage,
});

function QueuePage() {
  return (
    <AppShell>
      <main className="mx-auto max-w-6xl px-4 py-8 sm:px-6 sm:py-10">
        <h1 className="font-display text-4xl tracking-tight text-foreground sm:text-5xl">Queue</h1>
      </main>
    </AppShell>
  );
}
