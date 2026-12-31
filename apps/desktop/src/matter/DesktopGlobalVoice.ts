// oxlint-disable effecttsgo/global-timers -- Electron shortcut and IPC callbacks run outside Effect.
import {
  MATTER_GLOBAL_VOICE_VERSION,
  type MatterGlobalVoiceCommand,
  type MatterGlobalVoiceConfigurationResult,
  type MatterGlobalVoiceHostEvent,
  type MatterGlobalVoicePresentation,
  type MatterGlobalVoiceShortcut,
  type MatterGlobalVoiceStart,
} from "@t3tools/contracts/matterGlobalVoice";
import {
  canCancelVoiceWork,
  updateVoiceWork,
} from "../../../../matter/voice-assistant/voiceSessionView.ts";
import type { IslandSettings, GlobalVoiceControl } from "../../../../matter/island/types.ts";
import type {
  GlobalBridgeEvent,
  VoiceRuntimeBridge,
} from "../../../../matter/voice-assistant/runtimeBridge.ts";

const aliases: Record<string, string> = {
  command: "cmd",
  commandorcontrol: "cmd",
  cmdorctrl: "cmd",
  mod: "cmd",
  meta: "cmd",
  super: "cmd",
  control: "ctrl",
  option: "alt",
  esc: "escape",
  return: "enter",
};
function normalizeVoiceShortcut(key: string) {
  return key
    .toLowerCase()
    .replaceAll("⌘", "cmd+")
    .replaceAll("⌥", "alt+")
    .replaceAll("⇧", "shift+")
    .replaceAll("⌃", "ctrl+")
    .split("+")
    .map((part) => aliases[part.trim()] ?? part.trim())
    .sort()
    .join("+");
}
type Registry = {
  register: (key: string, callback: () => void) => boolean;
  unregister: (key: string) => void;
};
const reserved = [
  "Cmd+Shift+D",
  "Cmd+Shift+Space",
  "Cmd+Space",
  "Cmd+Tab",
  "Cmd+Q",
  "Cmd+W",
  "Cmd+H",
  "Cmd+M",
  "Cmd+Comma",
  "Cmd+,",
  "Ctrl+Cmd+Q",
  "Cmd+Alt+Escape",
  "Cmd+Shift+3",
  "Cmd+Shift+4",
  "Cmd+Shift+5",
];
export function createVoiceRegistration(
  registry: Registry,
  gesture: (on: boolean) => void,
  toggle: () => void,
) {
  let bound: MatterGlobalVoiceShortcut = "off";
  return (
    next: MatterGlobalVoiceShortcut,
    island: IslandSettings,
    other: readonly string[] = [],
  ): MatterGlobalVoiceConfigurationResult => {
    const fail = (error: string) => ({ ok: false, error });
    if (
      next === "right-option" &&
      ((island.enabled && island.shortcut === "option") || other.includes("right-option"))
    )
      return fail("Option is already in use. Choose another shortcut.");
    if (typeof next === "object") {
      const key = normalizeVoiceShortcut(next.accelerator);
      if (
        !key.split("+").some((k) => ["cmd", "ctrl", "alt"].includes(k)) ||
        [...reserved, ...other].some((value) => normalizeVoiceShortcut(value) === key)
      )
        return fail("This shortcut is reserved. Choose another shortcut.");
      if (typeof bound === "object" && normalizeVoiceShortcut(bound.accelerator) === key)
        return { ok: true, error: null };
      try {
        if (!registry.register(next.accelerator, toggle))
          return fail("Shortcut in use. Check SnapShot and other apps.");
      } catch {
        return fail("This shortcut could not be registered.");
      }
    }
    try {
      if (next !== bound && (next === "right-option" || bound === "right-option"))
        gesture(next === "right-option");
      if (typeof bound === "object") registry.unregister(bound.accelerator);
    } catch {
      if (typeof next === "object") registry.unregister(next.accelerator);
      gesture(bound === "right-option");
      return fail("Could not change the shortcut.");
    }
    bound = next;
    return { ok: true, error: null };
  };
}

export function createDesktopGlobalVoice(deps: {
  nextId: () => string;
  bridge: VoiceRuntimeBridge;
  captureBusy?: () => boolean;
  registry: Registry;
  present: (view: MatterGlobalVoicePresentation | null) => void;
  host: (event: MatterGlobalVoiceHostEvent) => void;
  island: () => IslandSettings;
  settings: () => void;
  open: (environmentId: string, threadId: string, requestId?: string) => void;
}) {
  const { bridge, host } = deps;
  let config: Extract<MatterGlobalVoiceCommand, { type: "global-configure" }> | undefined;
  let view: MatterGlobalVoicePresentation | null = null;
  let busy = false;
  let suspended = false;
  let registered = false;
  let receiptTimer: ReturnType<typeof setTimeout> | undefined;
  let idleTimer: ReturnType<typeof setTimeout> | undefined;
  let reply = "";
  let lastLevelAt = -Infinity;
  const patch = (update: Partial<MatterGlobalVoicePresentation>) => {
    if (!view) return;
    view = { ...view, ...update };
    deps.present(view);
  };
  const cancelReceipt = () => {
    clearTimeout(receiptTimer);
    receiptTimer = undefined;
  };
  const clear = () => {
    cancelReceipt();
    clearTimeout(idleTimer);
    view = null;
    reply = "";
    deps.present(null);
  };
  const end = () => {
    if (!view) return;
    if (view.state !== "error") bridge.stop();
    if (view) clear();
  };
  const activity = () => {
    clearTimeout(idleTimer);
    idleTimer = setTimeout(() => {
      patch({ caption: "Voice Mode ends in 30 seconds.", tentative: false });
      idleTimer = setTimeout(end, 30000);
    }, 570000);
  };
  const start = (ptt: boolean, held = ptt) => {
    if (!registered || !config || suspended || view) return;
    const { target, allowIslandOverride } = config.settings;
    if (!deps.island().enabled && !allowIslandOverride) {
      host({
        type: "global-configuration-error",
        message: "Enable Matter Island or allow Global Voice Mode to show it.",
      });
      return;
    }
    const info: MatterGlobalVoiceStart = {
      globalVoiceVersion: MATTER_GLOBAL_VOICE_VERSION,
      sessionId: deps.nextId(),
      origin: "global",
      activeThreadId: null,
      inputMode: ptt ? "ptt" : "hands_free",
      target,
    };
    view = {
      sessionId: info.sessionId,
      inputMode: info.inputMode,
      held,
      state: "connecting",
      targetLabel:
        target.kind === "general" ? "General Assistant" : target.botName + " · " + target.hostLabel,
      muted: false,
      escapeSupported: false,
      caption: "",
      actionPill: null,
      receiptTarget: null,
      tentative: false,
      level: 0,
    };
    if (busy || bridge.busy || deps.captureBusy?.()) {
      patch({ state: "error", caption: "Finish dictation, Talk or in-chat Voice Mode first." });
      return;
    }
    host({ ...info, type: "starting" });
    deps.present(view);
    activity();
    const { bargeInEnabled, silenceTimeoutMs } = deps.island().voiceAssistant;
    bridge.start({
      bargeIn: bargeInEnabled,
      endpointPreset:
        silenceTimeoutMs === 1200 ? "fast" : silenceTimeoutMs >= 2500 ? "patient" : "balanced",
      global: info,
      mode: ptt ? "ptt" : "handsfree",
      activeThreadId: null,
      held,
    });
  };
  const gesture = (kind: "toggle" | "ptt-down" | "ptt-up" | "ptt-cancel") => {
    if (!registered || suspended) return;
    if (kind === "toggle") {
      if (view) end();
      else start(false);
    } else if (!view && kind === "ptt-down") start(true);
    else if (view?.inputMode === "ptt" && view.state !== "error") bridge.hold(kind);
  };
  const bind = createVoiceRegistration(
    deps.registry,
    (on) => bridge.setHotkey(on ? "right-option" : "off"),
    () => gesture("toggle"),
  );
  const disable = () => {
    end();
    registered = false;
    bind("off", deps.island());
  };
  const configure = (next: NonNullable<typeof config>) => {
    const result = bind(suspended ? "off" : next.settings.shortcut, deps.island(), next.reserved);
    if (result.ok) {
      if (next !== config) busy = next.microphoneBusy ?? busy;
      config = next;
      registered = !suspended && next.settings.shortcut !== "off";
      if (
        !registered ||
        (view?.inputMode === "ptt" && next.settings.shortcut !== "right-option") ||
        (!next.settings.allowIslandOverride && !deps.island().enabled)
      )
        end();
    }
    return result;
  };
  const refresh = () => {
    if (!config || suspended) return;
    const result = configure(config);
    if (!result.ok) {
      disable();
      host({
        type: "global-configuration-error",
        message: result.error ?? "Shortcut unavailable.",
      });
    } else if (!deps.island().enabled && !config.settings.allowIslandOverride) end();
  };
  const onEvent = (sessionId: string, event: GlobalBridgeEvent) => {
    if (!view || view.sessionId !== sessionId) return;
    switch (event.type) {
      case "work":
        patch({ work: updateVoiceWork(view.work ?? [], event) });
        break;
      case "idle-warning":
      case "reconnecting":
        patch({ notice: event.type });
        break;
      case "global-action":
      case "global-action-cancel":
        host(event);
        break;
      case "global-progress":
        cancelReceipt();
        patch({ state: event.state, actionPill: event.actionPill });
        break;
      case "escape-support":
        patch({ escapeSupported: event.supported });
        break;
      case "held":
        patch({ held: event.held, level: 0 });
        break;
      case "status":
        if (event.status === "idle") {
          host({ type: "global-ended", sessionId });
          if (view.state !== "error") clear();
        } else if (!view.muted) {
          patch({
            state: event.status,
            level: 0,
            ...(event.status === "listening" && view.state === "speaking" && reply
              ? { caption: reply, tentative: false }
              : {}),
            ...(event.status === "listening" && !receiptTimer ? { actionPill: null } : {}),
          });
        }
        break;
      case "session":
        if (view.notice === "reconnecting" && event.connectMs !== null) patch({ notice: null });
        if (
          "voiceMode" in event &&
          (event.voiceMode === "live" || event.voiceMode === "takeTurns")
        ) {
          const route = event.voiceMode === "live" ? "Live" : "Take turns";
          patch({
            targetLabel: view.targetLabel.replace(/ · (Live|Take turns)$/, "") + " · " + route,
          });
        }
        break;
      case "transcript":
        reply = "";
        if (event.text.trim()) {
          activity();
          if (view.notice === "idle-warning") patch({ notice: null });
        }
        patch({ caption: event.text, tentative: !event.final });
        break;
      case "reply":
        reply = event.text;

        break;
      case "level": {
        const level = view.muted
          ? 0
          : view.state === "speaking"
            ? event.output
            : view.state === "listening" && (view.held || view.inputMode === "hands_free")
              ? event.input
              : 0;
        const now = performance.now();
        // Audio can trail streamed text by several phrases. Reveal words at speech pace and
        // finish the caption on drain, including when the helper drops a level sample.
        const caption =
          view.state === "speaking" && reply
            ? reply
                .split(/\s+/u)
                .slice(0, 1 + Math.floor((event.playedMs ?? 0) / 330))
                .join(" ")
            : view.caption;
        if (
          (caption !== view.caption || level !== view.level) &&
          (!level || now - lastLevelAt >= 1000 / 30)
        ) {
          lastLevelAt = now;
          patch({ level, caption });
        }
        break;
      }
      case "mic-permission":
      case "error":
        clearTimeout(idleTimer);
        cancelReceipt();
        patch({
          state: "error",
          notice: null,
          actionPill: null,
          escapeSupported: false,
          level: 0,
          tentative: false,
          caption:
            event.type === "error" ? event.message : "Allow microphone access in System Settings.",
        });
        break;
    }
  };
  return {
    gesture,
    onEvent,
    configure,
    get active() {
      return view !== null && view.state !== "error";
    },
    microphone(b: boolean) {
      busy = b;
    },
    result(result: Extract<MatterGlobalVoiceCommand, { type: "global-action-result" }>) {
      if (!view || view.sessionId !== result.sessionId || !bridge.result(result)) return false;
      const r = result.receipt;
      if (result.outcome === "ok" && r && r.delivery !== "failed" && r.delivery !== "unknown") {
        const label =
          r.delivery === "queued"
            ? "Queued"
            : r.delivery === "waiting"
              ? "Waiting"
              : result.operation === "launch_thread"
                ? "Started"
                : "Sent";
        patch({
          state: "receipt",
          actionPill: label + " · " + r.displayName + (r.hostLabel ? " · " + r.hostLabel : ""),
          receiptTarget: {
            environmentId: r.environmentId,
            threadId: r.threadId,
            displayName: r.displayName,
          },
        });
        cancelReceipt();
        receiptTimer = setTimeout(() => {
          receiptTimer = undefined;
          if (view?.sessionId === result.sessionId)
            patch({
              actionPill: null,
              ...(view.state === "receipt" ? { state: "listening" } : {}),
            });
        }, 3000);
      }
      return true;
    },
    control(action: GlobalVoiceControl, sessionId: string, taskId?: string) {
      if (!view || view.sessionId !== sessionId) return;
      switch (action) {
        case "stop-speech":
          bridge.cancel();
          break;
        case "open-work":
        case "cancel-work": {
          const job = view.work?.find((item) => item.taskId === taskId);
          if (!job) break;
          if (action === "open-work") deps.open(job.environmentId, job.threadId, job.requestId);
          else if (canCancelVoiceWork(job) && view.notice !== "reconnecting")
            bridge.cancelWork(job.taskId);
          break;
        }
        case "end":
          end();
          break;
        case "mute": {
          if (view.state === "error") return;
          const muted = !view.muted;
          cancelReceipt();
          bridge.setMuted(muted);
          reply = "";
          patch({
            muted,
            held: false,
            level: 0,
            caption: "",
            actionPill: null,
            state: "listening",
          });
          break;
        }
        case "retry":
          if (view.state === "error") {
            const ptt = view.inputMode === "ptt";
            clear();
            start(ptt, false);
          }
          break;
        case "settings":
          deps.settings();
          break;
        case "open":
          if (view.receiptTarget)
            deps.open(view.receiptTarget.environmentId, view.receiptTarget.threadId);
          break;
      }
    },
    refresh,
    suspend() {
      suspended = true;
      disable();
    },
    resume() {
      suspended = false;
      refresh();
    },
    dispose() {
      disable();
      config = undefined;
      busy = false;
    },
  };
}
