import { msg, T, useMessages } from "gt-react";
import { ChevronDownIcon, PaperclipIcon } from "lucide-react";
import { useState } from "react";

import { Button } from "../ui/button";
import type { ChatScrollPill as ChatScrollPillKind } from "./chatScrollView";

export function WorkspaceFileDropOverlay() {
  return (
    <div
      className="pointer-events-none absolute inset-2 z-40 flex items-center justify-center rounded-2xl border-2 border-dashed border-primary/60 bg-primary/[0.035]"
      data-chat-workspace-drop-overlay="true"
    >
      <div
        role="status"
        data-matter-drop-label=""
        className="flex items-center gap-2 rounded-full border border-primary/25 bg-background/95 px-4 py-2.5 text-sm font-medium text-foreground shadow-lg"
      >
        <PaperclipIcon
          className="size-4 text-primary"
          aria-hidden="true"
          data-matter-drop-glyph=""
        />
        <T>Drop files to attach</T>
      </div>
    </div>
  );
}

const PILL_LABELS = {
  input: msg("Needs your input"),
  new: msg("New message"),
  working: msg("Working"),
  latest: msg("Jump to latest"),
} as const;

/**
 * Sits `bottom` pixels up, clear of the composer and its attached banners. The label says what
 * waits at the end of the chat.
 */
export function ChatScrollPill(props: {
  readonly bottom: number;
  readonly pill: ChatScrollPillKind;
  readonly onClick: () => void;
}) {
  const m = useMessages();
  const [focused, setFocused] = useState(false);
  // A pointer never focuses the button. Under keyboard focus it stays until focus moves on.
  const shown = props.pill ?? (focused ? "latest" : null);
  return (
    <>
      <span role="status" className="sr-only">
        {props.pill && m(PILL_LABELS[props.pill])}
      </span>
      {shown === null ? null : (
        <div
          className="chat-scroll-to-bottom pointer-events-none absolute z-30 flex justify-center py-1.5"
          style={{ bottom: props.bottom }}
        >
          <Button
            data-scroll-to-end="true"
            onPointerDown={(event) => event.preventDefault()}
            onClick={props.onClick}
            onFocus={() => setFocused(true)}
            onBlur={() => setFocused(false)}
            className="pointer-events-auto"
            size="xs"
            variant="glass"
          >
            <ChevronDownIcon className="size-3.5" />
            {m(PILL_LABELS[shown])}
          </Button>
        </div>
      )}
    </>
  );
}
