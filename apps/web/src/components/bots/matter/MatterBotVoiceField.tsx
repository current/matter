import { MATTER_VOICE_VOICES_PATH, type MatterVoiceList } from "@t3tools/contracts";
import { useGT } from "gt-react";
import { PauseIcon, Volume2Icon } from "lucide-react";
import { useEffect, useRef, useState } from "react";

import { matterApiRequest, type MatterApiConfig } from "../../../addons/matterApi";
import { useIslandSettings } from "../../../island/islandSettingsStore";
import { Button } from "../../ui/button";
import { Select, SelectItem, SelectPopup, SelectTrigger, SelectValue } from "../../ui/select";
import { Tooltip, TooltipPopup, TooltipTrigger } from "../../ui/tooltip";
import { useMatterBotsQuery } from "./matterBotsApi";

const DEFAULT = "default";

/** The voice Talk speaks this bot's replies in: one of Voice Mode's voices, or Voice Mode's own. */
export function MatterBotVoiceField({
  config,
  value,
  disabled,
  onChange,
}: {
  config: MatterApiConfig;
  value: string | null;
  disabled: boolean;
  onChange: (voice: string | null) => void;
}) {
  const gt = useGT();
  const list = useMatterBotsQuery("voices", () =>
    matterApiRequest<MatterVoiceList>(config, MATTER_VOICE_VOICES_PATH),
  ).data;
  const voiceMode = useIslandSettings().voiceAssistant;
  const voices = list?.voices ?? [];
  // The list comes from the bot's host, which is also where Talk speaks: its key decides.
  const unavailable = list !== null && !list.available;
  // Voice Mode's own voice as Talk will play it there: the voice this window sends when it picks
  // ElevenLabs, else the host's saved one when the host speaks through ElevenLabs.
  const fallbackId = unavailable
    ? null
    : voiceMode.ttsProvider === "elevenlabs"
      ? voiceMode.elevenlabsCustomVoiceId || voiceMode.elevenlabsVoice
      : voiceMode.ttsProvider === "auto"
        ? (list?.selectedVoiceId ?? null)
        : null;
  const fallback = voices.find((voice) => voice.id === fallbackId);
  // Without a key there, Talk can't speak the saved voice, so the field shows the fallback.
  const chosen = unavailable ? undefined : voices.find((voice) => voice.id === value);
  const defaultLabel = fallback
    ? gt`Voice Mode's voice (${{ name: fallback.name }})`
    : gt`Voice Mode's voice`;
  const sample = (chosen ?? fallback)?.previewUrl ?? null;

  return (
    <div className="flex items-center gap-1.5" data-matter-bot-voice="">
      {unavailable ? (
        <span className="text-muted-foreground text-xs" data-matter-bot-voice-note="">
          {value
            ? gt`Its own voice needs an ElevenLabs key where it runs.`
            : gt`Add an ElevenLabs key in Settings → Voice to choose one.`}
        </span>
      ) : null}
      {/* Keyed by clip: choosing another voice remounts it, which stops a sample still playing. */}
      <VoiceSample key={sample ?? ""} url={sample} />
      <Select
        value={chosen ? chosen.id : DEFAULT}
        disabled={disabled || unavailable}
        onValueChange={(next) => onChange(next === DEFAULT || next === null ? null : next)}
      >
        <SelectTrigger size="sm" aria-label={gt`Voice`} className="min-w-44">
          <SelectValue>
            {chosen?.name ?? (value && !unavailable ? value : defaultLabel)}
          </SelectValue>
        </SelectTrigger>
        <SelectPopup align="end" alignItemWithTrigger={false}>
          <SelectItem value={DEFAULT}>{defaultLabel}</SelectItem>
          {voices
            .filter((voice) => !voice.custom)
            .map((voice) => (
              <SelectItem key={voice.id} value={voice.id}>
                {voice.description ? (
                  <span className="flex items-baseline gap-1.5">
                    {voice.name}
                    <span className="text-muted-foreground text-xs">{voice.description}</span>
                  </span>
                ) : (
                  voice.name
                )}
              </SelectItem>
            ))}
        </SelectPopup>
      </Select>
    </div>
  );
}

/** ElevenLabs' own sample of the voice, played in place. */
function VoiceSample({ url }: { url: string | null }) {
  const gt = useGT();
  const audio = useRef<HTMLAudioElement | null>(null);
  const [playing, setPlaying] = useState(false);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- a sample still playing stops when the field goes away
  useEffect(
    () => () => {
      audio.current?.pause();
      audio.current = null;
    },
    [],
  );
  if (url === null) return null;
  const label = playing ? gt`Stop sample` : gt`Play sample`;
  const toggle = () => {
    if (playing) {
      audio.current?.pause();
      setPlaying(false);
      return;
    }
    const clip = new Audio(url);
    audio.current = clip;
    clip.onended = () => setPlaying(false);
    clip.onerror = () => setPlaying(false);
    setPlaying(true);
    void clip.play().catch(() => setPlaying(false));
  };
  return (
    <Tooltip>
      <TooltipTrigger
        render={
          <Button
            type="button"
            size="icon-xs"
            variant="ghost"
            aria-label={label}
            onClick={toggle}
          />
        }
      >
        {playing ? <PauseIcon /> : <Volume2Icon />}
      </TooltipTrigger>
      <TooltipPopup side="top">{label}</TooltipPopup>
    </Tooltip>
  );
}
