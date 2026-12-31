import {
  isGoalClearCommand,
  nativeGoalCommand,
  providerHasNativeGoals,
  providerSupportsPlanMode,
  resolveComposerInteractionMode,
  resolveMatterModeSend,
  shouldClearNativeGoalOnExit,
  threadHasNativeGoal,
  type MatterPlanImplementation,
} from "@t3tools/client-runtime/matter/interaction-mode";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/shell";
import type { ProviderDriverKind } from "@t3tools/contracts/providerInstance";
import type { ProviderInteractionMode } from "@t3tools/contracts/providerPolicy";
import type { ServerProvider } from "@t3tools/contracts/server";
import { msg } from "gt-react-native";

import { mSource as m } from "gt-react-native";
import { type MessageResolver } from "../../../i18n/messages";
import type { ComposerCommandItem } from "../../threads/ComposerCommandPopover";

const MODE_SLASH_COPY = {
  plan: msg("Plan first: research and propose a plan before editing"),
  goal: msg("Work autonomously until the task is verified complete"),
  nativeGoal: msg("Set a goal and work autonomously until it is verified complete"),
  default: msg("Back to normal interactive coding"),
} as const;

export const MATTER_INTERACTION_MODE_COPY = {
  default: {
    label: msg({ context: "composer interaction mode" })`Default`,
    description: msg("Normal interactive coding"),
  },
  plan: {
    label: msg({ context: "composer interaction mode" })`Plan`,
    description: msg("Research, ask questions, and propose a step-by-step plan before editing"),
  },
  goal: {
    label: msg({ context: "composer interaction mode" })`Goal`,
    description: msg("Autonomous end-to-end execution until verified complete"),
  },
} as const;

/**
 * Shows the Matter Shelf under-tray for real projects on both new-chat drafts and active threads,
 * collapsing the outer cradle cleanly when a thread has no project (or in scratch threads).
 */
export function shouldShowMatterMobileUnderTray(input: {
  readonly hasProject: boolean;
  readonly isScratchProject: boolean;
  readonly isQueuedEdit: boolean;
}): boolean {
  return input.hasProject && !input.isScratchProject && !input.isQueuedEdit;
}

/** Concise `Local` / `Worktree` label matching the desktop Shelf under-tray. */
export function formatMatterUnderTrayWorkspaceLabel(
  input: {
    readonly workspaceMode: "local" | "worktree";
    readonly worktreePath: string | null;
  },
  resolve: MessageResolver = m,
): string {
  return input.workspaceMode === "worktree" || input.worktreePath !== null
    ? resolve(msg("Worktree"))
    : resolve(msg("Local"));
}

/** `/plan`, `/goal` and `/default` slash menu items for mobile's command popover. */
export function matterMobileInteractionModeSlashItems(
  query: string,
  nativeGoals: boolean,
  resolve: MessageResolver = m,
  planSupported = true,
): ReadonlyArray<Extract<ComposerCommandItem, { readonly type: "slash-command" }>> {
  const normalized = query.toLowerCase();
  const items: Array<Extract<ComposerCommandItem, { readonly type: "slash-command" }>> = [
    ...(planSupported
      ? [
          {
            id: "cmd:plan",
            type: "slash-command" as const,
            command: "plan",
            label: "/plan",
            description: resolve(MODE_SLASH_COPY.plan),
          },
        ]
      : []),
    {
      id: "cmd:goal",
      type: "slash-command",
      command: "goal",
      label: "/goal",
      description: resolve(nativeGoals ? MODE_SLASH_COPY.nativeGoal : MODE_SLASH_COPY.goal),
    },
    {
      id: "cmd:default",
      type: "slash-command",
      command: "default",
      label: "/default",
      description: resolve(MODE_SLASH_COPY.default),
    },
  ];
  return items.filter((item) => item.command.includes(normalized));
}

export interface MatterMobileInteractionModeState {
  readonly mode: ProviderInteractionMode;
  readonly planSupported: boolean;
  readonly nativeGoals: boolean;
  readonly nativeGoalStarted: boolean;
  readonly clearsNativeGoalOnExit: boolean;
}

export function deriveMatterMobileInteractionMode(input: {
  readonly draftInteractionMode: ProviderInteractionMode | null | undefined;
  readonly thread: Pick<EnvironmentThreadShell, "interactionMode" | "goal"> | undefined;
  /** An unsent draft has no provider goal yet, whatever mode its draft carries. */
  readonly isServerThread: boolean;
  readonly provider: Pick<
    ServerProvider,
    "driver" | "slashCommands" | "version" | "showInteractionModeToggle"
  > | null;
}): MatterMobileInteractionModeState {
  const planSupported = providerSupportsPlanMode(input.provider);
  const mode = resolveComposerInteractionMode(
    input.draftInteractionMode,
    input.thread?.interactionMode,
    { planSupported },
  );
  const driver: ProviderDriverKind | null = input.provider?.driver ?? null;
  const nativeGoals = providerHasNativeGoals(
    driver,
    input.provider?.slashCommands,
    input.provider?.version,
  );
  const nativeGoalStarted =
    nativeGoals && input.isServerThread && threadHasNativeGoal(input.thread);
  const clearsNativeGoalOnExit = shouldClearNativeGoalOnExit({
    mode,
    nativeGoalStarted,
    selectedProvider: driver,
  });
  return {
    mode,
    planSupported,
    nativeGoals,
    nativeGoalStarted,
    clearsNativeGoalOnExit,
  };
}

export type MatterMobileModeSendPlan =
  | {
      readonly kind: "switch";
      readonly nextMode: ProviderInteractionMode;
      readonly clearNativeGoal: boolean;
    }
  | {
      readonly kind: "send";
      readonly text: string;
      readonly interactionMode: ProviderInteractionMode;
      readonly switchTo: ProviderInteractionMode | null;
      readonly clearNativeGoalBeforeSend: boolean;
    };

/**
 * Resolves `/plan`, `/goal`, `/default` prefixes and native-first `/goal <prompt>` shaping for
 * mobile sends (both active threads and new-task drafts).
 */
export function resolveMatterMobileModeSend(input: {
  readonly prompt: string;
  readonly bypass: boolean;
  readonly editingQueuedMessage: boolean;
  readonly modeState: MatterMobileInteractionModeState;
  readonly attachmentCount: number;
  readonly contextCount: number;
  readonly planImplementation?: MatterPlanImplementation | null;
}): MatterMobileModeSendPlan {
  const resolution = resolveMatterModeSend({
    prompt: input.prompt,
    bypass: input.bypass,
    editingQueuedMessage: input.editingQueuedMessage,
    interactionMode: input.modeState.mode,
    planSupported: input.modeState.planSupported,
    nativeGoals: input.modeState.nativeGoals,
    nativeGoalStarted: input.modeState.nativeGoalStarted,
    planImplementation: input.planImplementation ?? null,
    attachmentCount: input.attachmentCount,
    contextCount: input.contextCount,
  });

  if (resolution.prompt === null) {
    const nextMode = resolution.switchTo ?? resolution.interactionMode;
    return {
      kind: "switch",
      nextMode,
      clearNativeGoal: input.modeState.clearsNativeGoalOnExit && nextMode !== input.modeState.mode,
    };
  }

  const clearNativeGoalBeforeSend =
    resolution.switchTo !== null &&
    resolution.switchTo !== input.modeState.mode &&
    input.modeState.clearsNativeGoalOnExit &&
    !isGoalClearCommand(resolution.prompt);

  const text =
    resolution.startsNativeGoal && input.modeState.nativeGoals
      ? nativeGoalCommand(resolution.prompt)
      : resolution.prompt;

  return {
    kind: "send",
    text,
    interactionMode: resolution.interactionMode,
    switchTo: resolution.switchTo,
    clearNativeGoalBeforeSend,
  };
}
