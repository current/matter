import type {
  VoiceBridgeEvent,
  VoiceBridgeTurnLatency,
} from "../../../../matter/voice-assistant/runtimeProtocol.ts";

/** The latest numbers for Voice Mode's live latency readout (native runtime only). */
export interface NativeVoiceLatency {
  readonly turn: VoiceBridgeTurnLatency | null;
  readonly micReadyMs: number | null;
  readonly connectMs: number | null;
  readonly hotkeyToOverlayMs: number | null;
  readonly model: string | null;
}

interface NativeVoiceBridge {
  command: (command: unknown) => Promise<unknown>;
  onEvent: (listener: (event: unknown) => void) => () => void;
}

let probed: Promise<NativeVoiceBridge | null> | null = null;
let available: NativeVoiceBridge | null = null;

/**
 * The desktop app's native Voice Mode runtime (macOS helper + server socket), or null where it
 * isn't running: the web app, other platforms, or a desktop build without the helper.
 */
export function probeNativeVoiceRuntime(): Promise<NativeVoiceBridge | null> {
  probed ??= (async () => {
    const bridge = (globalThis as { desktopBridge?: { voiceRuntime?: NativeVoiceBridge } })
      .desktopBridge?.voiceRuntime;
    if (!bridge) return null;
    // Main registers its handler once the helper is found, which can be after the window loads:
    // a rejected call means "not yet", an answer means "decided".
    for (let attempt = 0; attempt < 20; attempt++) {
      try {
        const status = (await bridge.command({ type: "status" })) as { available?: boolean } | null;
        available = status?.available ? bridge : null;
        return available;
      } catch {
        await new Promise((resolve) => setTimeout(resolve, 500));
      }
    }
    return null;
  })().finally(() => {
    if (!available) probed = null;
  });
  return probed;
}

export function nativeVoiceRuntime(): NativeVoiceBridge | null {
  return available;
}

export function onNativeVoiceEvent(listener: (event: VoiceBridgeEvent) => void): () => void {
  if (!available) return () => undefined;
  return available.onEvent((event) => listener(event as VoiceBridgeEvent));
}

/** Tells main when the Voice Mode bar has painted after a hotkey, for hotkey-to-overlay timing. */
export function reportNativeOverlayPainted(): void {
  if (!available || typeof requestAnimationFrame !== "function") return;
  const bridge = available;
  // The second frame callback runs once the first frame with the bar has been presented.
  requestAnimationFrame(() =>
    requestAnimationFrame(
      () =>
        void bridge.command({
          type: "overlay-shown",
          at: performance.timeOrigin + performance.now(),
        }),
    ),
  );
}

export function onVoiceHelperReady(listener: () => void) {
  const bridge = (globalThis as { desktopBridge?: { voiceRuntime?: NativeVoiceBridge } })
    .desktopBridge?.voiceRuntime;
  return bridge?.onEvent?.((event) => {
    if (event && typeof event === "object" && "type" in event && event.type === "helper-ready")
      listener();
  });
}
