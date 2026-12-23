import type { VoiceInputState } from "@t3tools/client-runtime/voice-input";
import { useGT } from "gt-react";
import { XIcon } from "lucide-react";
import { lazy, Suspense, useEffect, useState } from "react";

import { observeResize } from "~/lib/observeResize";
import { createDictationGlowFollower } from "~/matterDictationGlow";
import { useVoiceTranscriptionDestination } from "~/speech/useEnvironmentSpeechInput";
import {
  useRetainedVoiceInputSession,
  useVoiceInputSessionSnapshot,
} from "~/speech/voiceInputSession";
import { Button } from "../ui/button";
import { SharedTooltipTrigger } from "../ui/shared-tooltip";

const loadBeam = () => import("./MatterDictationGlowBeam.matter");
export const LazyMatterDictationGlowBeam = lazy(loadBeam);

/** Outlasts the library's own half-second fade-out. */
const FADE_OUT_MS = 650;

type GlowProps = {
  look: "glow" | "dither";
  phase: VoiceInputState["phase"];
  ownerKey: string;
  theme: "light" | "dark";
};

/**
 * Matter: your voice as light rising from the composer's bottom edge while you dictate, painted
 * inside the card and under everything in it. Mounted from the first recorded moment until its
 * fade-out ends, so a resting composer holds none of it.
 */
export function MatterDictationGlow(props: GlowProps) {
  const { phase } = props;
  const active = phase === "recording" || phase === "transcribing" || phase === "post-processing";
  const [present, setPresent] = useState(active);
  if (active && !present) setPresent(true);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- a timer unmounts the glow after its fade-out
  useEffect(() => {
    if (active || !present) return;
    const timer = window.setTimeout(() => setPresent(false), FADE_OUT_MS);
    return () => window.clearTimeout(timer);
  }, [active, present]);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- fetches the glow's chunk while the microphone opens
  useEffect(() => {
    if (phase === "preparing") void loadBeam();
  }, [phase]);
  return present ? <DictationGlowLayer {...props} active={active} /> : null;
}

function DictationGlowLayer({
  look,
  phase,
  ownerKey,
  theme,
  active,
}: GlowProps & { active: boolean }) {
  const { session } = useRetainedVoiceInputSession(useVoiceTranscriptionDestination());
  const { target } = useVoiceInputSessionSnapshot(session);
  const hears = phase === "recording" && session !== null && target?.ownerKey === ownerKey;
  const [follow] = useState(createDictationGlowFollower);
  const level = () => {
    const heard = hears ? session.getActivity() : null;
    return follow(heard?.level ?? 0, heard?.levels ?? -1, performance.now());
  };
  const [width, setWidth] = useState(0);
  const measure = (element: HTMLDivElement | null) =>
    element ? observeResize(element, () => setWidth(element.clientWidth)) : undefined;
  const settled = active && phase !== "recording";
  return (
    <div
      ref={measure}
      aria-hidden
      data-matter-dictation-glow={settled ? "settled" : "live"}
      className="pointer-events-none absolute inset-0 -z-1 overflow-hidden rounded-[inherit]"
    >
      {width === 0 ? null : (
        <Suspense fallback={null}>
          <LazyMatterDictationGlowBeam
            look={look}
            theme={theme}
            active={active}
            settled={settled}
            level={level}
            width={width}
          />
        </Suspense>
      )}
    </div>
  );
}

/** Discards the recording, beside the mic that finishes it. */
export function MatterDictationCancel(props: { onCancel(): void }) {
  const gt = useGT();
  const label = gt`Discard recording`;
  return (
    <SharedTooltipTrigger
      render={
        <Button
          type="button"
          size="icon-sm"
          variant="ghost"
          aria-label={label}
          data-matter-dictation-cancel=""
          onPointerDown={(event) => event.preventDefault()}
          onClick={props.onCancel}
          className="shrink-0"
        />
      }
      label={`${label} (Esc)`}
    >
      <XIcon />
    </SharedTooltipTrigger>
  );
}
