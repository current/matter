import type { ReactNode } from "react";

import { Sheet, SheetDescription, SheetHeader, SheetPopup, SheetTitle } from "../../../ui/sheet";

/**
 * A part of the bot (memory, routines, settings…) over its chat. The chat stays mounted under
 * the sheet, so closing returns to the same scroll position and draft.
 */
export function BotPageSheet({
  open,
  title,
  botName,
  onClose,
  children,
}: {
  /** The caller keeps the last title and content while closed, for the closing slide. */
  open: boolean;
  title: string;
  botName: string;
  onClose: () => void;
  children: ReactNode;
}) {
  return (
    <Sheet
      open={open}
      onOpenChange={(next, details) => {
        if (next) return;
        // Base UI's dismiss handler fires on held Esc repeats after a nested popup closes.
        if (details.reason === "escape-key" && details.event.repeat) return details.cancel();
        onClose();
      }}
    >
      <SheetPopup
        side="right"
        data-matter-bot-sheet=""
        className="w-full max-w-[min(45rem,100vw)] wco:mt-(--workspace-topbar-height) wco:h-[calc(100%-var(--workspace-topbar-height))] wco:max-h-[calc(100%-var(--workspace-topbar-height))]"
      >
        <SheetHeader>
          <SheetTitle>{title}</SheetTitle>
          <SheetDescription>{botName}</SheetDescription>
        </SheetHeader>
        <div data-matter-bot-sheet-body="" className="flex min-h-0 min-w-0 flex-1 flex-col">
          {children}
        </div>
      </SheetPopup>
    </Sheet>
  );
}
