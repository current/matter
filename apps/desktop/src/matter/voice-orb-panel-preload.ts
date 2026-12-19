import { contextBridge, ipcRenderer } from "electron";

import {
  VOICE_ORB_PANEL_ACTION_CHANNEL,
  VOICE_ORB_PANEL_LAYOUT_CHANNEL,
  VOICE_ORB_PANEL_SNAPSHOT_CHANNEL,
  type VoiceOrbPanelAction,
} from "../../../../matter/voice-assistant/voiceOrbPanel.ts";

contextBridge.exposeInMainWorld("matterVoiceOrbPanel", {
  /** Each snapshot is a `VoiceOverlaySnapshot` from the main renderer. */
  onSnapshot: (listener: (snapshot: object) => void) => {
    const handler = (_event: Electron.IpcRendererEvent, value: unknown) => {
      if (typeof value === "object" && value !== null) listener(value);
    };
    ipcRenderer.on(VOICE_ORB_PANEL_SNAPSHOT_CHANNEL, handler);
    return () => ipcRenderer.removeListener(VOICE_ORB_PANEL_SNAPSHOT_CHANNEL, handler);
  },
  sendAction: (action: { epoch: string; action: VoiceOrbPanelAction | "stop-speech" }) => {
    ipcRenderer.send(VOICE_ORB_PANEL_ACTION_CHANNEL, action);
  },
  /** The card's height in CSS px (window padding included) and whether the pointer is on it. */
  setLayout: (layout: { readonly height: number; readonly interactive: boolean }) => {
    ipcRenderer.send(VOICE_ORB_PANEL_LAYOUT_CHANNEL, layout);
  },
});
