import { useCallback, useEffect, useId, useRef, useState } from "react";
import { Camera, ImageUp, Loader2, RotateCcw } from "lucide-react";

import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { reencodeImage, type EncodedImage } from "@/lib/images";

export interface TakenPhoto {
  image: EncodedImage;
  /** data: URL of the re-encoded photo, for the form's preview only. */
  preview: string;
}

type Mode = "starting" | "camera" | "file";

/**
 * "Add photo" (spec 07 E): a live camera preview with Capture / Retake where the browser has a
 * camera, otherwise (or on "Choose file instead") a file input that opens the camera on phones.
 * The photo is cropped square and re-encoded (WebP 480², EXIF dropped) before it leaves this
 * dialog. Using it needs the consent box ticked. The camera stops as soon as the dialog closes.
 */
export function PhotoCaptureDialog({
  open,
  onOpenChange,
  onUse,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onUse: (photo: TakenPhoto) => void;
}) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[92vh] overflow-y-auto sm:max-w-md">
        {open && (
          <PhotoCapture
            onCancel={() => onOpenChange(false)}
            onUse={(p) => {
              onUse(p);
              onOpenChange(false);
            }}
          />
        )}
      </DialogContent>
    </Dialog>
  );
}

function PhotoCapture({
  onCancel,
  onUse,
}: {
  onCancel: () => void;
  onUse: (p: TakenPhoto) => void;
}) {
  const id = useId();
  const video = useRef<HTMLVideoElement>(null);
  const stream = useRef<MediaStream | null>(null);
  const file = useRef<HTMLInputElement>(null);
  const [mode, setMode] = useState<Mode>("starting");
  const [taken, setTaken] = useState<TakenPhoto | null>(null);
  const [consent, setConsent] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const stop = useCallback(() => {
    stream.current?.getTracks().forEach((t) => t.stop());
    stream.current = null;
  }, []);

  // Start the camera once; without one (or when refused) fall back to choosing a file.
  useEffect(() => {
    let cancelled = false;
    const media = typeof navigator !== "undefined" ? navigator.mediaDevices : undefined;
    if (!media?.getUserMedia) {
      setMode("file");
      return;
    }
    media
      .getUserMedia({ video: { facingMode: "user", width: { ideal: 960 } }, audio: false })
      .then((s) => {
        if (cancelled) {
          s.getTracks().forEach((t) => t.stop());
          return;
        }
        stream.current = s;
        setMode("camera");
      })
      .catch(() => {
        if (!cancelled) setMode("file");
      });
    return () => {
      cancelled = true;
      stop();
    };
  }, [stop]);

  // Attach the stream whenever the live preview is shown (again after Retake).
  useEffect(() => {
    if (mode === "camera" && !taken && video.current && stream.current) {
      video.current.srcObject = stream.current;
      void video.current.play().catch(() => {});
    }
  }, [mode, taken]);

  const accept = async (source: Blob | ImageBitmap) => {
    setBusy(true);
    setError(null);
    try {
      const image = await reencodeImage(source, "photo");
      setTaken({ image, preview: `data:${image.contentType};base64,${image.base64}` });
    } catch (e) {
      setError(e instanceof Error ? e.message : "That photo couldn't be used.");
    } finally {
      setBusy(false);
    }
  };

  const capture = async () => {
    const v = video.current;
    if (!v || !v.videoWidth) return;
    const canvas = document.createElement("canvas");
    canvas.width = v.videoWidth;
    canvas.height = v.videoHeight;
    canvas.getContext("2d")?.drawImage(v, 0, 0);
    await accept(await createImageBitmap(canvas));
  };

  const ready = Boolean(taken) && consent;
  return (
    <div className="space-y-5">
      <DialogHeader>
        <DialogTitle className="font-display text-2xl">Add photo</DialogTitle>
        <DialogDescription>
          For recognising the patient at this clinic. Cropped square; nothing else from the file is
          kept.
        </DialogDescription>
      </DialogHeader>

      <div className="mx-auto aspect-square w-full max-w-[320px] overflow-hidden rounded-2xl bg-muted">
        {taken ? (
          <img src={taken.preview} alt="The photo to save" className="h-full w-full object-cover" />
        ) : mode === "camera" ? (
          <video
            ref={video}
            muted
            playsInline
            aria-label="Camera preview"
            className="h-full w-full -scale-x-100 object-cover"
          />
        ) : (
          <div className="flex h-full items-center justify-center p-6 text-center text-base text-muted-foreground">
            {mode === "starting" ? (
              <Loader2 className="h-6 w-6 animate-spin" aria-label="Starting the camera" />
            ) : (
              "Choose a photo, or take one with the phone's camera."
            )}
          </div>
        )}
      </div>

      <input
        ref={file}
        id={`${id}-file`}
        type="file"
        accept="image/*"
        capture="user"
        className="sr-only"
        tabIndex={-1}
        onChange={(e) => {
          const f = e.target.files?.[0];
          e.target.value = "";
          if (f) void accept(f);
        }}
      />

      <div className="flex flex-wrap items-center justify-center gap-2">
        {taken ? (
          <Button
            type="button"
            variant="outline"
            className="h-11 text-base"
            onClick={() => {
              setTaken(null);
              setConsent(false);
              if (mode === "file") file.current?.click();
            }}
          >
            <RotateCcw /> Retake
          </Button>
        ) : mode === "camera" ? (
          <>
            <Button
              type="button"
              className="h-11 text-base"
              disabled={busy}
              onClick={() => void capture()}
            >
              {busy ? <Loader2 className="animate-spin" /> : <Camera />} Capture
            </Button>
            <Button
              type="button"
              variant="ghost"
              className="h-11 text-base"
              onClick={() => {
                stop();
                setMode("file");
                file.current?.click();
              }}
            >
              Choose file instead
            </Button>
          </>
        ) : (
          mode === "file" && (
            <Button
              type="button"
              variant="outline"
              className="h-11 text-base"
              disabled={busy}
              onClick={() => file.current?.click()}
            >
              {busy ? <Loader2 className="animate-spin" /> : <ImageUp />} Choose photo
            </Button>
          )
        )}
      </div>

      {error && <p className="text-center text-sm text-destructive">{error}</p>}

      {taken && (
        <label className="flex items-start gap-3 rounded-lg border border-border bg-card p-3 text-base text-foreground">
          <input
            type="checkbox"
            checked={consent}
            onChange={(e) => setConsent(e.target.checked)}
            required
            className="mt-1 h-5 w-5 shrink-0 accent-[var(--primary)]"
          />
          <span>The patient agreed to a photo, for identification at this clinic only.</span>
        </label>
      )}

      <DialogFooter className="gap-2 sm:items-center">
        {taken && !consent && (
          <p className="text-sm text-muted-foreground sm:mr-auto">
            Tick the consent box to use the photo.
          </p>
        )}
        <Button
          type="button"
          variant="ghost"
          className="h-11 text-base"
          onClick={() => {
            stop();
            onCancel();
          }}
        >
          Cancel
        </Button>
        <Button
          type="button"
          className="h-11 px-5 text-base"
          disabled={!ready}
          onClick={() => {
            stop();
            if (taken && consent) onUse(taken);
          }}
        >
          Use photo
        </Button>
      </DialogFooter>
    </div>
  );
}
