import { useRef, type ReactNode } from "react";

import {
  dispatchCommandPalette,
  getCommandPaletteReturnFocus,
  isCommandPalettePopupMounted,
  useCommandPaletteMount,
  useCommandPaletteStore,
} from "../commandPaletteStore";
import { ComposerHandleContext } from "../composerHandleContext";
import { onDemand, useLoadedAfterFirstScreen } from "../lib/matterOnDemand";
import type { ChatComposerHandle } from "./chat/ChatComposer";
import type { CommandPaletteReturnContext } from "./CommandPalette.logic";
import { ThreadContextDragGhost } from "./chat/ThreadContextDragGhost";
import { CommandDialog } from "./ui/command";

const CommandPaletteDialog = onDemand(() =>
  import("./CommandPalette").then((module) => module.CommandPaletteDialog),
);

/** Upstream's palette around the app; its content is a chunk of its own, loaded after the first screen. */
export function CommandPalette({ children }: { children: ReactNode }) {
  useCommandPaletteMount();
  const state = useCommandPaletteStore();
  const loaded = useLoadedAfterFirstScreen(CommandPaletteDialog);
  const setOpen = (open: boolean) => dispatchCommandPalette({ _tag: "SetOpen", open });
  const openChildSearch = (mode: "files" | "content", context: CommandPaletteReturnContext) =>
    dispatchCommandPalette({ _tag: "OpenChildSearch", mode, context });
  const composerHandleRef = useRef<ChatComposerHandle | null>(null);
  const submenuEscapeRef = useRef<(() => boolean) | null>(null);

  return (
    <ComposerHandleContext value={composerHandleRef}>
      <ThreadContextDragGhost />
      <CommandDialog
        open={state.open}
        onOpenChange={(open, eventDetails) => {
          // Held Escape emits repeat keydowns; only a fresh press should step back or close.
          if (!open && eventDetails.reason === "escape-key" && eventDetails.event.repeat) {
            eventDetails.cancel();
            return;
          }
          if (!open && eventDetails.reason === "escape-key" && state.mode !== "command") {
            eventDetails.cancel();
            dispatchCommandPalette({ _tag: "BackToCommand" });
            return;
          }
          if (
            !open &&
            eventDetails.reason === "escape-key" &&
            state.mode === "command" &&
            submenuEscapeRef.current?.()
          ) {
            eventDetails.cancel();
            return;
          }
          const closedBeforePopupMounted = !open && !isCommandPalettePopupMounted();
          setOpen(open);
          if (closedBeforePopupMounted) {
            requestAnimationFrame(() => {
              if (useCommandPaletteStore.getState().open || isCommandPalettePopupMounted()) return;
              const target = getCommandPaletteReturnFocus();
              if (target instanceof HTMLElement && target.isConnected) {
                target.focus();
              }
            });
          }
        }}
      >
        <div className="contents" inert={state.open}>
          {children}
        </div>
        {loaded || state.open ? (
          <CommandPaletteDialog
            mode={state.mode}
            session={state.session}
            openIntent={state.openIntent}
            setOpen={setOpen}
            openChildSearch={openChildSearch}
            initialContext={state.restoredSearch}
            submenuEscapeRef={submenuEscapeRef}
            onUnavailable={() => setOpen(false)}
          />
        ) : null}
      </CommandDialog>
    </ComposerHandleContext>
  );
}
