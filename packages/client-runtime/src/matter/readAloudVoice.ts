import {
  MATTER_READ_ALOUD_VOICE,
  type ReadAloudSettings,
  type ServerConfig,
} from "@t3tools/contracts";

/**
 * The voice read aloud starts with on a provider: Matter's own on ElevenLabs, so one choice serves
 * reading aloud and Voice Mode, or the provider's default. One already saved is left alone.
 */
export const startingReadAloudVoice = (
  provider: ReadAloudSettings["provider"],
  serverConfig: Pick<ServerConfig, "environment"> | null | undefined,
): string =>
  provider === "elevenlabs" && serverConfig?.environment.capabilities.matterSharedVoice === true
    ? MATTER_READ_ALOUD_VOICE
    : "";
