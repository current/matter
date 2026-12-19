import * as Schema from "effect/Schema";
import { msg, type Msg } from "gt-react";

import {
  DEFAULT_MATTER_NOTIFICATION_SOUNDS,
  MATTER_COMPLETION_SOUND_IDS,
  MATTER_NOTIFICATION_SOUNDS_STORAGE_KEY,
  type MatterCompletionSoundId,
  type MatterNotificationSoundsConfig,
  isMatterCompletionSoundId,
  parseMatterNotificationSoundsConfig,
} from "../../../matter/notification-sounds/cymaticsSounds";
import { readLocalStorageValue, useLocalStorage } from "./hooks/useLocalStorage";

export {
  DEFAULT_MATTER_NOTIFICATION_SOUNDS,
  MATTER_COMPLETION_SOUND_IDS,
  isMatterCompletionSoundId,
  type MatterCompletionSoundId,
  type MatterNotificationSoundsConfig,
};

export const MatterCompletionSoundSchema = Schema.Literals(["arp", "ding", "classic", "off"]);

export const MatterNotificationSoundsSchema = Schema.Struct({
  agentComplete: MatterCompletionSoundSchema,
  subagentComplete: MatterCompletionSoundSchema,
});

export const MATTER_COMPLETION_SOUND_LABELS = {
  arp: msg({ context: "completion notification sound name" })`Arp`,
  ding: msg({ context: "completion notification sound name" })`Ding`,
  classic: msg({ context: "completion notification sound name" })`Classic`,
  off: msg({ context: "completion notification sound name" })`Off`,
} satisfies Record<MatterCompletionSoundId, string | Msg>;

export function readMatterNotificationSounds(): MatterNotificationSoundsConfig {
  const stored = readLocalStorageValue(
    MATTER_NOTIFICATION_SOUNDS_STORAGE_KEY,
    DEFAULT_MATTER_NOTIFICATION_SOUNDS,
    MatterNotificationSoundsSchema,
  );
  return parseMatterNotificationSoundsConfig(stored);
}

export function useMatterNotificationSounds() {
  return useLocalStorage(
    MATTER_NOTIFICATION_SOUNDS_STORAGE_KEY,
    DEFAULT_MATTER_NOTIFICATION_SOUNDS,
    MatterNotificationSoundsSchema,
  );
}
