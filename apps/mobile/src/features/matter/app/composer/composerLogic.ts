import type { MenuAction } from "@react-native-menu/menu";
import {
  getDescriptorStringValue,
  getPromptControlledTraits,
  isReasoningSelect,
  selectableProviderOptionChoices,
} from "@t3tools/client-runtime/model-traits";
import { resolveModelShortName } from "@t3tools/client-runtime/provider-clients";
import { formatSelectedEffort } from "@t3tools/client-runtime/state/thread-execution";
import type { ThreadPendingUserInput } from "@t3tools/client-runtime/state/thread-requests";
import type { VoiceInputState } from "@t3tools/client-runtime/voice-input";
import type { ModelSelection } from "@t3tools/contracts/modelSelection";
import type { ProviderInteractionMode, RuntimeMode } from "@t3tools/contracts/providerPolicy";
import { formatModelSlugName } from "@t3tools/shared/model";
import { replaceComposerContextReferences } from "@t3tools/shared/composerContextReferences";
import { msg } from "gt-react-native";

import { mSource as m } from "gt-react-native";
import { type MessageResolver } from "../../../../i18n/messages";
import type { ModelOption } from "../../../../lib/modelOptions";
import {
  applyProviderOptionSelection,
  resolveProviderOptionDescriptors,
} from "../../../../lib/providerOptions";
import type { RuntimeModeChoice } from "../../../threads/thread-settings-options";
import type { ComposerSource } from "./composerSource";

export function composerSecretOptions(
  source: Pick<
    ComposerSource,
    "kind" | "environmentId" | "threadId" | "draftKey" | "canOperate" | "serverConfig"
  >,
  mayStore: boolean,
) {
  const { environmentId, threadId, draftKey } = source;
  const canFill =
    source.kind === "thread" &&
    source.canOperate &&
    environmentId !== null &&
    threadId !== null &&
    draftKey !== null;
  return {
    environmentId,
    threadId,
    draftKey,
    canFill,
    canStore: canFill && mayStore && source.serverConfig?.pastedSecretFiles === true,
  };
}

/**
 * A question with fixed choices only is answered on its card. A message sent meanwhile would end the
 * question and drop what was picked, so the field waits, as on the Mac.
 */
export function questionTakesChoicesOnly(question: ThreadPendingUserInput | null): boolean {
  return (
    question !== null &&
    question.responseCapability !== "not_resumable" &&
    question.responseMode !== "message" &&
    question.questions.length > 0 &&
    question.questions.every((entry) => entry.allowCustomAnswer === false)
  );
}

/** The composer's three interaction modes, as the + menu and the mode pill name them. */
export const COMPOSER_MODE_COPY = {
  default: {
    label: msg({ context: "composer interaction mode" })`Default`,
    description: msg("Normal interactive coding"),
    symbol: "bubble.left",
  },
  plan: {
    label: msg({ context: "composer interaction mode" })`Plan`,
    description: msg("Research and propose a plan before editing"),
    symbol: "checklist",
  },
  goal: {
    label: msg({ context: "composer interaction mode" })`Goal`,
    description: msg("Work on its own until the task is verified"),
    symbol: "target",
  },
} as const;

const COMPOSER_MODES = [
  "default",
  "plan",
  "goal",
] as const satisfies ReadonlyArray<ProviderInteractionMode>;

export const PLUS_MENU_COPY = {
  model: msg({ context: "composer model picker menu row" })`Model`,
  moreModelOptions: msg({ context: "opens the full model settings sheet" })`More Options…`,
  photos: msg("Photo Library"),
  camera: msg("Take Photo"),
  files: msg("Choose Files"),
  secret: msg("Add Secret"),
  mode: msg({ context: "composer interaction mode menu" })`Mode`,
  permissions: msg("Permissions"),
  compact: msg({
    context: "composer menu toggle: compact the conversation before the next send",
  })`Compact Before Next Send`,
  orchestrate: msg({
    context: "composer menu toggle: the chat's agent plans and delegates instead of editing",
  })`Orchestrate`,
  orchestrateDescription: msg({
    context: "subtitle of the composer's Orchestrate toggle",
  })`Plans and delegates; doesn’t edit files itself`,
} as const;

export const PLUS_ACTION = {
  photos: "photos",
  camera: "camera",
  files: "files",
  secret: "secret",
  moreModelOptions: "model:more",
  compact: "compact",
  orchestrate: "orchestrate",
} as const;
const MODEL_ACTION_PREFIX = "model:";
const MODE_ACTION_PREFIX = "mode:";
const PERMISSIONS_ACTION_PREFIX = "permissions:";
export const FULL_ACCESS = `${PERMISSIONS_ACTION_PREFIX}full-access`;

export interface PlusMenuModel {
  readonly options: ReadonlyArray<ModelOption>;
  readonly currentKey: string | null;
  readonly currentLabel: string;
  readonly effortMenu?: MenuAction | undefined;
  readonly canChange: boolean;
  /** Ends the list with More Options…, which opens the full model settings. */
  readonly hasMoreOptions: boolean;
}

export interface PlusMenuPermissions {
  readonly choices: ReadonlyArray<RuntimeModeChoice>;
  readonly current: RuntimeMode;
  readonly canChange: boolean;
}

export function composerModelLabel(option: Pick<ModelOption, "label" | "shortName">): string {
  const short = option.shortName?.trim();
  if (short && !/^\d+(?:\.\d+)*$/.test(short)) return short;
  const name = formatModelSlugName(option.label);
  return name === option.label ? name : (resolveModelShortName({ name }, null) ?? name);
}

function effortName(value: string | null, resolve: MessageResolver) {
  if (!value) return null;
  if (value === "xhigh") return resolve(msg("Extra High"));
  return value.charAt(0).toUpperCase() + value.slice(1);
}

export function composerEffort(
  selection: ModelSelection | null,
  model: ModelOption | null,
  reported: ModelSelection | null,
  prompt: string,
  resolve: MessageResolver = m,
) {
  if (!selection) return null;
  const descriptors = resolveProviderOptionDescriptors({
    capabilities: model?.capabilities,
    selections: selection.options,
  });
  const descriptor = descriptors.find(isReasoningSelect);
  if (!descriptor || !model) {
    // An offline host may have a saved level but no option catalog to build a picker from.
    return {
      label: effortName(formatSelectedEffort(selection, descriptors), resolve),
      menu: undefined,
      pick: undefined,
    };
  }
  const traits = getPromptControlledTraits(descriptors, prompt);
  if (traits.ultrathinkPromptControlled && traits.primarySelectDescriptor?.id === descriptor.id) {
    return { label: resolve(msg("Ultrathink")), menu: undefined, pick: undefined };
  }
  const current = getDescriptorStringValue(descriptor, selection, reported);
  const label =
    descriptor.options.find((choice) => choice.id === current)?.label ??
    effortName(current, resolve);
  const choices = selectableProviderOptionChoices(descriptor);
  const actionId = (id: string) => `effort:${JSON.stringify([model.key, descriptor.id, id])}`;
  const menu: MenuAction | undefined =
    choices.length > 1 && !model.isUnavailable
      ? {
          id: "effort",
          title: descriptor.label,
          ...(label ? { subtitle: label } : {}),
          image: "chart.bar.fill",
          subactions: choices.map((choice) => ({
            id: actionId(choice.id),
            title: choice.label,
            state: choice.id === current ? "on" : "off",
          })),
        }
      : undefined;
  return {
    label,
    menu,
    pick(id: string) {
      if (!menu || !id.startsWith("effort:")) return null;
      const choice = choices.find((option) => actionId(option.id) === id);
      return choice && choice.id !== current
        ? applyProviderOptionSelection(descriptors, { id: descriptor.id, value: choice.id })
        : null;
    },
  };
}

/**
 * Models for a native menu. One provider lists its models flat; several get a submenu each,
 * named by the provider, as Mail groups mailboxes by account. Legacy and hidden models stay out
 * unless they are the current one, which always shows with its check.
 */
export function buildModelMenuActions(
  model: PlusMenuModel,
  resolve: MessageResolver = m,
): MenuAction[] {
  const visible = model.options.filter(
    (option) =>
      option.key === model.currentKey ||
      (option.isHidden !== true && option.isLegacy !== true && option.isUnavailable !== true),
  );
  const toAction = (option: ModelOption): MenuAction => ({
    id: `${MODEL_ACTION_PREFIX}${option.key}`,
    title: composerModelLabel(option),
    ...(option.subtitle ? { subtitle: option.subtitle } : {}),
    state: option.key === model.currentKey ? "on" : "off",
    attributes: model.canChange ? undefined : { disabled: true },
  });
  const providers = new Map<string, { label: string; options: ModelOption[] }>();
  for (const option of visible) {
    const group = providers.get(option.providerKey) ?? { label: option.providerLabel, options: [] };
    group.options.push(option);
    providers.set(option.providerKey, group);
  }
  const models: MenuAction[] =
    providers.size <= 1
      ? visible.map(toAction)
      : [...providers.entries()].map(([key, group]) => {
          const current = group.options.find((option) => option.key === model.currentKey);
          return {
            id: `${MODEL_ACTION_PREFIX}provider:${key}`,
            title: group.label,
            ...(current ? { subtitle: composerModelLabel(current) } : {}),
            state: current ? ("on" as const) : ("off" as const),
            subactions: group.options.map(toAction),
          };
        });
  if (model.effortMenu) models.unshift(model.effortMenu);
  if (!model.hasMoreOptions) return models;
  return [
    { id: "model:list", title: "", displayInline: true, subactions: models },
    {
      id: PLUS_ACTION.moreModelOptions,
      title: resolve(PLUS_MENU_COPY.moreModelOptions),
      image: "slider.horizontal.3",
    },
  ];
}

/** The model a model-menu action picks, or null for any other action or the current model. */
export function modelForAction(
  actionId: string,
  model: Pick<PlusMenuModel, "options" | "currentKey">,
): ModelOption | null {
  if (!actionId.startsWith(MODEL_ACTION_PREFIX)) return null;
  const key = actionId.slice(MODEL_ACTION_PREFIX.length);
  if (key === model.currentKey) return null;
  return model.options.find((option) => option.key === key) ?? null;
}

function modeAction(
  mode: ProviderInteractionMode,
  current: ProviderInteractionMode,
  resolve: MessageResolver,
  options?: { readonly planSupported?: boolean; readonly providerName?: string | undefined },
): MenuAction {
  const disabled = mode === "plan" && options?.planSupported === false;
  const subtitle = disabled
    ? options?.providerName
      ? resolve(msg`Not available in ${{ provider: options.providerName }}`)
      : resolve(msg("Not available for this agent"))
    : resolve(COMPOSER_MODE_COPY[mode].description);
  return {
    id: `${MODE_ACTION_PREFIX}${mode}`,
    title: resolve(COMPOSER_MODE_COPY[mode].label),
    subtitle,
    image: COMPOSER_MODE_COPY[mode].symbol,
    state: mode === current ? "on" : "off",
    ...(disabled ? { attributes: { disabled: true } } : {}),
  };
}

/**
 * The three modes, for the mode pill's menu and the + menu's Mode submenu. Both open upward from
 * the card's foot, where UIKit puts the first declared item nearest the control, so they're
 * declared last-first and read Default, Plan, Goal from the top.
 */
export function buildModeMenuActions(
  current: ProviderInteractionMode,
  resolve: MessageResolver = m,
  options?: { readonly planSupported?: boolean; readonly providerName?: string | undefined },
): MenuAction[] {
  return [...COMPOSER_MODES].reverse().map((mode) => modeAction(mode, current, resolve, options));
}

/** The interaction mode a mode action picks, or null for any other action or the current mode. */
export function modeForAction(
  actionId: string,
  current: ProviderInteractionMode,
): ProviderInteractionMode | null {
  if (!actionId.startsWith(MODE_ACTION_PREFIX)) return null;
  const next = actionId.slice(MODE_ACTION_PREFIX.length);
  if (next !== "default" && next !== "plan" && next !== "goal") return null;
  return next === current ? null : next;
}

/** The runtime mode a permissions action picks, or null for any other action or the current one. */
export function permissionsForAction(
  actionId: string,
  permissions: PlusMenuPermissions | null,
): RuntimeMode | null {
  if (permissions === null || !actionId.startsWith(PERMISSIONS_ACTION_PREFIX)) return null;
  const mode = actionId.slice(PERMISSIONS_ACTION_PREFIX.length);
  const choice = permissions.choices.find((entry) => entry.mode === mode);
  if (!choice || choice.disabledReason !== undefined || choice.mode === permissions.current) {
    return null;
  }
  return choice.mode;
}

/**
 * The + menu, in UIKit's inline sections: the model first (the chip above the field shows only
 * while typing), then the ways to attach, then how the agent works. A row that can't change here
 * shows disabled, so the menu still says what applies.
 */
export function buildPlusMenuActions(
  input: {
    readonly model: PlusMenuModel | null;
    readonly attachmentsDisabled: boolean;
    readonly supportsFiles: boolean;
    readonly supportsCamera: boolean;
    readonly supportsSecret?: boolean;
    readonly mode: {
      readonly current: ProviderInteractionMode;
      readonly canChange: boolean;
      readonly planSupported?: boolean;
      readonly providerName?: string | undefined;
    } | null;
    readonly permissions: PlusMenuPermissions | null;
    /** Compacting before the next send, the context chip's toggle, for when the row has no room. */
    readonly compact?: {
      readonly tokens: string;
      readonly compacts: boolean;
      readonly disabled: boolean;
    } | null;
    /** A new-thread draft's project and workspace rows, just past the attachments. */
    readonly project?: ReadonlyArray<MenuAction>;
    /** Orchestrate, a toggle beside the mode; absent where it can't change. */
    readonly orchestrate?: { readonly enabled: boolean } | null;
  },
  resolve: MessageResolver = m,
): MenuAction[] {
  // UIKit lists an upward menu from the button up, so the first section sits nearest the +.
  const sections: MenuAction[] = [];
  const attachmentAttributes = input.attachmentsDisabled ? { disabled: true } : undefined;
  sections.push({
    id: "section:attach",
    title: "",
    displayInline: true,
    subactions: [
      {
        id: PLUS_ACTION.photos,
        title: resolve(PLUS_MENU_COPY.photos),
        image: "photo.on.rectangle",
        attributes: attachmentAttributes,
      },
      ...(input.supportsCamera
        ? [
            {
              id: PLUS_ACTION.camera,
              title: resolve(PLUS_MENU_COPY.camera),
              image: "camera",
              attributes: attachmentAttributes,
            },
          ]
        : []),
      ...(input.supportsFiles
        ? [
            {
              id: PLUS_ACTION.files,
              title: resolve(PLUS_MENU_COPY.files),
              image: "folder",
              attributes: attachmentAttributes,
            },
          ]
        : []),
      ...(input.supportsSecret
        ? [
            {
              id: PLUS_ACTION.secret,
              title: resolve(PLUS_MENU_COPY.secret),
              image: "lock",
              attributes: attachmentAttributes,
            },
          ]
        : []),
    ],
  });
  sections.push(...(input.project ?? []));
  if (input.model) {
    sections.push({
      id: "section:model",
      title: "",
      displayInline: true,
      subactions: [
        {
          id: "model",
          title: resolve(PLUS_MENU_COPY.model),
          subtitle: input.model.currentLabel,
          image: "cpu",
          attributes: input.model.canChange ? undefined : { disabled: true },
          subactions: buildModelMenuActions(input.model, resolve),
        },
      ],
    });
  }
  const work: MenuAction[] = [];
  if (input.mode) {
    const mode = input.mode;
    work.push({
      id: "mode",
      title: resolve(PLUS_MENU_COPY.mode),
      subtitle: resolve(COMPOSER_MODE_COPY[mode.current].label),
      image: COMPOSER_MODE_COPY[mode.current].symbol,
      attributes: mode.canChange ? undefined : { disabled: true },
      subactions: buildModeMenuActions(mode.current, resolve, {
        planSupported: mode.planSupported,
        providerName: mode.providerName,
      }),
    });
  }
  if (input.orchestrate) {
    work.push({
      id: PLUS_ACTION.orchestrate,
      title: resolve(PLUS_MENU_COPY.orchestrate),
      subtitle: resolve(PLUS_MENU_COPY.orchestrateDescription),
      image: "point.3.connected.trianglepath.dotted",
      state: input.orchestrate.enabled ? "on" : "off",
    });
  }
  if (input.permissions) {
    const permissions = input.permissions;
    const current = permissions.choices.find((choice) => choice.mode === permissions.current);
    work.push({
      id: "permissions",
      title: resolve(PLUS_MENU_COPY.permissions),
      subtitle: current ? resolve(current.label) : undefined,
      image: "lock.shield",
      attributes: permissions.canChange ? undefined : { disabled: true },
      subactions: permissions.choices.map((choice) => ({
        id: `${PERMISSIONS_ACTION_PREFIX}${choice.mode}`,
        title: resolve(choice.label),
        subtitle: choice.disabledReason ?? resolve(choice.description),
        attributes: choice.disabledReason ? { disabled: true } : undefined,
        state: choice.mode === permissions.current ? ("on" as const) : ("off" as const),
      })),
    });
  }
  if (input.compact) {
    work.push({
      id: PLUS_ACTION.compact,
      title: resolve(PLUS_MENU_COPY.compact),
      subtitle: resolve(
        msg({ context: "the conversation's context window, e.g. 286K used" })`${{
          tokens: input.compact.tokens,
        }} used`,
      ),
      image: "arrow.down.right.and.arrow.up.left",
      attributes: input.compact.disabled ? { disabled: true } : undefined,
      state: input.compact.compacts ? "on" : "off",
    });
  }
  if (work.length > 0) {
    sections.push({ id: "section:work", title: "", displayInline: true, subactions: work });
  }
  return sections;
}

const DRAFT_CONTEXT_ROWS = new Set(["project", "workspace", "permissions"]);

/**
 * The + menu's rows for where a new chat runs and what it may do, for the line over the card, and
 * the model's while the card has no room to name it.
 */
export function draftContextRows(
  actions: ReadonlyArray<MenuAction>,
  namesModel = false,
): MenuAction[] {
  return actions
    .flatMap((section) => section.subactions ?? [])
    .filter((row) => DRAFT_CONTEXT_ROWS.has(row.id ?? "") || (namesModel && row.id === "model"));
}

export type ComposerCircleKind = "stop" | "resume" | "send" | "voice";

/**
 * What the ink circle at the row's end does: Stop or Resume while the draft is empty and the
 * thread can, Send once there is something to send, else Voice Mode. Without Voice Mode an empty
 * draft shows Send, disabled.
 */
export function resolveCircleKind(input: {
  readonly showStop: boolean;
  readonly showResume: boolean;
  readonly hasContent: boolean;
  readonly voiceModeAvailable: boolean;
}): ComposerCircleKind {
  if (input.showStop) return "stop";
  if (input.showResume) return "resume";
  if (input.hasContent || !input.voiceModeAvailable) return "send";
  return "voice";
}

// Opaque so the fill can cross-fade between states. The ink is the label colour; the idle fill
// is systemGray5, which reads as unavailable rather than as a dimmed version of ready.
const CIRCLE_INK = { light: "#1C1C1E", dark: "#F2F2F7" } as const;
const CIRCLE_ON_INK = { light: "#FFFFFF", dark: "#000000" } as const;
// The bot pill's primary circle is pure white on dark glass and inverted black on light glass.
const PILL_CIRCLE_FILL = { light: "#000000", dark: "#FFFFFF" } as const;
const PILL_CIRCLE_INK = { light: "#FFFFFF", dark: "#000000" } as const;
const CIRCLE_IDLE_FILL = { light: "#E5E5EA", dark: "#2C2C2E" } as const;
const CIRCLE_IDLE_INK = { light: "#AEAEB2", dark: "#636366" } as const;

export type ComposerCircleGlyph = "wave" | "arrow" | "spinner" | "stop" | "play";

/**
 * How the circle looks in each state, so no two read alike: Voice Mode takes the theme's accent
 * at full strength (`voiceFill`, dark enough for its white wave), or in the bot pill the
 * bot accent; a send that can't go yet is a grey disc with a grey
 * arrow; ready, sending, stop and resume are the solid ink disc, told apart by their glyph.
 */
export function composerCircleLook(input: {
  readonly kind: ComposerCircleKind;
  readonly disabled: boolean;
  readonly busy: boolean;
  readonly dark: boolean;
  /** Voice Mode's fill and the ink on it: the accent's pair. */
  readonly voice?: { readonly fill: string; readonly ink: string };
  /** Use the pill's accent for Voice Mode. */
  readonly pill?: boolean;
  /** Per-bot avatar accent for 1:1 bot chat pills (fill + WCAG-safe glyph ink). */
  readonly pillAccent?: { readonly fill: string; readonly ink: string } | null;
}): { readonly fill: string; readonly ink: string; readonly glyph: ComposerCircleGlyph } {
  const scheme = input.dark ? "dark" : "light";
  const pillFill = input.pillAccent?.fill ?? PILL_CIRCLE_FILL[scheme];
  const pillInk = input.pillAccent?.ink ?? PILL_CIRCLE_INK[scheme];
  if (input.kind === "voice") {
    if (input.pill) {
      return input.disabled
        ? { fill: CIRCLE_IDLE_FILL[scheme], ink: CIRCLE_IDLE_INK[scheme], glyph: "wave" }
        : { fill: pillFill, ink: pillInk, glyph: "wave" };
    }
    return {
      fill: input.disabled ? CIRCLE_IDLE_FILL[scheme] : (input.voice?.fill ?? CIRCLE_INK[scheme]),
      ink: input.disabled ? CIRCLE_IDLE_INK[scheme] : (input.voice?.ink ?? CIRCLE_ON_INK[scheme]),
      glyph: "wave",
    };
  }
  const glyph: ComposerCircleGlyph = input.busy
    ? "spinner"
    : input.kind === "stop"
      ? "stop"
      : input.kind === "resume"
        ? "play"
        : "arrow";
  if (input.disabled && !input.busy) {
    return { fill: CIRCLE_IDLE_FILL[scheme], ink: CIRCLE_IDLE_INK[scheme], glyph };
  }
  if (input.pill) {
    return { fill: pillFill, ink: pillInk, glyph };
  }
  return { fill: CIRCLE_INK[scheme], ink: CIRCLE_ON_INK[scheme], glyph };
}

export function botPillGlyphSize(disc: number) {
  return Math.round((disc * 16) / 28);
}

/** The discs sit inside the targets. Adjacent mic and send targets share the 8pt gap. */
export function botPillMetrics(target: number) {
  const pad = 8;
  return {
    pad,
    height: target,
    radius: target / 2,
    disc: target - 2 * pad,
  };
}

/** The row's chips grow with the text to this scale, so at accessibility sizes they still fit. */
export const COMPOSER_CHIP_TEXT_MAX_SCALE = 1.6;

/**
 * Which quiet chips fit in the control row between + and the mic, in rank: the mode pill (the only
 * place that shows the mode), Orchestrate, the model, then the context count. What doesn't fit is
 * still in the + menu.
 */
export function composerRowChips(input: {
  /** The row's free width between the + target and the trailing targets. */
  readonly freeWidth: number;
  readonly textScale: number;
  readonly hasModePill: boolean;
  readonly hasModelChip: boolean;
  readonly hasOrchestrateChip?: boolean;
  /** The context count's width at the default text size, or 0 without one. */
  readonly compactWidth?: number;
}): {
  readonly modePill: boolean;
  readonly orchestrateChip: boolean;
  readonly modelChip: boolean;
  readonly compactChip: boolean;
} {
  const gap = 4;
  const scale = Math.min(input.textScale, COMPOSER_CHIP_TEXT_MAX_SCALE);
  const modeWidth = Math.ceil(96 * scale);
  const modelWidth = Math.ceil(104 * scale);
  const compactWidth = Math.ceil((input.compactWidth ?? 0) * scale);
  const orchestrateWidth = Math.ceil(124 * scale);
  const modePill = input.hasModePill && input.freeWidth >= modeWidth;
  let left = input.freeWidth - (modePill ? modeWidth + gap : 0);
  const orchestrateChip = input.hasOrchestrateChip === true && left >= orchestrateWidth;
  left -= orchestrateChip ? orchestrateWidth + gap : 0;
  const modelChip = input.hasModelChip && left >= modelWidth;
  left -= modelChip ? modelWidth + gap : 0;
  return {
    modePill,
    orchestrateChip,
    modelChip,
    compactChip: compactWidth > 0 && left >= compactWidth,
  };
}

/** UIKit's text sizes for one Dynamic Type style, from xSmall to AX5. */
interface TextRamp {
  readonly sizes: readonly number[];
  readonly leading: readonly number[];
}

// React Native's font scale for each content size category, xSmall to AX5.
const FONT_SCALE_STEPS = [
  0.823, 0.882, 0.941, 1, 1.118, 1.235, 1.353, 1.786, 2.143, 2.643, 3.143, 3.571,
] as const;

/** Apple's Subheadline style, the composer's text (15/20 at the default size, as in Sleeve). */
export const SUBHEADLINE_RAMP: TextRamp = {
  sizes: [12, 13, 14, 15, 17, 19, 21, 25, 30, 36, 42, 49],
  leading: [16, 18, 19, 20, 22, 24, 28, 31, 37, 43, 53, 58],
};

/** Apple's Body style, xSmall to AX5. */
export const BODY_RAMP: TextRamp = {
  sizes: [14, 15, 16, 17, 19, 21, 23, 28, 33, 40, 47, 53],
  leading: [19, 20, 21, 22, 24, 26, 29, 34, 40, 48, 56, 62],
};

/** Apple's Footnote style, xSmall to AX5. */
export const FOOTNOTE_RAMP: TextRamp = {
  sizes: [12, 12, 12, 13, 15, 17, 19, 23, 27, 33, 38, 44],
  leading: [16, 16, 16, 18, 20, 22, 24, 29, 33, 40, 45, 52],
};

/** The content size step nearest React Native's font scale (0 = xSmall, 3 = Large, 11 = AX5). */
export function contentSizeStep(fontScale: number): number {
  let best = 0;
  for (let index = 1; index < FONT_SCALE_STEPS.length; index += 1) {
    if (
      Math.abs(FONT_SCALE_STEPS[index]! - fontScale) < Math.abs(FONT_SCALE_STEPS[best]! - fontScale)
    ) {
      best = index;
    }
  }
  return best;
}

/** The size and leading UIKit gives a text style at the user's text size. */
export function rampMetrics(ramp: TextRamp, fontScale: number) {
  const step = contentSizeStep(fontScale);
  return { fontSize: ramp.sizes[step]!, lineHeight: ramp.leading[step]! };
}

/** The first accessibility size (AX1). */
export const ACCESSIBILITY_STEP = 7;

// The least room kept above and below a line of text inside the field.
const FIELD_MIN_INSET = 8;
/** The smallest tappable size, and the field's height at one line of default text. */
export const COMPOSER_HIT = 44;

/**
 * The field's single-line height: 44pt, growing with large text so a line keeps at least 8pt
 * above and below it.
 */
export function composerControlHeight(lineHeight: number): number {
  return Math.max(COMPOSER_HIT, Math.ceil(lineHeight + 2 * FIELD_MIN_INSET));
}

/** The editor's inset above and below its text, which centres one line in the field. */
export function composerEditorInset(controlHeight: number, lineHeight: number): number {
  return Math.max(0, (controlHeight - lineHeight) / 2);
}

/**
 * The editor's height for its measured text: one line centred in the field, growing a line at a
 * time to `maxLines` (fewer when the window is short), where it scrolls inside its own insets. The
 * native editor reports at most `maxLines` lines, so reaching the cap turns scrolling on.
 */
export function composerEditorMetrics(input: {
  readonly lineHeight: number;
  readonly contentHeight: number;
  readonly inset: number;
  readonly minHeight: number;
  readonly maxLines: number;
  readonly maxHeight: number;
}) {
  const natural = Math.ceil(Math.max(input.contentHeight, input.lineHeight) + 2 * input.inset);
  const capped = Math.min(
    input.maxHeight,
    Math.ceil(input.lineHeight * input.maxLines + 2 * input.inset),
  );
  const ceiling = Math.max(input.minHeight, capped);
  return {
    height: Math.max(input.minHeight, Math.min(ceiling, natural)),
    scrollEnabled: natural >= ceiling,
    // The native field always takes the scroll ceiling and the card clips it to `height`, so a
    // wrapped line lands below the clip instead of scrolling the field until the clip catches up.
    frameHeight: ceiling,
  };
}

const DROPPED_TOKEN = "\uE000";

/**
 * Drops the inline tokens of the given context ids, each with the space that joined it to its
 * neighbour, so a draft that held only those tokens reads empty again.
 */
export function withoutContextTokens(text: string, contextIds: ReadonlySet<string>): string {
  if (contextIds.size === 0) return text;
  const marked = replaceComposerContextReferences(text, (occurrence) =>
    contextIds.has(occurrence.contextId) ? DROPPED_TOKEN : occurrence.source,
  );
  const stripped = marked.replace(/ ?\uE000 ?/g, (match) => (match.length === 3 ? " " : ""));
  return stripped.trim().length === 0 ? "" : stripped;
}

/** Dictation mic shows only when Voice Mode isn't running here and a transcriber or raw-audio path is available. */
export function canShowComposerMic(input: {
  readonly voiceHere: boolean;
  readonly isAvailable: boolean;
}): boolean {
  return !input.voiceHere && input.isAvailable;
}

/** Direct send while dictating is offered only during active non-raw-audio recording when sending is unblocked. */
export function canSendDuringDictation(input: {
  readonly phase: VoiceInputState["phase"];
  readonly canSendAfterDictation: boolean;
  readonly sendPending: boolean;
  readonly rawAudio: boolean;
}): boolean {
  return (
    input.phase === "recording" &&
    input.canSendAfterDictation &&
    !input.sendPending &&
    !input.rawAudio
  );
}

export type ComposerDictationNotice =
  | { readonly kind: "silence"; readonly message: string; readonly action: null }
  | {
      readonly kind: "error";
      readonly message: string;
      readonly action: "settings" | "voice-settings" | null;
    };

/** Classifies a dictation error into either a self-clearing silence note or an actionable failure notice. */
export function resolveComposerDictationNotice(input: {
  readonly state: VoiceInputState;
  readonly isAvailable: boolean;
  readonly suggestionsOpen: boolean;
}): ComposerDictationNotice | null {
  if (input.state.phase !== "error" || input.state.error === null) return null;
  if (input.state.errorCode === "no-speech") {
    if (input.suggestionsOpen) return null;
    return { kind: "silence", message: input.state.error, action: null };
  }
  const action =
    input.state.errorAction === "settings"
      ? "settings"
      : !input.isAvailable
        ? "voice-settings"
        : null;
  return { kind: "error", message: input.state.error, action };
}
