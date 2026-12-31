import { useNavigate } from "@tanstack/react-router";
import { EnvironmentId, ThreadId } from "@t3tools/contracts/baseSchemas";
import { useEffect, useState } from "react";

import { randomUUID } from "../lib/utils";
import { useStableCallback } from "../hooks/useStableCallback";
import { useIslandSettings } from "../island/islandSettingsStore";
import {
  useRunVoiceExceptionAction,
  useVoiceOverlaySnapshot,
} from "../island/voiceOrb/useVoiceOverlaySnapshot";
import {
  bargeInVoiceAssistant,
  voiceCaptureEpoch,
  setVoiceModeOpen,
  toggleVoiceAssistantMute,
  useVoiceAssistantState,
} from "../island/voiceAssistantStore";
import { useVoiceSessionView } from "../island/voiceSessionView";
import {
  createTrailingThrottle,
  shouldShowVoiceOrbPanel,
  type VoiceOrbPanelAction,
} from "../../../../matter/voice-assistant/voiceOrbPanel";
import { panelAction } from "./panelAction";
import type { VoiceOverlaySnapshot } from "../../../../matter/voice-assistant/voiceOverlaySnapshot";

const owner = randomUUID();
const panelEpoch = () => owner + "." + voiceCaptureEpoch();
type PanelBridge = NonNullable<NonNullable<Window["desktopBridge"]>["voiceOrbPanel"]>;

/** About 20 frames a second of audio level is all the panel's orb needs. */
const SYNC_INTERVAL_MS = 50;

/**
 * Feeds the desktop's floating orb panel while Voice Mode runs and Matter's window isn't in
 * front, and runs what its buttons ask for. Renders nothing.
 */
export function MatterVoiceOrbPanelBridge(props: { readonly mainWindowFocused: boolean }) {
  const bridge = window.desktopBridge?.voiceOrbPanel;
  const settings = useIslandSettings();
  const state = useVoiceAssistantState();
  const view = useVoiceSessionView();
  const navigate = useNavigate();
  const runException = useRunVoiceExceptionAction(view);

  const runAction = useStableCallback((action: VoiceOrbPanelAction) => {
    if (state.origin === "global") return;
    switch (action) {
      case "toggle-mute":
        toggleVoiceAssistantMute();
        return;
      case "end":
        setVoiceModeOpen(false);
        return;
      case "open": {
        const scope = state.scopedThread;
        if (!scope) return;
        void navigate({
          to: "/$environmentId/$threadId",
          params: {
            environmentId: EnvironmentId.make(scope.environmentId),
            threadId: ThreadId.make(scope.threadId),
          },
        });
        return;
      }
      default:
        runException(action.slice("action:".length) as Parameters<typeof runException>[0]);
    }
  });

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- subscribes to the panel's button presses from Electron main
  useEffect(() => {
    if (!bridge) return;
    return bridge.onAction((raw) => {
      if (!state.sessionOpen) return;
      const action = panelAction(raw, panelEpoch());
      if (action === "stop-speech") bargeInVoiceAssistant();
      else if (action) runAction(action);
    });
  }, [bridge, runAction, state.sessionOpen]);

  const show =
    bridge !== undefined &&
    shouldShowVoiceOrbPanel({
      sessionOpen: state.origin !== "global" && state.sessionOpen,
      mainWindowFocused: props.mainWindowFocused,
      voiceOverlay: settings.voiceOverlay,
      islandEnabled: settings.enabled,
    });
  return show ? <VoiceOrbPanelSync bridge={bridge} /> : null;
}

/** Mounted only while the panel shows, so a closed session costs no snapshots or IPC. */
function VoiceOrbPanelSync(props: { readonly bridge: PanelBridge }) {
  const { bridge } = props;
  const { snapshot } = useVoiceOverlaySnapshot();
  const [throttle] = useState(() =>
    createTrailingThrottle<VoiceOverlaySnapshot | null>(
      SYNC_INTERVAL_MS,
      (next) => void bridge.sync(next).catch(() => undefined),
      {
        now: () => performance.now(),
        schedule: (run, delayMs) => {
          const timer = setTimeout(run, delayMs);
          return () => clearTimeout(timer);
        },
      },
    ),
  );

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- pushes the overlay snapshot to the desktop panel
  useEffect(() => {
    const update = { ...snapshot, epoch: panelEpoch() };
    throttle.push(update);
  }, [throttle, snapshot]);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- hides the desktop panel when this unmounts
  useEffect(() => () => throttle.flushNow(null), [throttle]);

  return null;
}
