import { isMacPlatform } from "@t3tools/shared/keybindings";
import type { ProviderInteractionMode } from "@t3tools/contracts/providerPolicy";
import { msg, T, useGT, useMessages, Var } from "gt-react";
import {
  ChevronUpIcon,
  HammerIcon,
  ListChecksIcon,
  ListTreeIcon,
  TargetIcon,
  XIcon,
} from "lucide-react";
import { use, useState } from "react";

import {
  Menu,
  MenuCheckboxItem,
  MenuGroup,
  MenuGroupLabel,
  MenuPopup,
  MenuRadioGroup,
  MenuRadioItem,
  MenuRadioItemIndicator,
  MenuSeparator,
  MenuTrigger,
} from "../ui/menu";
import { cn } from "~/lib/utils";
import { Tooltip, TooltipPopup, TooltipTrigger } from "../ui/tooltip";
import { matterOpenComposerTipAnchor } from "./matterComposerTip";
import { HiddenThreadContext } from "./backgroundThread";
import { ComposerControl } from "./ComposerControl";
import { composerFloatingLayerProps, useComposerMenuProps } from "./composerEventScope";
import { MATTER_INTERACTION_MODES } from "@t3tools/client-runtime/matter/interaction-mode";
import { useComposerMenuState } from "./useComposerMenuState";

const MODE_COPY = {
  default: {
    icon: HammerIcon,
    label: msg({ context: "composer interaction mode" })`Default`,
    description: msg("Normal interactive coding"),
  },
  plan: {
    icon: ListChecksIcon,
    label: msg({ context: "composer interaction mode" })`Plan`,
    description: msg("Research, ask questions, and propose a step-by-step plan before editing"),
  },
  goal: {
    icon: TargetIcon,
    label: msg({ context: "composer interaction mode" })`Goal`,
    description: msg("Autonomous end-to-end execution until verified complete"),
  },
} as const;

function modeShortcutLabel(): string {
  // oxlint-disable-next-line t3code/no-untranslated-copy -- keyboard shortcut key name
  return isMacPlatform(navigator.platform) ? "⇧Tab" : "Shift+Tab";
}

/** Orchestrate sits beside the mode, not in it: a Plan or Goal thread can orchestrate too. */
export interface MatterOrchestrateControl {
  readonly enabled: boolean;
  readonly onChange: (enabled: boolean) => void;
}

function MatterModeMenuItems(props: {
  readonly mode: ProviderInteractionMode;
  readonly onModeChange: (mode: ProviderInteractionMode) => void;
  readonly planSupported?: boolean | undefined;
  readonly providerName?: string | undefined;
  readonly orchestrate?: MatterOrchestrateControl | undefined;
}) {
  const gt = useGT();
  const messages = useMessages();
  const { mode, onModeChange, planSupported = true, providerName, orchestrate } = props;
  return (
    <div className="w-80" data-matter-mode-menu="">
      <MenuGroup>
        <MenuGroupLabel>
          <T>Mode</T>
        </MenuGroupLabel>
        <MenuRadioGroup
          value={mode}
          onValueChange={(value: ProviderInteractionMode) => {
            if (value === "plan" && !planSupported) return;
            if (value !== mode) onModeChange(value);
          }}
        >
          {MATTER_INTERACTION_MODES.map((option) => {
            const copy = MODE_COPY[option];
            const OptionIcon = copy.icon;
            const disabled = option === "plan" && !planSupported;
            const description = disabled
              ? providerName
                ? gt`Not available in ${{ provider: providerName }}`
                : gt`Not available for this agent`
              : messages(copy.description);
            return (
              <MenuRadioItem key={option} value={option} disabled={disabled} closeOnClick>
                <span className="flex w-full items-start gap-2">
                  <OptionIcon aria-hidden="true" className="mt-0.5 size-4" />
                  <span className="flex min-w-0 flex-1 flex-col">
                    <span>{messages(copy.label)}</span>
                    <span className="text-muted-foreground text-xs leading-snug">
                      {description}
                    </span>
                  </span>
                  <MenuRadioItemIndicator className="mt-0.5 ms-auto" />
                </span>
              </MenuRadioItem>
            );
          })}
        </MenuRadioGroup>
      </MenuGroup>
      {orchestrate !== undefined ? (
        <>
          <MenuSeparator />
          <MenuCheckboxItem
            variant="switch"
            checked={orchestrate.enabled}
            closeOnClick
            data-matter-orchestrate-toggle=""
            onCheckedChange={(checked) => orchestrate.onChange(checked)}
          >
            <span className="flex w-full items-start gap-2">
              <ListTreeIcon aria-hidden="true" className="mt-0.5 size-4" />
              <span className="flex min-w-0 flex-1 flex-col">
                <T context="composer: thread orchestrator toggle">Orchestrate</T>
                <span className="text-muted-foreground text-xs leading-snug">
                  <T>Plans and delegates; doesn't edit files itself</T>
                </span>
              </span>
            </span>
          </MenuCheckboxItem>
        </>
      ) : null}
      <div data-matter-mode-menu-hint="" className="px-2 pt-1.5 pb-1 text-muted-foreground text-xs">
        <T>
          <kbd className="font-sans">
            <Var>{modeShortcutLabel()}</Var>
          </kbd>{" "}
          cycles modes
        </T>
      </div>
    </div>
  );
}

/**
 * Plan or Goal as a tinted pill with a clear button; Default shows nothing here and is chosen in
 * the model picker's footer. Shift+Tab and `/plan`, `/goal`, `/default` reach the same setter.
 */
export function MatterComposerModeControl(props: {
  readonly mode: ProviderInteractionMode;
  readonly onModeChange: (mode: ProviderInteractionMode) => void;
  /** The × on Plan or Goal; leaving a running native goal also clears it there. */
  readonly onClear: () => void;
  /** Read-only or offline threads show their mode but can't change it. */
  readonly disabled?: boolean;
  readonly planSupported?: boolean | undefined;
  readonly providerName?: string | undefined;
  readonly orchestrate?: MatterOrchestrateControl | undefined;
}) {
  const gt = useGT();
  const messages = useMessages();
  const composerMenuProps = useComposerMenuProps();
  const [open, setOpen] = useComposerMenuState(use(HiddenThreadContext));
  const { mode, onModeChange, onClear, disabled = false } = props;
  const [modeState, setModeState] = useState({ mode, changed: false });
  if (modeState.mode !== mode) {
    setModeState({ mode, changed: true });
  }
  const current = MODE_COPY[mode];
  const CurrentIcon = current.icon;
  const label = messages(current.label);
  const active = mode !== "default";
  if (!active) return null;
  const tooltip =
    mode === "plan"
      ? gt`Plan mode: edits wait until you approve the plan`
      : mode === "goal"
        ? gt`Goal mode: works on its own until the task is verified complete`
        : gt`Interaction mode`;
  return (
    <span
      data-matter-mode-control=""
      data-mode={mode}
      className={cn(
        "inline-flex shrink-0 items-center rounded-(--control-radius)",
        mode === "plan" && "bg-success/10 text-success-foreground",
        mode === "goal" && "bg-warning/12 text-warning-foreground",
      )}
    >
      <Menu open={open} onOpenChange={setOpen}>
        <Tooltip>
          <TooltipTrigger
            render={
              <MenuTrigger
                render={
                  <ComposerControl
                    className={cn("shrink-0", active && "text-inherit hover:text-inherit")}
                    aria-label={gt`Interaction mode: ${{ label }}`}
                    data-matter-mode-trigger=""
                    disabled={disabled}
                  />
                }
              />
            }
          >
            <span
              key={`icon:${modeState.mode}`}
              data-matter-mode-icon=""
              data-matter-mode-changed={modeState.changed ? "" : undefined}
              className="inline-flex shrink-0 items-center"
            >
              <CurrentIcon
                aria-hidden="true"
                data-composer-control-icon=""
                className={cn("size-4", active && "text-current")}
              />
            </span>
            {active ? (
              <span
                key={`label:${modeState.mode}`}
                data-matter-mode-label=""
                data-matter-mode-changed={modeState.changed ? "" : undefined}
              >
                {label}
              </span>
            ) : null}
          </TooltipTrigger>
          <TooltipPopup side="top" anchor={matterOpenComposerTipAnchor}>
            {tooltip} · {modeShortcutLabel()}
          </TooltipPopup>
        </Tooltip>
        <MenuPopup side="top" align="start" {...composerMenuProps}>
          <MatterModeMenuItems
            mode={mode}
            onModeChange={onModeChange}
            planSupported={props.planSupported}
            providerName={props.providerName}
            orchestrate={props.orchestrate}
          />
        </MenuPopup>
      </Menu>
      {active ? (
        <ComposerControl
          className="shrink-0 px-1 text-inherit hover:text-inherit"
          aria-label={gt`Leave ${{ label }} mode`}
          data-matter-mode-clear=""
          disabled={disabled}
          onClick={onClear}
        >
          <XIcon aria-hidden="true" className="size-3.5 text-current" />
        </ComposerControl>
      ) : null}
    </span>
  );
}

/** A tiny target on threads running in Goal mode, for the sidebars. */
export function MatterGoalModeGlyph(props: { readonly mode: ProviderInteractionMode | undefined }) {
  const gt = useGT();
  if (props.mode !== "goal") return null;
  return (
    <TargetIcon
      role="img"
      aria-label={gt`Goal mode`}
      data-matter-goal-glyph=""
      className="size-3 shrink-0 text-warning-foreground"
    />
  );
}

/**
 * Orchestrate as its own tinted pill beside the mode's: the thread coordinates and delegates. The
 * × turns it off; the label opens the same mode menu.
 */
export function MatterOrchestratePill(props: {
  readonly mode: ProviderInteractionMode;
  readonly onModeChange: (mode: ProviderInteractionMode) => void;
  readonly orchestrate: MatterOrchestrateControl;
  readonly planSupported?: boolean | undefined;
  readonly providerName?: string | undefined;
  readonly disabled?: boolean;
}) {
  const gt = useGT();
  const composerMenuProps = useComposerMenuProps();
  const [open, setOpen] = useComposerMenuState(use(HiddenThreadContext));
  const { disabled = false, orchestrate } = props;
  if (!orchestrate.enabled) return null;
  return (
    <span
      data-matter-mode-control=""
      data-mode="orchestrate"
      className="inline-flex shrink-0 items-center rounded-(--control-radius) bg-info/10 text-info-foreground"
    >
      <Menu open={open} onOpenChange={setOpen}>
        <Tooltip>
          <TooltipTrigger
            render={
              <MenuTrigger
                render={
                  <ComposerControl
                    className="shrink-0 text-inherit hover:text-inherit"
                    aria-label={gt`Orchestrate: plans and delegates; doesn't edit files itself`}
                    data-matter-mode-trigger=""
                    disabled={disabled}
                  />
                }
              />
            }
          >
            <ListTreeIcon aria-hidden="true" data-composer-control-icon="" className="size-4" />
            <span data-matter-mode-label="">
              <T context="composer: thread orchestrator toggle">Orchestrate</T>
            </span>
          </TooltipTrigger>
          <TooltipPopup side="top" anchor={matterOpenComposerTipAnchor}>
            {gt`Orchestrate: the agent plans and delegates to subagents, and brings decisions back to you`}
          </TooltipPopup>
        </Tooltip>
        <MenuPopup side="top" align="start" {...composerMenuProps}>
          <MatterModeMenuItems
            mode={props.mode}
            onModeChange={props.onModeChange}
            planSupported={props.planSupported}
            providerName={props.providerName}
            orchestrate={orchestrate}
          />
        </MenuPopup>
      </Menu>
      <ComposerControl
        className="shrink-0 px-1 text-inherit hover:text-inherit"
        aria-label={gt`Turn off Orchestrate`}
        data-matter-mode-clear=""
        disabled={disabled}
        onClick={() => orchestrate.onChange(false)}
      >
        <XIcon aria-hidden="true" className="size-3.5 text-current" />
      </ComposerControl>
    </span>
  );
}

/** The mode menu in the model picker's footer, styled like its Permissions menu beside it. */
export function MatterComposerModePickerMenu(props: {
  readonly mode: ProviderInteractionMode;
  readonly onModeChange: (mode: ProviderInteractionMode) => void;
  readonly planSupported?: boolean | undefined;
  readonly providerName?: string | undefined;
  readonly disabled?: boolean;
  readonly orchestrate?: MatterOrchestrateControl | undefined;
}) {
  const gt = useGT();
  const messages = useMessages();
  const current = MODE_COPY[props.mode];
  const CurrentIcon = current.icon;
  const label = messages(current.label);
  return (
    <Menu>
      <Tooltip>
        <TooltipTrigger
          render={
            <MenuTrigger
              render={
                <button
                  type="button"
                  data-matter-mode-picker-trigger=""
                  data-mode={props.mode}
                  disabled={props.disabled}
                  aria-label={gt`Interaction mode: ${{ label }}`}
                  className="flex h-7 cursor-pointer items-center gap-1.5 rounded-md px-2 text-muted-foreground text-xs outline-none hover:bg-foreground/[0.09] hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset disabled:pointer-events-none disabled:opacity-64 data-popup-open:bg-foreground/[0.09] data-popup-open:text-foreground"
                />
              }
            />
          }
        >
          <CurrentIcon
            aria-hidden="true"
            className={cn(
              "size-3.5",
              props.mode === "plan" && "text-success-foreground",
              props.mode === "goal" && "text-warning-foreground",
            )}
          />
          {label}
          <ChevronUpIcon aria-hidden="true" className="size-3" />
        </TooltipTrigger>
        <TooltipPopup side="top" anchor={matterOpenComposerTipAnchor}>
          {gt`Interaction mode`} · {modeShortcutLabel()}
        </TooltipPopup>
      </Tooltip>
      <MenuPopup side="top" align="start" {...composerFloatingLayerProps}>
        <MatterModeMenuItems
          mode={props.mode}
          onModeChange={props.onModeChange}
          planSupported={props.planSupported}
          providerName={props.providerName}
          orchestrate={props.orchestrate}
        />
      </MenuPopup>
    </Menu>
  );
}
