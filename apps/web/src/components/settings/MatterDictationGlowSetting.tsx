import { useGT, useMessages } from "gt-react";
import { ArrowUpIcon, PlusIcon, XIcon } from "lucide-react";
import { Suspense, useEffect, useState } from "react";

import { useTheme } from "../../hooks/useTheme";
import {
  DEFAULT_MATTER_DICTATION_GLOW,
  MATTER_DICTATION_GLOW_LOOKS,
  useMatterDictationGlowSetting,
} from "../../matterDictationGlow";
import { StopGlyph } from "../chat/ComposerSpeechButton";
import { LazyMatterDictationGlowBeam } from "../chat/MatterDictationGlow.matter";
import { MatterSegmented } from "../matter/kit/MatterSegmented";
import { SettingResetButton, SettingsRow } from "./settingsLayout";
import { useSearchableSetting } from "./settingsSearch";

const PREVIEW_MS = 7_000;

/** Made-up speech: phrases of syllables with short breaths between them. */
function sampleSpeech(startedAt: number) {
  const t = (performance.now() - startedAt) / 1000;
  const phrase = t % 2.6 < 2 ? 1 : 0;
  const syllable = 0.55 + 0.45 * Math.sin(t * 13) * Math.sin(t * 3.1 + 1);
  return phrase * Math.min(1, 0.25 + 0.65 * syllable);
}

/** The composer as it looks while you dictate, speaking for a few seconds and then holding still. */
function DictationGlowPreview({ look }: { look: "glow" | "dither" }) {
  const gt = useGT();
  const { resolvedTheme } = useTheme();
  const [play, setPlay] = useState(() => ({ startedAt: performance.now(), held: false }));
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- a timer ends the sample so an open Settings page stops animating
  useEffect(() => {
    if (play.held) return;
    const timer = window.setTimeout(
      () => setPlay((current) => ({ ...current, held: true })),
      PREVIEW_MS,
    );
    return () => window.clearTimeout(timer);
  }, [play.held]);
  const level = () => sampleSpeech(play.startedAt);
  return (
    <div
      aria-hidden
      data-matter-composer-preview=""
      onPointerEnter={() => {
        if (play.held) setPlay({ startedAt: performance.now(), held: false });
      }}
      className="relative mt-3 overflow-hidden rounded-xl border border-border/60 bg-background px-4 py-5 select-none"
    >
      <div data-matter-composer="" className="relative isolate mx-auto max-w-md">
        <div
          data-slot="composer-host"
          className="relative z-10 after:pointer-events-none after:absolute after:inset-0 after:z-1 after:rounded-[inherit] after:border"
        >
          <div
            data-matter-dictation-glow="live"
            className="pointer-events-none absolute inset-0 overflow-hidden rounded-[inherit]"
          >
            <Suspense fallback={null}>
              <LazyMatterDictationGlowBeam
                look={look}
                theme={resolvedTheme}
                active
                held={play.held}
                level={level}
                width={448}
              />
            </Suspense>
          </div>
          <div data-chat-composer-body="" className="relative text-sm leading-5">
            <span className="text-(--mc-placeholder)">{gt`Listening…`}</span>
          </div>
          <div data-chat-composer-footer="" className="relative flex items-center">
            <PlusIcon className="size-4 text-(--mc-text)" />
            <XIcon className="ms-auto size-4 text-(--mc-text)" />
            <span className="ms-3.5 [&>svg]:text-foreground">
              <StopGlyph />
            </span>
            <span className="ms-3.5 grid size-7 place-items-center rounded-full bg-(--mc-send) text-white">
              <ArrowUpIcon className="size-3.5" />
            </span>
          </div>
        </div>
      </div>
    </div>
  );
}

/** Settings → Appearance → Composer: how the composer shows your voice while you dictate. */
export function MatterDictationGlowSetting() {
  const gt = useGT();
  const m = useMessages();
  const searchableSetting = useSearchableSetting();
  const [look, setLook] = useMatterDictationGlowSetting();
  return (
    <SettingsRow
      {...searchableSetting("matter-dictation-glow")}
      description={gt`Light that rises in the composer with your voice while you dictate. Off shows the small waveform above it instead.`}
      devicePreference
      resetAction={
        look !== DEFAULT_MATTER_DICTATION_GLOW ? (
          <SettingResetButton
            ariaLabel={gt`Reset dictation glow to default`}
            onClick={() => setLook(DEFAULT_MATTER_DICTATION_GLOW)}
          />
        ) : null
      }
      control={
        <MatterSegmented
          label={gt`Dictation glow`}
          value={look}
          options={MATTER_DICTATION_GLOW_LOOKS.map((option) => ({
            value: option.id,
            label: m(option.name),
          }))}
          onChange={setLook}
        />
      }
    >
      {look === "off" ? null : <DictationGlowPreview key={look} look={look} />}
    </SettingsRow>
  );
}
