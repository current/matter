import {
  isVoiceOrbStyle,
  type VoiceOrbStyle,
} from "../../../../../../../matter/voice-assistant/voiceOrbState";
import { createDeviceChoice } from "../ui/deviceChoice";

/** The Voice Mode visual on this device; Cloud, as on desktop, until one is picked. */
export const VOICE_ORB_STYLE_STORAGE_KEY = "mattr:voice-orb-style:v1";
const DEFAULT_STYLE: VoiceOrbStyle = "cloud";

export function parseStoredVoiceOrbStyle(raw: string | null): VoiceOrbStyle {
  if (raw === null) return DEFAULT_STYLE;
  try {
    const parsed: unknown = JSON.parse(raw);
    if (parsed === null || typeof parsed !== "object") return DEFAULT_STYLE;
    const value = (parsed as Record<string, unknown>)[VOICE_ORB_STYLE_STORAGE_KEY];
    return isVoiceOrbStyle(value) ? value : DEFAULT_STYLE;
  } catch {
    return DEFAULT_STYLE;
  }
}

const orbStyle = createDeviceChoice<VoiceOrbStyle>({
  fileName: "matter-voice-orb.json",
  parse: parseStoredVoiceOrbStyle,
  serialize: (value) => JSON.stringify({ [VOICE_ORB_STYLE_STORAGE_KEY]: value }),
  fallback: DEFAULT_STYLE,
});

/** The style picked on this device, outside React. */
export const currentVoiceOrbStyle = (): VoiceOrbStyle => orbStyle.get().value;
export const setVoiceOrbStyle = orbStyle.set;

export function useVoiceOrbStyle(): VoiceOrbStyle {
  return orbStyle.useChoice().value;
}
