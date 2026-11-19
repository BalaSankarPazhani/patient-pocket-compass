import { AlertCircle, RotateCw } from "lucide-react";

import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";

export function SectionError({ title, error, onRetry }: { title: string; error: Error; onRetry: () => void }) {
  return (
    <Alert variant="destructive">
      <AlertCircle className="h-4 w-4" />
      <AlertTitle>{title}</AlertTitle>
      <AlertDescription className="space-y-3">
        <p>{error.message}</p>
        <Button size="sm" variant="outline" onClick={onRetry}>
          <RotateCw /> Try again
        </Button>
      </AlertDescription>
    </Alert>
  );
}

export function TruncatedNote() {
  return (
    <p className="mt-3 text-sm text-muted-foreground">
      This patient has more records than could be loaded at once; the oldest pages are shown.
    </p>
  );
}
