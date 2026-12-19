import { AsyncResult } from "effect/reactivity";
import { createAudioPlayer } from "expo-audio";
import { File, Paths } from "expo-file-system";

import {
  CYMATICS_SAMPLE_RATE,
  encodeCymaticsSoundWav,
  type CymaticsRecipeName,
} from "../../../../../../matter/notification-sounds/cymaticsSounds";
import { disposeAudioPlayer } from "../../../lib/audioSession";
import { appAtomRegistry } from "../../../state/atom-registry";
import { mobilePreferencesAtom } from "../../../state/preferences";
import { getMatterMobileNotificationSounds } from "./matterNotificationSoundsStore";

const SOUND_FILE_PREFIX = "matter-completion-sound-v1";
const PLAYBACK_FAILSAFE_MS = 2_000;
const COALESCE_WINDOW_MS = 500;

const cachedSoundUris = new Map<CymaticsRecipeName, Promise<string | null>>();
const lastPlayedAt = new Map<string, number>();

export type MobileCompletionSoundKind = "completion" | "subagent-completion";

async function ensureSoundFileUri(recipe: CymaticsRecipeName): Promise<string | null> {
  const existing = cachedSoundUris.get(recipe);
  if (existing) return existing;

  const work = (async (): Promise<string | null> => {
    try {
      const file = new File(Paths.cache, `${SOUND_FILE_PREFIX}-${recipe}.wav`);
      const wav = encodeCymaticsSoundWav(recipe, CYMATICS_SAMPLE_RATE);
      file.create({ overwrite: true });
      await file.write(wav);
      return file.uri;
    } catch {
      cachedSoundUris.delete(recipe);
      return null;
    }
  })();

  cachedSoundUris.set(recipe, work);
  return work;
}

async function playRecipeFile(recipe: CymaticsRecipeName): Promise<boolean> {
  const uri = await ensureSoundFileUri(recipe);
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
 * Plays the configured Cymatics completion sound (`arp` or `ding`) on mobile when a main agent
 * or subagent task finishes in the foreground, honoring both per-kind `"off"` and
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

  return playRecipeFile(choice);
}

/** Previews a Cymatics completion sound immediately from Mobile Settings. */
export async function previewMobileCompletionSound(recipe: CymaticsRecipeName): Promise<boolean> {
  return playRecipeFile(recipe);
}
