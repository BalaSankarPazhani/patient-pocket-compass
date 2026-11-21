import { useId, useRef } from "react";
import { AlertCircle, Loader2, Trash2, Upload } from "lucide-react";

import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { lastChangedText, type ClinicImage } from "@/lib/clinic-settings";
import { binaryImageUrl, isVersionConflict } from "@/lib/fhir-client";
import { ACCEPT_ATTRIBUTE } from "@/lib/images";
import { useSaveSignature } from "@/lib/visit-queries";

/**
 * The doctor's signature image (spec 08 F1). Stored restricted: the server never gives it to the
 * front desk, and it is printed only on prescriptions the doctor signed and nobody changed since.
 */
export function SignatureField({ image }: { image: ClinicImage | null }) {
  const id = useId();
  const input = useRef<HTMLInputElement>(null);
  const save = useSaveSignature();
  const src = binaryImageUrl(image?.url);
  const changed = image ? lastChangedText(image.creation) : "";

  return (
    <section aria-labelledby={`${id}-h`} className="space-y-4">
      <div>
        <h2 id={`${id}-h`} className="font-display text-2xl text-foreground">
          Signature
        </h2>
        <p className="mt-1 text-base text-muted-foreground">
          Printed on a prescription only when you have signed it and nothing has changed since;
          never shown to the front desk. Sign on white paper and photograph it — the paper is made
          transparent. Never upload a real person's signature to this demo.
        </p>
      </div>

      {src ? (
        <div className="flex flex-wrap items-end gap-4">
          <img
            src={src}
            alt="Your signature"
            className="h-20 w-60 rounded-lg border border-border bg-white object-contain p-2"
          />
          {changed && (
            <p className="text-base text-foreground">
              Last changed <strong>{changed}</strong>
            </p>
          )}
        </div>
      ) : (
        <p className="text-base text-muted-foreground">
          None uploaded: prescriptions print unsigned.
        </p>
      )}

      <input
        ref={input}
        id={`${id}-file`}
        type="file"
        accept={ACCEPT_ATTRIBUTE}
        className="sr-only"
        tabIndex={-1}
        onChange={(e) => {
          const file = e.target.files?.[0];
          e.target.value = "";
          if (file) save.mutate({ file });
        }}
      />
      <div className="flex flex-wrap items-center gap-2">
        <Button
          type="button"
          variant="outline"
          className="h-11 text-base"
          disabled={save.isPending}
          onClick={() => input.current?.click()}
        >
          {save.isPending ? <Loader2 className="animate-spin" /> : <Upload />}
          {image ? "Replace" : "Upload"}
        </Button>
        {image && (
          <Button
            type="button"
            variant="ghost"
            className="h-11 text-base text-destructive hover:text-destructive"
            disabled={save.isPending}
            onClick={() => save.mutate({ remove: true })}
          >
            <Trash2 /> Remove
          </Button>
        )}
        <span className="text-sm text-muted-foreground">PNG, JPEG or WebP, up to 5 MB</span>
      </div>

      {save.error && (
        <Alert variant="destructive">
          <AlertCircle className="h-4 w-4" />
          <AlertDescription>
            {isVersionConflict(save.error)
              ? "Changed elsewhere, reload: your details were saved on another device. The latest are loaded above."
              : save.error.message}
          </AlertDescription>
        </Alert>
      )}
    </section>
  );
}
