import { useSyncExternalStore } from "react";

import {
  DEFAULT_MATTER_MOBILE_NOTIFICATION_SOUNDS,
  MATTER_NOTIFICATION_SOUNDS_STORAGE_KEY,
  type MatterMobileCompletionSoundId,
  type MatterMobileNotificationSoundsConfig,
  parseMatterMobileNotificationSoundsConfig,
} from "../../../../../../matter/notification-sounds/cymaticsSounds";
import { writeFileAtomically } from "../../../lib/atomic-file";

export type { MatterMobileCompletionSoundId };

// Its own file, keyed like the web's localStorage entry, so this device keeps its choice
// without adding fields to upstream's preferences schema.
const FILE_NAME = "matter-notification-sounds.json";

let config: MatterMobileNotificationSoundsConfig = DEFAULT_MATTER_MOBILE_NOTIFICATION_SOUNDS;
let changedBeforeLoad = false;
let loading: Promise<void> | null = null;
const listeners = new Set<() => void>();

function emit() {
  for (const listener of listeners) listener();
}

export function parseStoredMatterMobileNotificationSounds(
  raw: string | null,
): MatterMobileNotificationSoundsConfig {
  if (raw === null) return DEFAULT_MATTER_MOBILE_NOTIFICATION_SOUNDS;
  try {
    const parsed: unknown = JSON.parse(raw);
    if (parsed === null || typeof parsed !== "object") {
      return DEFAULT_MATTER_MOBILE_NOTIFICATION_SOUNDS;
    }
    return parseMatterMobileNotificationSoundsConfig(
      (parsed as Record<string, unknown>)[MATTER_NOTIFICATION_SOUNDS_STORAGE_KEY],
    );
  } catch {
    return DEFAULT_MATTER_MOBILE_NOTIFICATION_SOUNDS;
  }
}

async function storeFile() {
  const { File, Paths } = await import("expo-file-system");
  return new File(Paths.document, FILE_NAME);
}

function load() {
  loading ??= storeFile()
    .then(async (file) =>
      file.exists ? parseStoredMatterMobileNotificationSounds(await file.text()) : null,
    )
    .catch(() => null)
    .then((stored) => {
      if (
        stored === null ||
        changedBeforeLoad ||
        (stored.agentComplete === config.agentComplete &&
          stored.subagentComplete === config.subagentComplete)
      ) {
        return;
      }
      config = stored;
      emit();
    });
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  load();
  return () => listeners.delete(listener);
}

export function getMatterMobileNotificationSounds(): MatterMobileNotificationSoundsConfig {
  load();
  return config;
}

export function setMatterMobileNotificationSounds(
  patch: Partial<MatterMobileNotificationSoundsConfig>,
): void {
  changedBeforeLoad = true;
  const next: MatterMobileNotificationSoundsConfig = {
    agentComplete: patch.agentComplete ?? config.agentComplete,
    subagentComplete: patch.subagentComplete ?? config.subagentComplete,
  };
  if (
    next.agentComplete === config.agentComplete &&
    next.subagentComplete === config.subagentComplete
  ) {
    return;
  }
  config = next;
  emit();
  const snapshot = JSON.stringify({ [MATTER_NOTIFICATION_SOUNDS_STORAGE_KEY]: next });
  void storeFile()
    .then((file) => writeFileAtomically(file, snapshot))
    .catch(() => undefined);
}

export function useMatterMobileNotificationSounds(): MatterMobileNotificationSoundsConfig {
  return useSyncExternalStore(
    subscribe,
    getMatterMobileNotificationSounds,
    () => DEFAULT_MATTER_MOBILE_NOTIFICATION_SOUNDS,
  );
}
