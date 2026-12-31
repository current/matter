import {
  MATTER_VOICE_VOICES_PATH,
  type MatterVoiceList,
  type MatterVoiceOption,
} from "@t3tools/contracts/matterVoice";
import { T, useGT } from "gt-react";
import { PauseIcon, Volume2Icon } from "lucide-react";
import { useEffect, useRef, useState } from "react";

import { matterApiRequest, type MatterApiConfig } from "../../../addons/matterApi";
import { useIslandSettings } from "../../../island/islandSettingsStore";
import {
  libraryVoiceLabel,
  MatterVoiceLibraryDialog,
} from "../../matter/voice/MatterVoiceLibraryDialog";
import { Button } from "../../ui/button";
import {
  Select,
  SelectGroup,
  SelectGroupLabel,
  SelectItem,
  SelectPopup,
  SelectSeparator,
  SelectTrigger,
  SelectValue,
} from "../../ui/select";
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
  // The bot's own voice rides along, so a Voice Library pick keeps its name.
  const list = useMatterBotsQuery(`voices|${value ?? ""}`, (signal) =>
    matterApiRequest<MatterVoiceList>(
      config,
      value
        ? `${MATTER_VOICE_VOICES_PATH}?include=${encodeURIComponent(value)}`
        : MATTER_VOICE_VOICES_PATH,
      { signal },
    ),
  ).data;
  const [libraryOpen, setLibraryOpen] = useState(false);
  const [picked, setPicked] = useState<{ id: string; name: string } | null>(null);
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
  const presets = voices.filter((voice) => voiceSource(voice) === "preset");
  const accountVoices = voices.filter((voice) => voiceSource(voice) === "account");
  const extra =
    chosen && !presets.includes(chosen) && !accountVoices.includes(chosen) ? chosen : null;
  const chosenName =
    chosen?.name ?? (value && picked?.id === value ? picked.name : (value ?? null));

  return (
    <div
      className="flex flex-wrap items-center gap-1.5 @min-[32rem]/settings-row:max-w-80 @min-[32rem]/settings-row:justify-end"
      data-matter-bot-voice=""
    >
      {unavailable ? (
        <span
          className="text-muted-foreground text-xs @min-[32rem]/settings-row:text-end"
          data-matter-bot-voice-note=""
        >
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
          <SelectValue>{chosenName && !unavailable ? chosenName : defaultLabel}</SelectValue>
        </SelectTrigger>
        <SelectPopup align="end" alignItemWithTrigger={false}>
          <SelectItem value={DEFAULT}>{defaultLabel}</SelectItem>
          {extra ? <VoiceItem voice={extra} /> : null}
          {presets.map((voice) => (
            <VoiceItem key={voice.id} voice={voice} />
          ))}
          {accountVoices.length > 0 ? (
            <>
              <SelectSeparator />
              <SelectGroup>
                <SelectGroupLabel>
                  <T>Your voices</T>
                </SelectGroupLabel>
                {accountVoices.map((voice) => (
                  <VoiceItem key={voice.id} voice={voice} />
                ))}
              </SelectGroup>
            </>
          ) : null}
        </SelectPopup>
      </Select>
      {list?.library && !unavailable ? (
        <Button
          type="button"
          size="xs"
          variant="outline"
          disabled={disabled}
          onClick={() => setLibraryOpen(true)}
        >
          <T>Voice Library…</T>
        </Button>
      ) : null}
      <MatterVoiceLibraryDialog
        open={libraryOpen}
        onOpenChange={setLibraryOpen}
        config={config}
        selectedVoiceId={value}
        onUse={(voice) => {
          setPicked({ id: voice.id, name: libraryVoiceLabel(voice) });
          onChange(voice.id);
        }}
      />
    </div>
  );
}

/** Older servers mark only `custom`; newer ones say where each voice comes from. */
function voiceSource(voice: MatterVoiceOption) {
  return voice.source ?? (voice.custom ? "custom" : "preset");
}

function VoiceItem({ voice }: { voice: MatterVoiceOption }) {
  return (
    <SelectItem value={voice.id}>
      {voice.description ? (
        <span className="flex items-baseline gap-1.5">
          {voice.name}
          <span className="text-muted-foreground text-xs">{voice.description}</span>
        </span>
      ) : (
        voice.name
      )}
    </SelectItem>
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
