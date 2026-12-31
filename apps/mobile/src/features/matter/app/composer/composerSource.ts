import type { MenuAction } from "@react-native-menu/menu";
import type { ActiveTurnComposerAction } from "@t3tools/client-runtime/state/composer-dispatch";
import type { EnvironmentId, ProjectId, ThreadId } from "@t3tools/contracts/baseSchemas";
import type { ProviderOptionSelection } from "@t3tools/contracts/model";
import type { ModelSelection } from "@t3tools/contracts/modelSelection";
import type { ProviderInteractionMode, RuntimeMode } from "@t3tools/contracts/providerPolicy";
import type { ServerConfig, ServerProvider } from "@t3tools/contracts/server";

import type { ComposerTextPaste } from "../../../../native/T3ComposerEditor.types";
import type { ComposerMediaSource } from "../../../../lib/composerImages";
import type { RemoteClientConnectionState } from "../../../../lib/connection";
import type { ModelOption } from "../../../../lib/modelOptions";
import type { MatterMobileInteractionModeState } from "../../composer/matterComposerLogic";
import type { ComposerOrchestrate } from "../orchestrate/useComposerOrchestrate";

/** A thread the composer's send created or wrote to. */
export interface ComposerThreadRef {
  readonly environmentId: EnvironmentId;
  readonly threadId: ThreadId;
}

/** The outcome of a send: nothing went out, or a message is on its way to this thread. */
export type ComposerSendResult =
  | { readonly sent: false }
  | { readonly sent: true; readonly thread: ComposerThreadRef };

/**
 * Where a composer's state lives and where its sends go. The card and its controls are the same
 * for an existing thread and a new-thread draft; only this differs. Every field is read during
 * render; every function is safe to call from a handler.
 */
export interface ComposerSource {
  readonly kind: "thread" | "draft";
  /** The draft's key in the composer draft store; null until a draft has a project. */
  readonly draftKey: string | null;
  readonly environmentId: EnvironmentId | null;
  /** The thread being written to; null for a new-thread draft. */
  readonly threadId: ThreadId | null;
  /** Names the draft for dictation and the agent awareness activity. */
  readonly title: string;
  readonly projectId: ProjectId | null;
  /** Where the agent will run: mentions and skills resolve against it. */
  readonly projectCwd: string | null;
  readonly serverConfig: ServerConfig | null;
  readonly connectionState: RemoteClientConnectionState;
  /** The reader may send here (operate scope), or is offline and may still queue. */
  readonly canOperate: boolean;
  readonly provider: ServerProvider | null;

  readonly model: {
    readonly selection: ModelSelection | null;
    readonly reported?: ModelSelection | null;
    readonly setOptions: (options: ReadonlyArray<ProviderOptionSelection>) => void;
    /** The models the menu offers, current one included. */
    readonly options: ReadonlyArray<ModelOption>;
    readonly canChange: boolean;
    /** The current model can't run (removed, signed out); sending is blocked. */
    readonly unavailable: boolean;
    readonly select: (option: ModelOption) => void;
    /** Opens the full model settings (effort, options), from the menu's More Options; null where there are none. */
    readonly openOptions: (() => void) | null;
  };
  readonly mode: {
    readonly state: MatterMobileInteractionModeState;
    readonly canChange: boolean;
    readonly set: (mode: ProviderInteractionMode) => void;
  };
  readonly permissions: {
    readonly current: RuntimeMode;
    readonly canChange: boolean;
    readonly set: (mode: RuntimeMode) => void;
  };
  /**
   * The draft's project and workspace, as + menu rows (new-thread drafts only). `pick` handles an
   * action id from those rows and returns whether it was one of them.
   */
  readonly project: {
    readonly label: string;
    readonly actions: MenuAction[];
    readonly pick: (actionId: string) => boolean;
  } | null;
  readonly attachments: {
    readonly pickMedia: (source: ComposerMediaSource) => Promise<void>;
    readonly pickFiles: () => Promise<void>;
    /** Attaches images by file URI (paste); false when none were added. */
    readonly addImages: (uris: ReadonlyArray<string>) => Promise<boolean>;
    readonly pasteText: (paste: ComposerTextPaste) => Promise<boolean>;
    readonly remove: (attachmentId: string) => void;
  };
  /**
   * Orchestrate mode: on an existing chat it is saved on the machine at once; a draft holds it until
   * its send creates the thread. Null where it can't change (offline, read-only).
   */
  readonly orchestrate: ComposerOrchestrate | null;
  /** Why sending can't happen right now (setup still running, no project), or null. */
  readonly sendBlockedReason: string | null;
  /**
   * Sends the draft. `stillSendable` reports whether the draft is unchanged after any wait before
   * dispatch.
   */
  readonly send: (input: {
    readonly followUp?: ActiveTurnComposerAction;
    readonly stillSendable: () => boolean;
  }) => Promise<ComposerSendResult>;
}
