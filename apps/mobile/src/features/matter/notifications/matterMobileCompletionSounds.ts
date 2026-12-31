import * as AsyncResult from "effect/reactivity/AsyncResult";
import { createAudioPlayer } from "expo-audio";
import { File, Paths } from "expo-file-system";

import {
  encodeMatterCompletionSoundWav,
  type MatterRenderedSoundId,
} from "../../../../../../matter/notification-sounds/completionSounds";
import { disposeAudioPlayer } from "../../../lib/audioSession";
import { appAtomRegistry } from "../../../state/atom-registry";
import { mobilePreferencesAtom } from "../../../state/preferences";
import { getMatterMobileNotificationSounds } from "./matterNotificationSoundsStore";

const SOUND_FILE_PREFIX = "matter-completion-sound-v2";
const PLAYBACK_FAILSAFE_MS = 2_000;
const COALESCE_WINDOW_MS = 500;

const cachedSoundUris = new Map<MatterRenderedSoundId, Promise<string | null>>();
const lastPlayedAt = new Map<string, number>();

export type MobileCompletionSoundKind = "completion" | "subagent-completion";

async function ensureSoundFileUri(sound: MatterRenderedSoundId): Promise<string | null> {
  const existing = cachedSoundUris.get(sound);
  if (existing) return existing;

  const work = (async (): Promise<string | null> => {
    try {
      const file = new File(Paths.cache, `${SOUND_FILE_PREFIX}-${sound}.wav`);
      const wav = encodeMatterCompletionSoundWav(sound);
      file.create({ overwrite: true });
      await file.write(wav);
      return file.uri;
    } catch {
      cachedSoundUris.delete(sound);
      return null;
    }
  })();

  cachedSoundUris.set(sound, work);
  return work;
}

async function playSoundFile(sound: MatterRenderedSoundId): Promise<boolean> {
  const uri = await ensureSoundFileUri(sound);
  if (!uri) return false;

  try {
    const player = createAudioPlayer(
      { uri },
      { updateInterval: 100, keepAudioSessionActive: true },
    );
    let disposed = false;
    let failsafe: ReturnType<typeof setTimeout> | undefined;
    let subscription: { remove(): void } | undefined;

    const cleanup = () => {
      if (disposed) return;
      disposed = true;
      if (failsafe !== undefined) clearTimeout(failsafe);
      subscription?.remove();
      try {
        disposeAudioPlayer(player);
      } catch {}
    };

    subscription = player.addListener?.("playbackStatusUpdate", (status) => {
      const error = (status as { readonly error?: unknown }).error;
      if (status.didJustFinish || (typeof error === "string" && error.length > 0)) {
        cleanup();
      }
    });
    failsafe = setTimeout(cleanup, PLAYBACK_FAILSAFE_MS);
    player.play();
    return true;
  } catch {
    return false;
  }
}

function isCompletionAudioMutedByPreferences(): boolean {
  const prefs = appAtomRegistry.get(mobilePreferencesAtom);
  return AsyncResult.isSuccess(prefs) && prefs.value.notificationsOnlyWhenNeeded === true;
}

/**
 * Plays the chosen completion sound on mobile when a main agent or subagent task finishes in
 * the foreground, honoring both per-kind `"off"` and
 * `notificationsOnlyWhenNeeded` ("Finished turns stay quiet").
 */
export async function playMobileCompletionSound(kind: MobileCompletionSoundKind): Promise<boolean> {
  if (isCompletionAudioMutedByPreferences()) return false;
  const sounds = getMatterMobileNotificationSounds();
  const choice = kind === "subagent-completion" ? sounds.subagentComplete : sounds.agentComplete;
  if (choice === "off") return false;

  const now = Date.now();
  const previous = lastPlayedAt.get(kind) ?? 0;
  if (now - previous < COALESCE_WINDOW_MS) return false;
  lastPlayedAt.set(kind, now);

  return playSoundFile(choice);
}

/** Previews a completion sound immediately from Mobile Settings. */
export async function previewMobileCompletionSound(sound: MatterRenderedSoundId): Promise<boolean> {
  return playSoundFile(sound);
}
