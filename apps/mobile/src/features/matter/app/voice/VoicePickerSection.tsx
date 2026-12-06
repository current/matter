import type { PreparedConnection } from "@t3tools/client-runtime/connection";
import type { MatterVoiceList, MatterVoiceOption } from "@t3tools/contracts";
import { createAudioPlayer, type AudioPlayer } from "expo-audio";
import { useGT } from "gt-react-native";
import { useEffect, useRef, useState } from "react";
import { AppState, Pressable } from "react-native";

import { createAudioPlaybackSession, disposeAudioPlayer } from "../../../../lib/audioSession";
import { pickVoiceConnection } from "../../../matter-voice/mobileVoiceContext";
import { MRow, MSection } from "../ui/MList";
import { MSymbol } from "../ui/MSymbol";
import { selectionHaptic } from "../ui/haptics";
import { useMatterGlyphScale, useMatterTint } from "../ui/tokens";
import { voiceModeSupported } from "./voiceModeStore";
import { readVoiceList, saveVoice } from "./voiceRuntimeApi";

/** One sample at a time, stopped when another starts, the page closes or the app leaves. */
function useVoicePreview() {
  const [playingId, setPlayingId] = useState<string | null>(null);
  const current = useRef<{
    readonly player: AudioPlayer;
    readonly stop: () => void;
  } | null>(null);

  const stop = () => {
    current.current?.stop();
    current.current = null;
    setPlayingId(null);
  };

  const play = (voice: MatterVoiceOption) => {
    stop();
    if (!voice.previewUrl) return;
    const player = createAudioPlayer({ uri: voice.previewUrl }, { updateInterval: 250 });
    const session = createAudioPlaybackSession(player);
    let ended = false;
    const subscription = player.addListener("playbackStatusUpdate", (status) => {
      const { error } = status as typeof status & { readonly error?: unknown };
      if (status.didJustFinish || (typeof error === "string" && error.length > 0)) end();
    });
    function end() {
      if (ended) return;
      ended = true;
      subscription.remove();
      session.pause();
      disposeAudioPlayer(player);
      if (current.current?.player === player) {
        current.current = null;
        setPlayingId(null);
      }
    }
    current.current = { player, stop: end };
    setPlayingId(voice.id);
    void session.play().catch(end);
  };

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- stops the native sample player when the page closes or the app leaves the foreground
  useEffect(() => {
    const subscription = AppState.addEventListener("change", (state) => {
      if (state !== "active") current.current?.stop();
    });
    return () => {
      subscription.remove();
      current.current?.stop();
    };
  }, []);

  return { playingId, play, stop };
}

/**
 * Voice Mode's voice, kept on the machine Voice Mode talks to, so the phone and the desktop hear
 * the same one. Each voice plays ElevenLabs' own sample clip, which costs nothing.
 */
export function VoicePickerSection() {
  const gt = useGT();
  const tint = useMatterTint();
  const glyphScale = useMatterGlyphScale();
  // The machine Voice Mode would talk to with no chat open, as the page opens.
  const [machine] = useState<PreparedConnection | null>(() =>
    voiceModeSupported ? pickVoiceConnection() : null,
  );
  const [list, setList] = useState<MatterVoiceList | null>(null);
  const [failed, setFailed] = useState(false);
  const preview = useVoicePreview();

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- reads the voice list from the machine's fork-only route
  useEffect(() => {
    if (!machine) return;
    const abort = new AbortController();
    readVoiceList(machine, abort.signal)
      .then((next) => {
        if (!abort.signal.aborted) setList(next);
      })
      .catch(() => {
        if (!abort.signal.aborted) setFailed(true);
      });
    return () => abort.abort();
  }, [machine]);

  if (!voiceModeSupported || !machine || (!list && !failed)) return null;
  if (!list) {
    return (
      <MSection
        header={gt`Voice`}
        footer={gt`Couldn't load the voices from ${{ machine: machine.label }}.`}
      >
        {null}
      </MSection>
    );
  }

  const choose = (voice: MatterVoiceOption) => {
    selectionHaptic();
    preview.play(voice);
    if (voice.id === list.selectedVoiceId) return;
    const previous = list;
    setList({ ...list, selectedVoiceId: voice.id });
    setFailed(false);
    saveVoice(machine, voice.id, voice.custom).catch(() => {
      setList(previous);
      setFailed(true);
    });
  };

  const hasCustom = list.voices.some((voice) => voice.custom);
  const footer = failed
    ? gt`Couldn't save the voice on ${{ machine: machine.label }}. Try again.`
    : !list.available
      ? gt`Add an ElevenLabs key in Matter's Voice settings on ${{ machine: machine.label }} to hear the voices.`
      : hasCustom
        ? gt`Voice Mode speaks in this voice on ${{ machine: machine.label }} and every device that uses it. Choosing another voice replaces the custom voice set there.`
        : gt`Voice Mode speaks in this voice on ${{ machine: machine.label }} and every device that uses it.`;

  return (
    <MSection header={gt`Voice`} footer={footer}>
      {list.voices.map((voice) => {
        const playing = preview.playingId === voice.id;
        const name = voice.name || gt`Custom Voice`;
        const description = voice.custom
          ? gt`Custom`
          : voice.description
            ? voice.description.charAt(0).toUpperCase() + voice.description.slice(1)
            : null;
        return (
          <MRow
            key={voice.id}
            title={name}
            subtitle={description}
            accessibilityHint={
              voice.previewUrl ? gt`Chooses this voice and plays a sample.` : undefined
            }
            leading={
              <Pressable
                accessible={false}
                disabled={!voice.previewUrl}
                hitSlop={8}
                onPress={() => (playing ? preview.stop() : preview.play(voice))}
              >
                <MSymbol
                  name={playing ? "stop.circle.fill" : "play.circle.fill"}
                  size={28 * glyphScale}
                  tintColor={voice.previewUrl ? tint : undefined}
                  color={voice.previewUrl ? undefined : "tertiaryLabel"}
                />
              </Pressable>
            }
            accessory={voice.id === list.selectedVoiceId ? "check" : "none"}
            onPress={() => choose(voice)}
          />
        );
      })}
    </MSection>
  );
}
