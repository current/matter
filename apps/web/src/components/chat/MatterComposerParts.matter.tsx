import { T, useGT } from "gt-react";
import { FileIcon, FolderIcon, PlusIcon } from "lucide-react";

import { useMatterComposerAppearance } from "../../matterComposerAppearance";
import { shouldShowComposerContextStrip } from "../BranchToolbar.logic";
import { Button } from "../ui/button";
import { Menu, MenuItem, MenuPopup, MenuTrigger } from "../ui/menu";
import { Tooltip, TooltipPopup, TooltipTrigger } from "../ui/tooltip";
import { composerFloatingLayerProps } from "./composerEventScope";

/** The final-choice composer's attach control: a plus, where upstream draws a paperclip. */
export function MatterComposerAttachButton({
  onOpenPicker,
  onPickFolder,
}: {
  readonly onOpenPicker: () => void;
  /** Present when a folder can be attached; the plus then opens a Files / Folder menu. */
  readonly onPickFolder?: (() => void) | undefined;
}) {
  const gt = useGT();
  if (onPickFolder === undefined) {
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
              aria-label={gt("Attach files")}
            />
          }
        >
          <PlusIcon />
        </TooltipTrigger>
        <TooltipPopup>
          <T>Attach files</T>
        </TooltipPopup>
      </Tooltip>
    );
  }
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
                  aria-label={gt("Attach files or a folder")}
                />
              }
            />
          }
        >
          <PlusIcon />
        </TooltipTrigger>
        <TooltipPopup>
          <T>Attach files or a folder</T>
        </TooltipPopup>
      </Tooltip>
      <MenuPopup side="top" align="start" {...composerFloatingLayerProps}>
        <MenuItem onClick={onOpenPicker}>
          <FileIcon />
          <T context="attach menu item, opens a file picker">Files…</T>
        </MenuItem>
        <MenuItem onClick={onPickFolder}>
          <FolderIcon />
          <T context="attach menu item, opens a folder picker">Folder…</T>
        </MenuItem>
      </MenuPopup>
    </Menu>
  );
}

/** The project name leading the composer's under-tray. */
export function MatterComposerProjectLabel({ title }: { readonly title: string }) {
  return (
    <span data-matter-composer-project="">
      <span data-matter-composer-project-name="">{title}</span>
    </span>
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
  readonly isGitRepo: boolean;
  readonly showEnvironmentIndicator: boolean;
  /** The Shelf style is drawn around the under-tray, so it keeps the tray in every chat. */
  readonly shelfStyle: boolean;
}): boolean {
  const persist = input.persistInActiveThreads || input.shelfStyle;
  return shouldShowComposerContextStrip({
    isDraftHeroState: input.isDraftHeroState || (!input.isScratchProject && persist),
    persistInActiveThreads: persist,
    hasActiveProject: !input.embedded && input.hasActiveProject && !input.showProviderSubagentBar,
    isGitRepo: input.isGitRepo,
    showEnvironmentIndicator: input.showEnvironmentIndicator,
  });
}

export function useMatterComposerContextStrip(
  input: Omit<Parameters<typeof shouldShowMatterComposerContextStrip>[0], "shelfStyle">,
): boolean {
  const [appearance] = useMatterComposerAppearance();
  return shouldShowMatterComposerContextStrip({
    ...input,
    shelfStyle: appearance.shape === "shelf",
  });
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
