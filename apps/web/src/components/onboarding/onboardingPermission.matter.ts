import { useState } from "react";

import { probeNativeVoiceRuntime } from "../../island/voiceNativeRuntime";
import { usePermissionStatus } from "../permissions/usePermissionStatus";

/** What a choice in first run can need from macOS. */
type OnboardingPermission = "microphone";

/** The click that asked, so the guide's card can fly out of it. */
type ClickPoint = { readonly x: number; readonly y: number };

/** `feat/permission-guide` adds this to the desktop bridge; use the contract's own type once it lands. */
interface PermissionGuideBridge {
  /** Asks macOS first if it never has, then opens System Settings with the card beside it. */
  readonly guidePermissions?: (input: {
    readonly permissions: ReadonlyArray<OnboardingPermission>;
    readonly from?: ClickPoint;
  }) => Promise<boolean>;
  /** Never prompts. */
  readonly checkSystemPermission?: (permission: OnboardingPermission) => Promise<boolean>;
}

const mac = {
  guide: () => window.desktopBridge as PermissionGuideBridge | undefined,
  /** Without the guide this prompts the first time. After a refusal macOS answers no at once. */
  granted: async (permission: OnboardingPermission) => {
    const bridge = mac.guide();
    if (bridge?.guidePermissions && bridge.checkSystemPermission) {
      return bridge.checkSystemPermission(permission);
    }
    const runtime = await probeNativeVoiceRuntime();
    return (await runtime?.command({ type: "global-request-permission" })) === true;
  },
  openSettings: async (permission: OnboardingPermission, from: ClickPoint) => {
    const bridge = mac.guide();
    if (bridge?.guidePermissions) {
      await bridge.guidePermissions({ permissions: [permission], from });
      return;
    }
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
  const ask = async (from: ClickPoint) => {
    setAnswer("asking");
    if (mac.guide()?.guidePermissions) {
      await mac.openSettings(permission, from).catch(() => undefined);
    }
    const granted = await mac.granted(permission).catch(() => false);
    setAnswer(granted ? "granted" : "refused");
  };
  return {
    state: status.granted ? "granted" : answer,
    ask: (from: ClickPoint) => void ask(from),
    openSettings: (from: ClickPoint) =>
      void mac.openSettings(permission, from).catch(() => undefined),
  };
}
