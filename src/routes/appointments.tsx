import { createFileRoute } from "@tanstack/react-router";

import { AppShell } from "@/components/app-shell";

export const Route = createFileRoute("/appointments")({
  head: () => ({
    meta: [
      { title: "Appointments · Phoenix" },
      { name: "description", content: "Book, check in and manage Swasthya Clinic appointments." },
      { property: "og:title", content: "Appointments · Phoenix" },
      {
        property: "og:description",
        content: "Book, check in and manage Swasthya Clinic appointments.",
      },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary_large_image" },
    ],
  }),
  component: AppointmentsPage,
});

function AppointmentsPage() {
  return (
    <AppShell>
      <main className="mx-auto max-w-6xl px-4 py-8 sm:px-6 sm:py-10">
        <h1 className="font-display text-4xl tracking-tight text-foreground sm:text-5xl">
          Appointments
        </h1>
      </main>
    </AppShell>
  );
}
