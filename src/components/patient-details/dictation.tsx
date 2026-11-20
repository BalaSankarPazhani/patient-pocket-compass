import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from "react";
import { Mic, MicOff } from "lucide-react";

import { Button } from "@/components/ui/button";
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from "@/components/ui/tooltip";
import { insertDictation } from "@/lib/dictation";
import { cn } from "@/lib/utils";

/** The parts of the Web Speech API used here (not in TypeScript's DOM types). */
interface SpeechRecognitionResultLike {
  readonly isFinal: boolean;
  readonly 0: { readonly transcript: string };
}
interface SpeechRecognitionEventLike {
  readonly resultIndex: number;
  readonly results: { readonly length: number; readonly [i: number]: SpeechRecognitionResultLike };
}
interface SpeechRecognitionLike {
  lang: string;
  continuous: boolean;
  interimResults: boolean;
  onresult: ((e: SpeechRecognitionEventLike) => void) | null;
  onend: (() => void) | null;
  onerror: ((e: { error?: string }) => void) | null;
  start: () => void;
  stop: () => void;
  abort: () => void;
}
type SpeechRecognitionCtor = new () => SpeechRecognitionLike;

function recognitionCtor(): SpeechRecognitionCtor | null {
  if (typeof window === "undefined") return null;
  const w = window as unknown as {
    SpeechRecognition?: SpeechRecognitionCtor;
    webkitSpeechRecognition?: SpeechRecognitionCtor;
  };
  return w.SpeechRecognition ?? w.webkitSpeechRecognition ?? null;
}

const noop = () => () => {};
/** True when the browser has speech recognition (Chrome, Edge, Safari; not Firefox). */
function useDictationSupported(): boolean {
  return useSyncExternalStore(
    noop,
    () => recognitionCtor() !== null,
    () => false,
  );
}

/**
 * The 🎤 button (spec 05 F, reused by spec 07 G): the browser's own speech recognition, Indian
 * English, continuous. Interim words go to `onInterim`, each final phrase to `onFinal`. Tap
 * again to stop. Renders nothing where the browser has no speech recognition; the tooltip says
 * the audio goes to the browser's speech service.
 */
export function SpeechButton({
  label,
  onStart,
  onFinal,
  onInterim,
}: {
  /** What is dictated, for the button's accessible label, e.g. "Complaint" or "medicines". */
  label: string;
  onStart?: () => void;
  onFinal: (text: string) => void;
  onInterim: (text: string) => void;
}) {
  const supported = useDictationSupported();
  const [listening, setListening] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const recognition = useRef<SpeechRecognitionLike | null>(null);
  // The latest handlers, read when results arrive (the recogniser outlives renders).
  const latest = useRef({ onFinal, onInterim });
  latest.current = { onFinal, onInterim };

  const stop = useCallback(() => recognition.current?.stop(), []);
  useEffect(() => () => recognition.current?.abort(), []);

  if (!supported) return null;

  const start = () => {
    const Ctor = recognitionCtor();
    if (!Ctor) return;
    setError(null);
    const r = new Ctor();
    r.lang = "en-IN";
    r.continuous = true;
    r.interimResults = true;
    onStart?.();
    r.onresult = (e) => {
      let interim = "";
      for (let i = e.resultIndex; i < e.results.length; i++) {
        const result = e.results[i]!;
        const text = result[0].transcript;
        if (result.isFinal) latest.current.onFinal(text);
        else interim += text;
      }
      latest.current.onInterim(interim);
    };
    r.onerror = (e) => {
      if (e.error === "not-allowed" || e.error === "service-not-allowed") {
        setError("Microphone access was refused.");
      } else if (e.error && e.error !== "aborted" && e.error !== "no-speech") {
        setError("Dictation stopped.");
      }
    };
    r.onend = () => {
      setListening(false);
      latest.current.onInterim("");
      recognition.current = null;
    };
    recognition.current = r;
    try {
      r.start();
      setListening(true);
    } catch {
      setError("Dictation couldn't start.");
    }
  };

  return (
    <span className="inline-flex items-center gap-2">
      {error && <span className="text-sm text-destructive">{error}</span>}
      <TooltipProvider delayDuration={300}>
        <Tooltip>
          <TooltipTrigger asChild>
            <Button
              type="button"
              variant={listening ? "default" : "ghost"}
              className={cn("h-10 w-10 p-0", listening && "animate-pulse")}
              aria-pressed={listening}
              aria-label={listening ? `Stop dictating ${label}` : `Dictate ${label}`}
              onClick={() => (listening ? stop() : start())}
            >
              {listening ? <MicOff /> : <Mic />}
            </Button>
          </TooltipTrigger>
          <TooltipContent>Dictation uses your browser's speech service</TooltipContent>
        </Tooltip>
      </TooltipProvider>
    </span>
  );
}

/**
 * The 🎤 button for one note field (level-1 dictation, spec 05 F): final words are inserted at
 * the caret, interim words shown greyed under the field.
 */
export function DictationButton({
  label,
  textarea,
  value,
  onChange,
  onInterim,
}: {
  /** The field's name, for the button's accessible label. */
  label: string;
  textarea: React.RefObject<HTMLTextAreaElement | null>;
  value: string;
  onChange: (value: string) => void;
  onInterim: (text: string) => void;
}) {
  // The latest value and caret, read when a final result arrives.
  const latest = useRef({ value, onChange });
  latest.current = { value, onChange };
  const caret = useRef<number | null>(null);
  return (
    <SpeechButton
      label={label}
      onInterim={onInterim}
      onStart={() => {
        const el = textarea.current;
        caret.current = el ? el.selectionEnd : latest.current.value.length;
      }}
      onFinal={(text) => {
        const { value: current, onChange: change } = latest.current;
        const at = caret.current ?? current.length;
        const next = insertDictation(current, at, text);
        caret.current = next.caret;
        change(next.value);
        requestAnimationFrame(() => {
          const t = textarea.current;
          if (t && document.activeElement === t) t.setSelectionRange(next.caret, next.caret);
        });
      }}
    />
  );
}
