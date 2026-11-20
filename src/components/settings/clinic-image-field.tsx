import { useId, useRef } from "react";
import { AlertCircle, Loader2, Trash2, Upload } from "lucide-react";

import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import {
  PAYMENT_QR_URL,
  lastChangedText,
  type ClinicImage,
  type ClinicImageExtension,
} from "@/lib/clinic-settings";
import { binaryImageUrl, isVersionConflict } from "@/lib/fhir-client";
import { ACCEPT_ATTRIBUTE } from "@/lib/images";
import { useSaveClinicImage } from "@/lib/visit-queries";
import { cn } from "@/lib/utils";

/**
 * Upload, replace or remove one clinic image (the payment QR, or the letterhead banner). The file
 * is re-encoded in the browser before upload; only PNG, JPEG and WebP up to 5 MB are accepted.
 */
export function ClinicImageField({
  extUrl,
  image,
  title,
  description,
  previewClassName,
}: {
  extUrl: ClinicImageExtension;
  image: ClinicImage | null;
  /** Section heading, also stored as the attachment's title. */
  title: string;
  description: React.ReactNode;
  previewClassName?: string;
}) {
  const id = useId();
  const input = useRef<HTMLInputElement>(null);
  const save = useSaveClinicImage(extUrl);
  const src = binaryImageUrl(image?.url);
  const changed = image ? lastChangedText(image.creation) : "";

  return (
    <section aria-labelledby={`${id}-h`} className="space-y-4">
      <div>
        <h2 id={`${id}-h`} className="font-display text-2xl text-foreground">
          {title}
        </h2>
        <div className="mt-1 text-base text-muted-foreground">{description}</div>
      </div>

      {src ? (
        <div className="flex flex-wrap items-end gap-4">
          <img
            src={src}
            alt={title}
            className={cn(
              "rounded-lg border border-border bg-white object-contain p-2",
              previewClassName,
            )}
          />
          {extUrl === PAYMENT_QR_URL && changed && (
            <p className="text-base text-foreground">
              QR last changed <strong>{changed}</strong>
            </p>
          )}
        </div>
      ) : (
        <p className="text-base text-muted-foreground">None uploaded.</p>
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
          if (file) save.mutate({ file, title });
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
              ? "Changed elsewhere, reload: the clinic's details were saved on another device. The latest are loaded above."
              : save.error.message}
          </AlertDescription>
        </Alert>
      )}
    </section>
  );
}
