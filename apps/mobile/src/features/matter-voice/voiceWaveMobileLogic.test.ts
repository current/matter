import { describe, expect, it } from "vite-plus/test";

import { VOICE_WAVE_FRAG } from "../../../../../matter/island/voiceWave";
import {
  buildVoiceWaveHtml,
  voiceWavePageLevel,
  voiceWavePageState,
  type VoiceWaveMobileMode,
} from "./voiceWaveMobileLogic";

describe("the voice wave on mobile", () => {
  it("draws the shared shader from a script that parses", () => {
    const html = buildVoiceWaveHtml();
    expect(html).toContain(JSON.stringify(VOICE_WAVE_FRAG));
    expect(html.split("</script>")).toHaveLength(2);
    const script = html.match(/<script>([\s\S]*)<\/script>/)![1]!;
    expect(() => new Function(script)).not.toThrow();
  });

  it("maps voice phases onto the shared wave states", () => {
    const page = (mode: VoiceWaveMobileMode, active = true, reducedMotion = false) =>
      voiceWavePageState({ mode, active, reducedMotion, dark: true });
    expect(page("hearing")).toEqual({ state: "listening", onDark: true, still: false });
    expect(page("muted", false)).toEqual({ state: "idle", onDark: true, still: true });
    expect(page("speaking", true, true)).toEqual({ state: "speaking", onDark: true, still: true });
  });

  it("sends the level in coarse steps", () => {
    expect(voiceWavePageLevel(0.43)).toBe(0.45);
    expect(voiceWavePageLevel(2)).toBe(1);
  });
});
