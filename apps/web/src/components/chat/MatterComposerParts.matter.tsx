import { msg, T, useGT } from "gt-react";
import { BlocksIcon, FileIcon, FolderIcon, KeyRoundIcon } from "lucide-react";
import { MatterBotChatPresentationCtx } from "../bots/matter/chat/botChatPresentation";
import {
  type CSSProperties,
  type FocusEvent as ReactFocusEvent,
  type MouseEvent as ReactMouseEvent,
  type PointerEvent as ReactPointerEvent,
  type ReactNode,
  use,
  useEffect,
  useEffectEvent,
  useId,
  useRef,
  useState,
} from "react";

import type { MessageResolver } from "../../i18n/messages";
import { useMatterComposerAppearance } from "../../matterComposerAppearance";
import { shouldShowComposerContextStrip } from "../BranchToolbar.logic";
import { Button } from "../ui/button";
import { Menu, MenuItem, MenuPopup, MenuTrigger } from "../ui/menu";
import { Tooltip, TooltipPopup, TooltipTrigger } from "../ui/tooltip";
import { matterOpenComposerTipAnchor } from "./matterComposerTip";
import { composerFloatingLayerProps } from "./composerEventScope";

/** The final-choice composer's attach control: a plus, where upstream draws a paperclip. */
export function MatterComposerAttachButton({
  onOpenPicker,
  onPickFolder,
  onAddSecret,
}: {
  readonly onOpenPicker: () => void;
  readonly onAddSecret?: (() => void) | undefined;
  readonly onPickFolder?: (() => void) | undefined;
}) {
  const gt = useGT();
  const onOpenIntegrations = use(MatterBotChatPresentationCtx)?.onOpenIntegrations ?? null;
  if (onPickFolder === undefined && onAddSecret === undefined && onOpenIntegrations === null) {
    return (
      <Tooltip>
        <TooltipTrigger
          render={
            <Button
              type="button"
              variant="ghost"
              size="icon-sm"
              data-matter-composer-attach=""
              onPointerDown={(event) => event.preventDefault()}
              onClick={onOpenPicker}
              aria-label={gt`Attach files`}
            />
          }
        >
          <MatterPlusIcon />
        </TooltipTrigger>
        <TooltipPopup anchor={matterOpenComposerTipAnchor}>
          <T>Attach files</T>
        </TooltipPopup>
      </Tooltip>
    );
  }
  const label =
    onOpenIntegrations !== null
      ? gt`Attach or connect apps`
      : onAddSecret === undefined
        ? gt`Attach files or a folder`
        : onPickFolder === undefined
          ? gt`Attach files or a secret`
          : gt`Attach`;
  return (
    <Menu>
      <Tooltip>
        <TooltipTrigger
          render={
            <MenuTrigger
              render={
                <Button
                  type="button"
                  variant="ghost"
                  size="icon-sm"
                  data-matter-composer-attach=""
                  aria-label={label}
                />
              }
            />
          }
        >
          <MatterPlusIcon />
        </TooltipTrigger>
        <TooltipPopup anchor={matterOpenComposerTipAnchor}>{label}</TooltipPopup>
      </Tooltip>
      <MenuPopup side="top" align="start" {...composerFloatingLayerProps}>
        <MenuItem onClick={onOpenPicker}>
          <FileIcon />
          <T context="attach menu item, opens a file picker">Files…</T>
        </MenuItem>
        {onPickFolder ? (
          <MenuItem onClick={onPickFolder}>
            <FolderIcon />
            <T context="attach menu item, opens a folder picker">Folder…</T>
          </MenuItem>
        ) : null}
        {onAddSecret ? (
          <MenuItem onClick={onAddSecret}>
            <KeyRoundIcon />
            <T context="attach menu item, opens a dialog to add an API key or password to the message">
              Secret…
            </T>
          </MenuItem>
        ) : null}
        {onOpenIntegrations ? (
          <MenuItem onClick={onOpenIntegrations}>
            <BlocksIcon />
            <T context="attach menu item, opens the bot's connected apps">Connections…</T>
          </MenuItem>
        ) : null}
      </MenuPopup>
    </Menu>
  );
}

/** The project leading the words-only under-tray, then a faint slash before the branch. */
export function MatterComposerProjectLabel({ title }: { readonly title: string }) {
  return (
    <span data-matter-composer-project="">
      <span data-matter-composer-project-name="">{title}</span>
      <span data-matter-composer-project-slash="" aria-hidden="true">
        /
      </span>
    </span>
  );
}

/**
 * The under-tray's short workspace word ("Local" or "Worktree"), as in the C+ mockup. A thread
 * locked to an existing worktree keeps its folder name, which says more than "Worktree".
 */
export function matterTrayWorkspaceLabel(input: {
  readonly label: string;
  readonly effectiveEnvMode: "local" | "worktree";
  readonly forceNewWorktree: boolean;
  readonly envModeLocked: boolean;
  readonly activeWorktreePath: string | null;
  readonly resolve: MessageResolver;
}): string {
  if (input.envModeLocked && input.activeWorktreePath) return input.label;
  return input.forceNewWorktree || input.effectiveEnvMode === "worktree" || input.activeWorktreePath
    ? input.resolve(msg("Worktree"))
    : input.resolve(msg("Local"));
}

/**
 * The bar's @ and / buttons: each types its trigger at the caret, so the mention and slash menus
 * open exactly as they do from the keyboard.
 */
export function MatterComposerTriggerButtons({
  disabled,
  onInsert,
}: {
  readonly disabled: boolean;
  readonly onInsert: (trigger: "@" | "/") => void;
}) {
  const gt = useGT();
  // A bot chat's composer is a messenger's: no file mentions or command buttons.
  if (use(MatterBotChatPresentationCtx)) return null;
  const buttons = [
    { trigger: "@", label: gt`Mention files`, icon: <MatterMentionIcon /> },
    { trigger: "/", label: gt`Commands`, icon: <MatterCommandsIcon /> },
  ] as const;
  return buttons.map((button) => (
    <Tooltip key={button.trigger}>
      <TooltipTrigger
        render={
          <Button
            type="button"
            variant="ghost"
            size="icon-sm"
            data-matter-composer-trigger={button.trigger}
            disabled={disabled}
            // Keep the prompt's caret: the trigger lands where the user was typing.
            onPointerDown={(event) => event.preventDefault()}
            onClick={() => onInsert(button.trigger)}
            aria-label={button.label}
          />
        }
      >
        {button.icon}
      </TooltipTrigger>
      <TooltipPopup anchor={matterOpenComposerTipAnchor}>{button.label}</TooltipPopup>
    </Tooltip>
  ));
}

/** The bar's three left glyphs share one outline weight. */
function MatterPlusIcon() {
  return (
    <svg viewBox="0 0 24 24" width="16" height="16" fill="none" aria-hidden="true">
      <path d="M12 5v14m-7-7h14" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" />
    </svg>
  );
}

function MatterMentionIcon() {
  return (
    <svg viewBox="0 0 24 24" width="15" height="15" fill="none" aria-hidden="true">
      <path
        d="M12 8a4 4 0 1 0 0 8a4 4 0 0 0 0-8m4 0v5a3 3 0 0 0 6 0v-1a10 10 0 1 0-4 8"
        stroke="currentColor"
        strokeWidth="1.9"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

function MatterCommandsIcon() {
  return (
    <svg viewBox="0 0 24 24" width="15" height="15" fill="none" aria-hidden="true">
      <path
        d="M5 3h14a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2m9 5l-4 8"
        stroke="currentColor"
        strokeWidth="1.9"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

/**
 * Unifies the under-tray across new-chat drafts and active threads for real projects, while
 * collapsing the outer cradle cleanly when a thread has no project (or in scratch active threads).
 */
export function shouldShowMatterComposerContextStrip(input: {
  readonly embedded: boolean;
  readonly hasActiveProject: boolean;
  readonly isScratchProject: boolean;
  readonly isDraftHeroState: boolean;
  readonly showProviderSubagentBar: boolean;
  readonly persistInActiveThreads: boolean;
  readonly workspaceModesOffered: boolean;
  readonly showEnvironmentIndicator: boolean;
  /** The Shelf style is drawn around the under-tray, so it keeps the tray in every chat. */
  readonly shelfStyle: boolean;
}): boolean {
  const persist = input.persistInActiveThreads || input.shelfStyle;
  return shouldShowComposerContextStrip({
    isDraftHeroState: input.isDraftHeroState || (!input.isScratchProject && persist),
    persistInActiveThreads: persist,
    hasActiveProject: !input.embedded && input.hasActiveProject && !input.showProviderSubagentBar,
    workspaceModesOffered: input.workspaceModesOffered,
    showEnvironmentIndicator: input.showEnvironmentIndicator,
  });
}

export function useMatterComposerContextStrip(
  input: Omit<Parameters<typeof shouldShowMatterComposerContextStrip>[0], "shelfStyle">,
): boolean {
  const [appearance] = useMatterComposerAppearance();
  // A bot chat never shows its project, branch or permissions under the composer.
  if (use(MatterBotChatPresentationCtx)) return false;
  return shouldShowMatterComposerContextStrip({
    ...input,
    shelfStyle: appearance.shape === "shelf",
  });
}

/**
 * How the composer's shell carries the under-tray: Shelf draws its rim around it, the single-card
 * styles leave it as bare words under the card (composer.css), outside the card's outline.
 */
export function useMatterComposerTray(shown: boolean) {
  const [appearance] = useMatterComposerAppearance();
  const shelf = appearance.shape === "shelf";
  return {
    shelf,
    shellProps: {
      contextRow: shown && shelf,
      "data-matter-tray-below": shown && !shelf ? "" : undefined,
    },
  };
}

/** Solid macOS-grade microphone glyph sized optically for the 28px composer controls. */
export function MatterDictateIcon({ className }: { readonly className?: string }) {
  return (
    <svg
      viewBox="0 0 16 16"
      width="15"
      height="15"
      fill="none"
      aria-hidden="true"
      data-matter-icon="dictate"
      className={className}
    >
      <rect x="5.75" y="1.75" width="4.5" height="7.5" rx="2.25" fill="currentColor" />
      <path
        d="M3.5 7.5a4.5 4.5 0 0 0 9 0"
        stroke="currentColor"
        strokeWidth="1.5"
        strokeLinecap="round"
      />
      <path
        d="M8 12v2.25M5.75 14.25h4.5"
        stroke="currentColor"
        strokeWidth="1.5"
        strokeLinecap="round"
      />
    </svg>
  );
}

/** Crisp 5-bar solid waveform glyph for Voice Mode, avoiding thin-stroke crowding at 15px. */
export function MatterVoiceModeIcon({ className }: { readonly className?: string }) {
  return (
    <svg
      viewBox="0 0 16 16"
      width="15"
      height="15"
      fill="none"
      aria-hidden="true"
      data-matter-icon="voice-mode"
      className={className}
    >
      <rect x="1.675" y="6" width="1.65" height="4" rx="0.825" fill="currentColor" />
      <rect x="4.425" y="3.75" width="1.65" height="8.5" rx="0.825" fill="currentColor" />
      <rect x="7.175" y="1.75" width="1.65" height="12.5" rx="0.825" fill="currentColor" />
      <rect x="9.925" y="4.25" width="1.65" height="7.5" rx="0.825" fill="currentColor" />
      <rect x="12.675" y="5.75" width="1.65" height="4.5" rx="0.825" fill="currentColor" />
    </svg>
  );
}

export interface MatterGooeyAction {
  readonly id: string;
  readonly label: string;
  readonly disabled?: boolean | undefined;
  readonly icon: ReactNode;
  readonly onSelect: () => void;
}

type GooeyPhase = "closed" | "opening" | "open" | "closing";

const GOOEY_STEP_PX = 38;
const GOOEY_STAGGER_MS = 40;
const GOOEY_OPEN_MS = 460;
const GOOEY_CLOSE_MS = 230;
const GOOEY_HOVER_OPEN_MS = 120;
const GOOEY_HOVER_CLOSE_MS = 240;
const GOOEY_SVG_WIDTH = 88;
const GOOEY_SVG_HEIGHT = 168;
const GOOEY_ANCHOR_CX = 44;
const GOOEY_ANCHOR_CY = 130;
const GOOEY_CIRCLE_RADIUS = 14;
// Exact libraries.dev/gooey metaball alpha matrix (blur=6, contrast=18, intercept=0.5 - 18*5/12 = -7).
const GOOEY_COLOR_MATRIX = "1 0 0 0 0  0 1 0 0 0  0 0 1 0 0  0 0 0 18 -7";

function matchesMedia(query: string): boolean {
  return (
    typeof window !== "undefined" &&
    typeof window.matchMedia === "function" &&
    window.matchMedia(query).matches
  );
}

/** Hover reveals the pop-out, so touch-only devices keep every action inline instead. */
export function canHoverGooeyAnchor(): boolean {
  return matchesMedia("(hover: hover) and (pointer: fine)");
}

/**
 * Pops actions out of a composer button with the libraries.dev/gooey two-layer technique: an SVG
 * metaball silhouette behind crisp DOM buttons. Hover (or right-click, or keyboard focus) opens it;
 * the SVG filter mounts only while open or animating, so the idle button carries no filter cost.
 */
export function MatterGooeyAnchor({
  children,
  label,
  actions,
}: {
  readonly children: ReactNode;
  /** The anchor's own name, shown above the composer on hover in place of its tooltip. */
  readonly label: string;
  readonly actions: ReadonlyArray<MatterGooeyAction>;
}) {
  const gt = useGT();
  // A bot chat's call circle is its Voice Mode, so Dictate pours nothing out there.
  const botChat = use(MatterBotChatPresentationCtx) !== null;
  const [phase, setPhase] = useState<GooeyPhase>("closed");
  const [reducedMotion, setReducedMotion] = useState(false);
  const anchorRef = useRef<HTMLSpanElement>(null);
  const hoverTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const rawFilterId = useId();
  const filterId = `matter-gooey-${rawFilterId.replace(/[^a-zA-Z0-9_-]/g, "")}`;
  const isOpen = phase === "opening" || phase === "open";

  const clearHoverTimer = () => {
    if (hoverTimer.current !== null) clearTimeout(hoverTimer.current);
    hoverTimer.current = null;
  };

  const closeMenu = () => {
    clearHoverTimer();
    if (matchesMedia("(prefers-reduced-motion: reduce)")) {
      setReducedMotion(true);
      setPhase("closed");
      return;
    }
    setPhase((current) => (current === "closed" ? "closed" : "closing"));
  };

  const openMenu = () => {
    clearHoverTimer();
    if (actions.length === 0) return;
    const reduce = matchesMedia("(prefers-reduced-motion: reduce)");
    setReducedMotion(reduce);
    setPhase((current) => (current === "open" ? "open" : reduce ? "open" : "opening"));
  };

  const dismissMenu = useEffectEvent(() => {
    closeMenu();
  });

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- drops a pending hover timer when the anchor unmounts (dictation starting replaces it)
  useEffect(
    () => () => {
      if (hoverTimer.current !== null) clearTimeout(hoverTimer.current);
    },
    [],
  );

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- advances opening/closing animation phases and unmounts the SVG filter after closing
  useEffect(() => {
    if (phase === "opening") {
      const timeout = setTimeout(
        () => setPhase("open"),
        GOOEY_OPEN_MS + Math.max(0, actions.length - 1) * GOOEY_STAGGER_MS,
      );
      return () => clearTimeout(timeout);
    }
    if (phase === "closing") {
      const timeout = setTimeout(
        () => setPhase("closed"),
        GOOEY_CLOSE_MS + Math.max(0, actions.length - 1) * 25,
      );
      return () => clearTimeout(timeout);
    }
  }, [phase, actions.length]);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- binds outside-click and Escape dismissal only while the pop-out is visible
  useEffect(() => {
    if (!isOpen) return;
    const handlePointerDown = (event: PointerEvent) => {
      const target = event.target;
      if (target instanceof Node && anchorRef.current?.contains(target)) return;
      dismissMenu();
    };
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      event.preventDefault();
      event.stopPropagation();
      dismissMenu();
    };
    document.addEventListener("pointerdown", handlePointerDown, true);
    window.addEventListener("keydown", handleKeyDown, true);
    return () => {
      document.removeEventListener("pointerdown", handlePointerDown, true);
      window.removeEventListener("keydown", handleKeyDown, true);
    };
  }, [isOpen]);

  const handlePointerEnter = (event: ReactPointerEvent<HTMLSpanElement>) => {
    if (event.pointerType !== "mouse") return;
    clearHoverTimer();
    if (!isOpen) hoverTimer.current = setTimeout(openMenu, GOOEY_HOVER_OPEN_MS);
  };

  const handlePointerLeave = (event: ReactPointerEvent<HTMLSpanElement>) => {
    if (event.pointerType !== "mouse") return;
    clearHoverTimer();
    if (phase !== "closed") hoverTimer.current = setTimeout(closeMenu, GOOEY_HOVER_CLOSE_MS);
  };

  const handleContextMenu = (event: ReactMouseEvent<HTMLSpanElement>) => {
    if (actions.length === 0) return;
    event.preventDefault();
    event.stopPropagation();
    if (isOpen) closeMenu();
    else openMenu();
  };

  const handleFocus = (event: ReactFocusEvent<HTMLSpanElement>) => {
    if (event.target.matches(":focus-visible")) openMenu();
  };

  const handleBlur = (event: ReactFocusEvent<HTMLSpanElement>) => {
    const next = event.relatedTarget;
    if (next instanceof Node && anchorRef.current?.contains(next)) return;
    if (phase !== "closed") closeMenu();
  };

  const showOverlay = phase !== "closed" && actions.length > 0;
  const showGooeySvg = showOverlay && !reducedMotion;
  const stepStyle = (index: number) =>
    ({
      "--mc-gooey-y": `${-(index + 1) * GOOEY_STEP_PX}px`,
      "--mc-gooey-delay": `${
        phase === "closing" ? (actions.length - 1 - index) * 25 : index * GOOEY_STAGGER_MS
      }ms`,
    }) as CSSProperties;

  if (botChat) return children;
  return (
    <span
      ref={anchorRef}
      data-matter-gooey-anchor=""
      data-matter-gooey-state={phase}
      onPointerEnter={handlePointerEnter}
      onPointerLeave={handlePointerLeave}
      onContextMenu={handleContextMenu}
      onFocus={handleFocus}
      onBlur={handleBlur}
    >
      <Tooltip>
        <TooltipTrigger
          render={
            <span data-matter-gooey-primary="" onPointerDownCapture={() => isOpen && closeMenu()} />
          }
        >
          {children}
        </TooltipTrigger>
        <TooltipPopup anchor={matterOpenComposerTipAnchor}>{label}</TooltipPopup>
      </Tooltip>
      {showOverlay ? (
        <span
          data-matter-gooey-stage=""
          data-state={phase}
          data-reduced-motion={reducedMotion ? "true" : undefined}
        >
          {showGooeySvg ? (
            <svg
              aria-hidden="true"
              focusable="false"
              data-matter-gooey-svg=""
              width={GOOEY_SVG_WIDTH}
              height={GOOEY_SVG_HEIGHT}
              viewBox={`0 0 ${GOOEY_SVG_WIDTH} ${GOOEY_SVG_HEIGHT}`}
            >
              <defs>
                <filter
                  id={filterId}
                  filterUnits="userSpaceOnUse"
                  x="0"
                  y="0"
                  width={GOOEY_SVG_WIDTH}
                  height={GOOEY_SVG_HEIGHT}
                  colorInterpolationFilters="sRGB"
                >
                  <feGaussianBlur in="SourceGraphic" stdDeviation="6" result="blur" />
                  <feColorMatrix in="blur" type="matrix" values={GOOEY_COLOR_MATRIX} result="goo" />
                  <feComposite in="SourceGraphic" in2="goo" operator="atop" />
                </filter>
              </defs>
              <g filter={`url(#${filterId})`}>
                <circle
                  cx={GOOEY_ANCHOR_CX}
                  cy={GOOEY_ANCHOR_CY}
                  r={GOOEY_CIRCLE_RADIUS}
                  data-matter-gooey-blob="anchor"
                />
                {actions.map((action, index) => (
                  <circle
                    key={action.id}
                    cx={GOOEY_ANCHOR_CX}
                    cy={GOOEY_ANCHOR_CY}
                    r={GOOEY_CIRCLE_RADIUS}
                    data-matter-gooey-blob="satellite"
                    style={stepStyle(index)}
                  />
                ))}
              </g>
            </svg>
          ) : null}

          <div role="group" aria-label={gt`Voice actions`} data-matter-gooey-actions="">
            {actions.map((action, index) => (
              <Tooltip key={action.id}>
                <TooltipTrigger
                  render={
                    <button
                      type="button"
                      className="rounded-full"
                      data-matter-gooey-action={action.id}
                      aria-label={action.label}
                      disabled={action.disabled || phase === "closing"}
                      tabIndex={phase === "closing" ? -1 : 0}
                      style={stepStyle(index)}
                      onPointerDown={(event) => event.preventDefault()}
                      onClick={(event) => {
                        event.stopPropagation();
                        if (action.disabled || phase === "closing") return;
                        action.onSelect();
                        closeMenu();
                      }}
                    />
                  }
                >
                  {action.icon}
                </TooltipTrigger>
                <TooltipPopup anchor={matterOpenComposerTipAnchor}>{action.label}</TooltipPopup>
              </Tooltip>
            ))}
          </div>
        </span>
      ) : null}
    </span>
  );
}
