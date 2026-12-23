import { useState } from "react";

import { probeNativeVoiceRuntime } from "../../island/voiceNativeRuntime";
import { usePermissionStatus } from "../permissions/usePermissionStatus";

/** What a choice in first run can need from macOS. */
type OnboardingPermission = "microphone";

/**
 * SWAP HERE when `desktopBridge.guidePermissions` lands: `ask` and `openSettings` both become
 * `guidePermissions({ permissions: [permission], from })`, and `granted` becomes
 * `checkSystemPermission(permission)`. That check never prompts, so `status` can then run at rest.
 */
const mac = {
  /** Prompts the first time. After a refusal macOS answers no at once, without asking again. */
  granted: async (_permission: OnboardingPermission) => {
    const runtime = await probeNativeVoiceRuntime();
    return (await runtime?.command({ type: "global-request-permission" })) === true;
  },
  openSettings: async (_permission: OnboardingPermission) => {
    const runtime = await probeNativeVoiceRuntime();
    await runtime?.command({ type: "open-mic-settings" });
  },
};

/** Asks for one permission on request, then follows it live until macOS grants it. */
export function useOnboardingPermission(permission: OnboardingPermission) {
  const [answer, setAnswer] = useState<"unasked" | "asking" | "granted" | "refused">("unasked");
  const { status } = usePermissionStatus(
    async () => ({ granted: await mac.granted(permission) }),
    { granted: false },
    answer === "refused",
  );
  const ask = async () => {
    setAnswer("asking");
    const granted = await mac.granted(permission).catch(() => false);
    setAnswer(granted ? "granted" : "refused");
  };
  return {
    state: status.granted ? "granted" : answer,
    ask: () => void ask(),
    openSettings: () => void mac.openSettings(permission).catch(() => undefined),
  };
}
