import type { MatterGlobalVoicePresentation } from "../../packages/contracts/src/matterGlobalVoice.ts";
import {
  DEFAULT_VOICE_ASSISTANT_SETTINGS,
  type VoiceAssistantSettings,
  type VoiceAssistantToolResult,
} from "../voice-assistant/types.ts";
import type { VoiceOverlayMode } from "../voice-assistant/voiceOrbPanel.ts";
import type { VoiceOrbStyle } from "../voice-assistant/voiceOrbState.ts";
import type { VoiceSessionView } from "../voice-assistant/voiceSessionView.ts";

export const ISLAND_SNAPSHOT_CHANNEL = "desktop:island-snapshot";
export const ISLAND_ACTION_CHANNEL = "desktop:island-action";
export const ISLAND_SET_MOUSE_PASSTHROUGH_CHANNEL = "desktop:island-set-mouse-passthrough";
export const ISLAND_FOCUS_WINDOW_CHANNEL = "desktop:island-focus-window";
export const ISLAND_RELEASE_FOCUS_CHANNEL = "desktop:island-release-focus";
export const ISLAND_EXPAND_REQUEST_CHANNEL = "desktop:island-expand-request";
export const ISLAND_CONTEXT_MENU_CHANNEL = "desktop:island-context-menu";
export const ISLAND_DISPLAY_METRICS_CHANNEL = "desktop:island-display-metrics";
export const ISLAND_ANIMATION_IDLE_CHANNEL = "desktop:island-animation-idle";

export interface IslandDisplayMetrics {
  readonly hasNotch: boolean;
  readonly notchWidth: number;
  readonly notchHeight: number;
  readonly windowWidth: number;
}

/** Main process → island renderer. */
export type IslandWindowCommand =
  | { readonly type: "open"; readonly reason: "click" | "shortcut" | "settings" }
  | { readonly type: "close-panel" }
  | { readonly type: "dictation-hold"; readonly phase: ComposerDictationHoldPhase }
  /** A drag from any app is near (or left) the notch; the window accepts drops meanwhile. */
  | { readonly type: "drag"; readonly phase: "near" | "away" | "end" };

export type IslandShortcutMode = "control" | "option" | "command-shift-space" | "off";

export type IslandVoicePanelMode = "smart" | "assistant" | "dictation" | "voice-mode";

export interface IslandSettings {
  readonly enabled: boolean;
  readonly shortcut: IslandShortcutMode;
  /** Status wings and the needs-you auto-peek; off leaves only the shortcut and click. */
  readonly showNotifications: boolean;
  /** Voice Mode over other apps: the floating orb panel, or the Island's own voice panel. */
  readonly voiceOverlay: VoiceOverlayMode;
  /** The visual Voice Mode draws in the chat, on the floating card and on the desktop panel. */
  readonly voiceOrbStyle: VoiceOrbStyle;
  readonly voiceAssistant: VoiceAssistantSettings;
}

export const DEFAULT_ISLAND_SETTINGS: IslandSettings = {
  enabled: false,
  shortcut: "control",
  showNotifications: true,
  voiceOverlay: "orb",
  voiceOrbStyle: "cloud",
  voiceAssistant: DEFAULT_VOICE_ASSISTANT_SETTINGS,
};

export interface IslandApprovalOption {
  readonly decision: IslandApprovalDecision;
  readonly label: string;
  readonly warning?: string | undefined;
}

/** `environmentId` / `threadId` name the thread that asked, which may be a subagent of the row. */
export interface IslandPendingApproval {
  readonly environmentId: string;
  readonly threadId: string;
  readonly threadTitle: string;
  readonly requestId: string;
  readonly requestKind: string;
  readonly title: string;
  readonly detail: string | null;
  readonly reason: string | null;
  readonly canRespond: boolean;
  readonly options: ReadonlyArray<IslandApprovalOption>;
}

export interface IslandUserInputOption {
  readonly label: string;
  readonly value: string;
  readonly description?: string | undefined;
}

export interface IslandUserInputQuestion {
  readonly id: string;
  readonly header: string;
  readonly question: string;
  readonly multiSelect: boolean;
  /** The most options a multi-select takes. */
  readonly maxSelections?: number | undefined;
  readonly allowCustomAnswer: boolean;
  readonly options: ReadonlyArray<IslandUserInputOption>;
}

export interface IslandPendingUserInput {
  readonly environmentId: string;
  readonly threadId: string;
  readonly threadTitle: string;
  readonly requestId: string;
  readonly dismissible: boolean;
  readonly canRespond: boolean;
  readonly questions: ReadonlyArray<IslandUserInputQuestion>;
}

/** `MatterAiStatusPhase` from `@t3tools/client-runtime/matter/ai-status`, copied so the notch needs no imports. */
export type IslandPhase =
  | "thinking"
  | "searching"
  | "reading"
  | "browsing"
  | "editing"
  | "running"
  | "delegating"
  | "working"
  | "writing"
  | "input"
  | "compacting"
  | "setup";

export interface IslandPlanProgress {
  readonly completed: number;
  readonly total: number;
  readonly currentStep: string | null;
}

/** A project's icon as the notch can draw it without the web app's components. */
export type IslandProjectIcon =
  | { readonly kind: "image"; readonly src: string }
  | { readonly kind: "emoji"; readonly emoji: string }
  /** `color` is a CSS colour for the notch's black ground. */
  | { readonly kind: "monogram"; readonly text: string; readonly color: string }
  /** Sanitized SVG markup drawn in `currentColor`. */
  | { readonly kind: "svg"; readonly markup: string; readonly color: string };

/** Something a main thread (or a subagent under it) waits on the user for. */
export type IslandRequest =
  | ({ readonly kind: "approval" } & IslandPendingApproval)
  | ({ readonly kind: "question" } & IslandPendingUserInput)
  | ({ readonly kind: "plan" } & IslandPendingPlan);

/**
 * One top-level thread the island shows. Subagents, delegated children, side chats and workflow
 * steps never appear; what they ask for rolls up into their main thread's `requests`.
 */
export interface IslandThread {
  readonly key: string;
  readonly environmentId: string;
  readonly threadId: string;
  readonly title: string;
  readonly projectTitle: string | null;
  readonly projectIcon: IslandProjectIcon | null;
  /** Driver kind (`claudeAgent`, `codex`, …); null when unknown. */
  readonly providerKind: string | null;
  readonly providerName: string | null;
  readonly status: "running" | "needs-you" | "done" | "failed" | "limited" | "blocked";
  /** The live phase while running; `input` while it needs the user. */
  readonly phase: IslandPhase | null;
  /** The phase in the user's language ("Editing", "Needs your input"). */
  readonly phaseLabel: string | null;
  /** What the phase is about: the running tool's file, command or search, or the plan step. */
  readonly detail: string | null;
  /** Epoch ms the current (or last) run started; null when unknown. */
  readonly startedAt: number | null;
  /** Epoch ms the run ended; null while it runs. */
  readonly finishedAt: number | null;
  readonly plan: IslandPlanProgress | null;
  /** Approvals, then questions, then a ready plan: the thread's own or its subagents'. */
  readonly requests: ReadonlyArray<IslandRequest>;
}

export interface IslandVoiceState {
  readonly phase: "idle" | "preparing" | "recording" | "transcribing" | "post-processing" | "error";
  readonly level: number;
  readonly previewCommitted: string;
  readonly previewTentative: string;
  readonly draftText: string;
  /** Bumps when dictation (not typing) rewrites `draftText`. */
  readonly draftRevision: number;
  readonly error: string | null;
  /** Set while macOS keeps the microphone from dictation: what to do, and its button. */
  readonly micBlocked?: { readonly help: string; readonly openSettings: string } | null;
  readonly available: boolean;
  /** Voice Mode would work now; without it the island doesn't offer it. */
  readonly modeReady?: boolean;
}

export interface IslandVoiceAssistantTurn {
  readonly id: string;
  readonly role: "user" | "assistant" | "briefing";
  readonly text: string;
  readonly toolResults?: ReadonlyArray<VoiceAssistantToolResult> | undefined;
  readonly timestamp: number;
  /** Said to the chat's own agent (a bot's Talk): it is a real message there, so no copy is kept. */
  readonly relayed?: true | undefined;
  /** Words a bot's Talk kept from the bot while a request waited: shown as Not sent, never saved. */
  readonly unsent?: true | undefined;
  /** Unsent words that broke off as listening stopped, mid-sentence. */
  readonly cut?: true | undefined;
  /** The native runtime's own number for this turn. */
  readonly nativeTurn?: number | undefined;
}

export interface IslandVoiceAssistantState {
  readonly mode: IslandVoicePanelMode;
  readonly phase:
    | "idle"
    | "listening"
    | "transcribing"
    | "thinking"
    | "acting"
    | "speaking"
    | "error";
  readonly handsFreeActive: boolean;
  readonly muted: boolean;
  readonly speaking: boolean;
  readonly outputLevel: number;
  readonly liveTranscript: string;
  readonly statusLabel: string | null;
  readonly lastReply: string | null;
  readonly lastToolResults: ReadonlyArray<VoiceAssistantToolResult>;
  readonly recentTurns: ReadonlyArray<IslandVoiceAssistantTurn>;
  readonly activeBriefingLabel: string | null;
  readonly pendingBriefingCount: number;
  readonly error: string | null;
}

export interface IslandPendingPlan {
  readonly environmentId: string;
  readonly threadId: string;
  readonly threadTitle: string;
  readonly planId: string;
  readonly title: string | null;
  /** First to-dos, already stripped of markdown. */
  readonly steps: ReadonlyArray<string>;
  readonly stepCount: number;
  readonly canApprove: boolean;
}

/** Button words for the Voice Mode layout, translated by the web app (the notch has no i18n). */
interface VoiceWorkLabels {
  readonly review: string;
  readonly cancelTask: string;
  readonly interrupt: string;
  readonly idleWarning: string;
  readonly reconnecting: string;
  readonly openChat: string;
}
export interface IslandVoiceSessionLabels {
  readonly work?: VoiceWorkLabels;
  readonly mute: string;
  readonly unmute: string;
  readonly openChat: string;
  readonly end: string;
  readonly allow: string;
  readonly deny: string;
  readonly cancel: string;
  readonly retry: string;
  /** Leads a reply the user cut off, as the chat marks it. */
  readonly interrupted: string;
  readonly openSettings: string;
  /** What to do about a blocked microphone. */
  readonly micBlockedHelp: string;
  /** Beside a pending launch's Cancel: the other way to stop it. */
  readonly launchHint: string;
  /** Spoken names of the key hints, for each button's accessible name. */
  readonly keyReturn: string;
  readonly keyEscape: string;
  /** The global Right Option gesture that ends the session. */
  readonly keyEndGesture: string;
}

/** An open Voice Mode session: what the notch shows instead of agents while it runs. */
export interface IslandVoiceSession {
  readonly global?: MatterGlobalVoicePresentation;
  readonly view: VoiceSessionView;
  /** The state's one-line label (`useVoiceSessionLabel`). */
  readonly label: string;
  readonly labels: IslandVoiceSessionLabels;
}

export interface IslandBot {
  readonly key: string;
  readonly name: string;
  readonly host: string;
  readonly face: { readonly shape: number; readonly color: string } | null;
  readonly state: "needs-you" | "working" | "waiting" | "offline" | "error" | "idle";
  readonly label: string;
  readonly canReply: boolean;
  readonly runId: string | null;
}

export interface IslandBotPanel {
  readonly sendShortcut: "enter" | "mod-enter" | "mod-enter-multiline";
  readonly rows: readonly IslandBot[];
  readonly labels: {
    readonly bots: string;
    readonly threads: string;
    readonly empty: string;
    readonly reply: string;
    readonly stop: string;
    readonly send: string;
    readonly cancel: string;
    readonly unavailable: string;
    readonly sent: string;
    readonly stopped: string;
    readonly failed: string;
  };
}

export interface IslandBotResult {
  readonly requestId: string;
  readonly ok: boolean;
}

export interface IslandSnapshot {
  readonly botPanel?: IslandBotPanel | null;
  readonly botResult?: IslandBotResult | null;
  readonly theme: "dark" | "light";
  readonly mainWindowFocused: boolean;
  readonly settings: IslandSettings;
  /** Main threads that need the user, run, or finished unseen; needs-you first, then newest. */
  readonly threads: ReadonlyArray<IslandThread>;
  /** The thread the composer sends to by default (the routed thread, else the newest). */
  readonly selectedThread: {
    readonly environmentId: string;
    readonly threadId: string;
    readonly title: string;
  } | null;
  /** Whether "New thread" has a project to start in. */
  readonly canStartThread: boolean;
  readonly canCreateTask: boolean;
  /** This Mac's environment; dropped local paths only go to threads there. */
  readonly localEnvironmentId: string | null;
  readonly voice: IslandVoiceState;
  readonly assistant: IslandVoiceAssistantState;
  /** Set while a Voice Mode session is open; the island then never hides. */
  readonly voiceWorkLabels?: VoiceWorkLabels;
  readonly voiceSession: IslandVoiceSession | null;
}

export type IslandCaptureTarget =
  | { readonly kind: "thread"; readonly environmentId: string; readonly threadId: string }
  | { readonly kind: "new-thread" }
  | { readonly kind: "task" };

export interface IslandDroppedFile {
  readonly name: string;
  /** Absolute path on this Mac, from the preload's `webUtils.getPathForFile`. */
  readonly path: string;
}

export type IslandApprovalDecision =
  | "accept"
  | "acceptAlways"
  | "acceptForSession"
  | "decline"
  | "cancel";

export type IslandBotCommand =
  | {
      readonly type: "stop-bot";
      readonly key: string;
      readonly runId: string;
      readonly requestId: string;
    }
  | {
      readonly type: "reply-bot";
      readonly key: string;
      readonly text: string;
      readonly requestId: string;
    };

export type GlobalVoiceControl =
  | "open-work"
  | "cancel-work"
  | "stop-speech"
  | "mute"
  | "end"
  | "retry"
  | "settings"
  | "open";
export type IslandAction =
  | {
      readonly type: "global-voice-control";
      readonly action: GlobalVoiceControl;
      readonly taskId?: string;
      readonly sessionId: string;
    }
  | { readonly type: "panel-focus"; readonly focused: boolean }
  | { readonly type: "open-bot"; readonly key: string }
  | IslandBotCommand
  | {
      readonly type: "open-thread";
      readonly requestId?: string;
      readonly environmentId: string;
      readonly threadId: string;
    }
  | {
      readonly type: "submit-capture";
      readonly target: IslandCaptureTarget;
      readonly text: string;
      readonly interactionMode: "default" | "plan" | "goal";
      readonly files: ReadonlyArray<IslandDroppedFile>;
      readonly urls: ReadonlyArray<string>;
    }
  | {
      readonly type: "respond-approval";
      readonly environmentId: string;
      readonly threadId: string;
      readonly requestId: string;
      readonly decision: IslandApprovalDecision;
    }
  | {
      readonly type: "respond-user-input";
      readonly environmentId: string;
      readonly threadId: string;
      readonly requestId: string;
      readonly answers: Record<string, string | ReadonlyArray<string>>;
    }
  | {
      readonly type: "dismiss-user-input";
      readonly environmentId: string;
      readonly threadId: string;
      readonly requestId: string;
    }
  | {
      readonly type: "approve-plan";
      readonly environmentId: string;
      readonly threadId: string;
      readonly planId: string;
    }
  /** Clears a finished thread's row (by thread key) without opening it. */
  | { readonly type: "dismiss-done"; readonly key: string }
  | { readonly type: "voice-start" }
  | { readonly type: "voice-stop" }
  | { readonly type: "voice-cancel" }
  | { readonly type: "update-draft"; readonly text: string }
  | { readonly type: "assistant-open-voice-mode-modal" }
  | { readonly type: "open-voice-settings" }
  | { readonly type: "open-island-settings" }
  | { readonly type: "close-panel" }
  | { readonly type: "voice-session-mute" }
  | { readonly type: "voice-session-end" }
  | { readonly type: "voice-session-open-chat" }
  | {
      readonly type: "voice-session-approve" | "voice-session-deny";
      readonly environmentId: string;
      readonly threadId: string;
      readonly requestId: string;
    }
  | { readonly type: "voice-session-cancel-launch" }
  | { readonly type: "voice-session-retry" }
  /** Handled in main: opens System Settings › Privacy › Microphone. */
  | { readonly type: "voice-session-open-mic-settings" }
  | {
      readonly type: "composer-dictation-hold";
      readonly phase: ComposerDictationHoldPhase;
    };

export type ComposerDictationHoldPhase = "start" | "end" | "cancel";

export interface DesktopIslandBridge {
  readonly syncSnapshot: (snapshot: IslandSnapshot) => Promise<void>;
  readonly updateSettings: (settings: IslandSettings) => Promise<void>;
  readonly openPanel: (options?: { readonly startVoice?: boolean }) => Promise<void>;
  readonly closePanel: () => Promise<void>;
  readonly onAction: (listener: (action: IslandAction) => void) => () => void;
}
