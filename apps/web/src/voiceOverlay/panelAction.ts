import { isVoiceOrbPanelAction } from "../../../../matter/voice-assistant/voiceOrbPanel";

export function panelAction(raw: unknown, epoch: string) {
  if (
    !raw ||
    typeof raw !== "object" ||
    !("epoch" in raw) ||
    raw.epoch !== epoch ||
    !("action" in raw)
  )
    return null;
  return raw.action === "stop-speech" || isVoiceOrbPanelAction(raw.action) ? raw.action : null;
}
