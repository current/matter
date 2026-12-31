import { Slider } from "@expo/ui/swift-ui";
import { accessibilityLabel, accessibilityValue, disabled } from "@expo/ui/swift-ui/modifiers";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import { useAudioPlayerStatus } from "expo-audio";
import { useGT } from "gt-react-native";
import { useEffect, useRef, useState } from "react";
import { ActivityIndicator, AppState, Pressable, StyleSheet, View } from "react-native";

import { createAudioPlaybackSession } from "../../../../lib/audioSession";
import { usePlaybackAudioPlayer } from "../../../voice-input/usePlaybackAudioPlayer";
import { matterPhoneActions } from "../api/matterPhone";
import { errorHaptic, tapHaptic } from "../ui/haptics";
import { MNativeControl } from "../ui/MNativeControl";
import { MSymbol } from "../ui/MSymbol";
import { MText } from "../ui/MText";
import { useMatterFillInk, useMatterTintFill } from "../ui/tokens";
import { CallQuietText } from "./CallParts";
import { formatCallClock } from "./phoneCalls";

const DISC = 44;

/**
 * A call's recording, as Voice Memos plays one: Play, a scrubber and the time. The audio is
 * fetched on the first Play or scrub, since a call's WAV is a few megabytes, and kept on the
 * device after. A scrub before Play loads it at that point and waits for Play.
 */
export function CallRecording(props: {
  readonly environmentId: EnvironmentId;
  readonly callId: string;
  /** The call's own length, shown until the audio reports its duration. */
  readonly lengthMs: number | null;
}) {
  const gt = useGT();
  const [uri, setUri] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [failed, setFailed] = useState(false);
  // Where the audio starts once it is here, and whether Play was what asked for it.
  const [start, setStart] = useState(0);
  const [autoplay, setAutoplay] = useState(false);
  const request = useRef<AbortController | null>(null);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- stops the download when the sheet closes
  useEffect(() => () => request.current?.abort(), []);
  const load = () => {
    if (loading) return;
    setLoading(true);
    setFailed(false);
    const abort = new AbortController();
    request.current = abort;
    matterPhoneActions.recording(props.environmentId, props.callId, abort.signal).then(
      (file) => {
        if (!abort.signal.aborted) setUri(file);
      },
      () => {
        if (abort.signal.aborted) return;
        errorHaptic();
        setLoading(false);
        setFailed(true);
      },
    );
  };
  if (uri !== null) {
    return <Player uri={uri} lengthMs={props.lengthMs} start={start} autoplay={autoplay} />;
  }
  const length = props.lengthMs ?? 0;
  return (
    <View style={styles.row}>
      <PlayDisc
        label={loading ? gt`Loading the recording` : gt`Play Recording`}
        symbol="play.fill"
        busy={loading}
        onPress={() => {
          tapHaptic();
          setAutoplay(true);
          load();
        }}
      />
      <View style={styles.body}>
        <Scrubber
          fraction={start}
          disabled={length === 0}
          label={gt`Recording position`}
          value={formatCallClock(start * length)}
          onSeek={(fraction) => {
            setStart(fraction);
            load();
          }}
        />
        <View style={styles.times}>
          {failed ? (
            <MText variant="caption1" color="errorInk">
              {gt`The recording couldn’t be loaded. Tap Play to try again.`}
            </MText>
          ) : (
            <CallQuietText variant="caption1" tabular>
              {formatCallClock(start * length)}
            </CallQuietText>
          )}
          {failed || props.lengthMs === null ? null : (
            <CallQuietText variant="caption1" tabular>
              {formatCallClock(props.lengthMs)}
            </CallQuietText>
          )}
        </View>
      </View>
    </View>
  );
}

function Player(props: {
  readonly uri: string;
  readonly lengthMs: number | null;
  /** Where it starts, as a fraction of its length: the point scrubbed to before it loaded. */
  readonly start: number;
  readonly autoplay: boolean;
}) {
  const gt = useGT();
  const player = usePlaybackAudioPlayer(props.uri);
  const status = useAudioPlayerStatus(player);
  const [requested, setRequested] = useState(false);
  const playback = createAudioPlaybackSession(player, false, setRequested);
  const started = useRef(false);
  const { start, autoplay } = props;
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- once the native player has loaded the file: go to where the scrubber was left, and play if Play is what fetched it
  useEffect(() => {
    if (!status.isLoaded || started.current) return;
    started.current = true;
    const from = start > 0 ? () => player.seekTo(start * status.duration) : undefined;
    if (autoplay) void playback.play(from).catch(() => {});
    else void from?.().catch(() => {});
  }, [status.isLoaded, status.duration, playback, player, start, autoplay]);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- keeps the shared audio session in step with the native player's status
  useEffect(() => {
    if (status.didJustFinish) playback.pause();
    else playback.playingChanged(status.playing);
  }, [status.didJustFinish, status.playing, playback]);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- pauses the native player when the app leaves the foreground or the sheet closes
  useEffect(() => {
    const subscription = AppState.addEventListener("change", (state) => {
      if (state !== "active") playback.pause();
    });
    return () => {
      subscription.remove();
      playback.pause();
    };
  }, [playback]);

  const duration =
    Number.isFinite(status.duration) && status.duration > 0
      ? status.duration
      : (props.lengthMs ?? 0) / 1000;
  const position = Math.min(duration, Math.max(0, status.currentTime || 0));
  const playing = status.playing || requested;
  const atEnd = duration > 0 && position >= duration - 0.05;
  const seek = (seconds: number) =>
    void player.seekTo(Math.min(duration, Math.max(0, seconds))).catch(() => {});
  const toggle = () => {
    tapHaptic();
    if (playing) playback.pause();
    else void playback.play(atEnd ? () => player.seekTo(0) : undefined).catch(() => {});
  };
  return (
    <View style={styles.row}>
      <PlayDisc
        label={playing ? gt`Pause` : gt`Play Recording`}
        symbol={playing ? "pause.fill" : "play.fill"}
        busy={!status.isLoaded}
        onPress={toggle}
      />
      <View style={styles.body}>
        <Scrubber
          fraction={duration > 0 ? position / duration : 0}
          disabled={duration === 0}
          label={gt`Recording position`}
          value={gt`${{ position: formatCallClock(position * 1000) }} of ${{ duration: formatCallClock(duration * 1000) }}`}
          onSeek={(fraction) => seek(fraction * duration)}
        />
        <View style={styles.times}>
          <CallQuietText variant="caption1" tabular>
            {formatCallClock(position * 1000)}
          </CallQuietText>
          <CallQuietText variant="caption1" tabular>
            {formatCallClock(duration * 1000)}
          </CallQuietText>
        </View>
      </View>
    </View>
  );
}

function PlayDisc(props: {
  readonly label: string;
  readonly symbol: "play.fill" | "pause.fill";
  readonly busy: boolean;
  readonly onPress: () => void;
}) {
  const fill = useMatterTintFill();
  const ink = useMatterFillInk();
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={props.label}
      accessibilityState={{ busy: props.busy, disabled: props.busy }}
      disabled={props.busy}
      onPress={props.onPress}
      style={({ pressed }) => [styles.disc, { backgroundColor: fill, opacity: pressed ? 0.7 : 1 }]}
    >
      {props.busy ? (
        <ActivityIndicator size="small" color={ink} />
      ) : (
        <MSymbol name={props.symbol} size={17} tintColor={ink} />
      )}
    </Pressable>
  );
}

/**
 * UIKit's slider: a thumb to drag, a 44pt target, and VoiceOver's adjustable control. It follows
 * the drag itself and seeks once the thumb is let go.
 */
function Scrubber(props: {
  readonly fraction: number;
  readonly disabled: boolean;
  readonly label: string;
  readonly value: string;
  readonly onSeek: (fraction: number) => void;
}) {
  const tint = useMatterTintFill();
  const [draft, setDraft] = useState<number | null>(null);
  const dragging = useRef(false);
  return (
    <MNativeControl kind="slider" seedColor={tint}>
      <Slider
        value={draft ?? Math.min(1, Math.max(0, props.fraction))}
        min={0}
        max={1}
        modifiers={[
          disabled(props.disabled),
          accessibilityLabel(props.label),
          accessibilityValue(props.value),
        ]}
        onValueChange={(value) => {
          // VoiceOver's adjustments come without a drag, and seek at once.
          if (dragging.current) setDraft(value);
          else props.onSeek(value);
        }}
        onEditingChanged={(editing) => {
          dragging.current = editing;
          if (editing || draft === null) return;
          props.onSeek(draft);
          setDraft(null);
        }}
      />
    </MNativeControl>
  );
}

const styles = StyleSheet.create({
  row: {
    flexDirection: "row",
    alignItems: "center",
    gap: 12,
    paddingHorizontal: 16,
    paddingVertical: 12,
  },
  disc: {
    width: DISC,
    height: DISC,
    borderRadius: DISC / 2,
    alignItems: "center",
    justifyContent: "center",
  },
  body: { flex: 1, minWidth: 0 },
  times: { flexDirection: "row", justifyContent: "space-between", gap: 12 },
});
