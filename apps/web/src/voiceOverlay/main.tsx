import { useEffect, useRef, useState } from "react";
import { createRoot } from "react-dom/client";
import "../index.css";

import { SharedTooltipProvider } from "../components/ui/shared-tooltip";
import { refreshTheme, useTheme } from "../hooks/useTheme";
import { observeResize } from "../lib/observeResize";
import { I18nProvider } from "../i18n/I18nProvider";
import { startI18n, whenLocaleReady } from "../i18n/runtime";
import { VoiceOrbOverlay } from "../island/voiceOrb/VoiceOrbOverlay";
import {
  VOICE_ORB_PANEL_PAD_BOTTOM,
  VOICE_ORB_PANEL_PAD_TOP,
  type VoiceOrbPanelAction,
} from "../../../../matter/voice-assistant/voiceOrbPanel";
import type { VoiceOverlaySnapshot } from "../../../../matter/voice-assistant/voiceOverlaySnapshot";

/** Exposed by the desktop's `voice-orb-panel-preload`. */
type PanelSnapshot = VoiceOverlaySnapshot & { epoch: string };
interface VoiceOrbPanelBridge {
  readonly onSnapshot: (listener: (snapshot: PanelSnapshot) => void) => () => void;
  readonly sendAction: (event: {
    epoch: string;
    action: VoiceOrbPanelAction | "stop-speech";
  }) => void;
  readonly setLayout: (layout: { readonly height: number; readonly interactive: boolean }) => void;
}

const bridge = (window as unknown as { matterVoiceOrbPanel?: VoiceOrbPanelBridge })
  .matterVoiceOrbPanel;

/** The desktop's floating Voice Mode panel: the in-page overlay, fed over IPC. */
function VoiceOrbPanel(props: { readonly bridge: VoiceOrbPanelBridge }) {
  const { bridge } = props;
  // Subscribes to the stored theme and the system scheme, so the panel follows both.
  useTheme();
  const [snapshot, setSnapshot] = useState<PanelSnapshot | null>(null);
  const frameRef = useRef<HTMLDivElement>(null);
  const interactiveRef = useRef(false);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- subscribes to snapshots from Electron main
  useEffect(() => bridge.onSnapshot(setSnapshot), [bridge]);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- reports the card's height so main sizes the window to it
  useEffect(() => {
    const frame = frameRef.current;
    if (!frame) return;
    return observeResize(frame, () =>
      bridge.setLayout({
        height: Math.ceil(frame.getBoundingClientRect().height),
        interactive: interactiveRef.current,
      }),
    );
  }, [bridge]);

  const setInteractive = (interactive: boolean) => {
    interactiveRef.current = interactive;
    const frame = frameRef.current;
    if (frame) {
      bridge.setLayout({ height: Math.ceil(frame.getBoundingClientRect().height), interactive });
    }
  };

  const send = (action: VoiceOrbPanelAction | "stop-speech") => {
    if (snapshot) bridge.sendAction({ action, epoch: snapshot.epoch });
  };
  return (
    <div
      ref={frameRef}
      className="flex justify-center px-4"
      style={{ paddingTop: VOICE_ORB_PANEL_PAD_TOP, paddingBottom: VOICE_ORB_PANEL_PAD_BOTTOM }}
    >
      {snapshot ? (
        <div
          onPointerEnter={() => setInteractive(true)}
          onPointerLeave={() => setInteractive(false)}
        >
          <VoiceOrbOverlay
            snapshot={snapshot}
            onOpen={snapshot.threadTitle !== null ? () => send("open") : null}
            onToggleMute={() => send("toggle-mute")}
            onStop={() => send("stop-speech")}
            onEnd={() => send("end")}
            onAction={(id) => send(`action:${id}`)}
          />
        </div>
      ) : null}
    </div>
  );
}

const root = document.getElementById("matter-voice-overlay");
if (root && bridge) {
  refreshTheme();
  startI18n();
  void whenLocaleReady().then(() =>
    createRoot(root).render(
      <I18nProvider>
        <SharedTooltipProvider>
          <VoiceOrbPanel bridge={bridge} />
        </SharedTooltipProvider>
      </I18nProvider>,
    ),
  );
}
