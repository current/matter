import type { EnvironmentId, ThreadId } from "@t3tools/contracts/baseSchemas";
import type * as Atom from "effect/reactivity/Atom";
import { createContext, use, type ComponentRef } from "react";
import type { View } from "react-native";

import type { FilePreviewSource } from "../../../../components/ui/FilePreviewModal.types";
import type { PendingThreadRequestFocus } from "../../../threads/threadRequestFocus";
import type { DuoStage } from "./bot/duoStage";
import type { ChatSlide } from "./chatSlide";
import type { MessageReactions } from "./useMessageReactions";
import type { ChatTurnEntry } from "./chatTranscriptRows";
import type {
  NativeMarkdownTextStyle,
  SelectableMarkdownTextProps,
} from "../../../../native/SelectableMarkdownText.types";

export interface ChatColumn {
  /** The readable column's width: the screen less its margins, capped on wide screens. */
  readonly width: number;
  /** How far a reply's wide table scrolls past the column on each side: to the page's edges. */
  readonly tableBleed: number;
}

/** What every transcript row shares. Stable while text streams, so rows never re-render for it. */
export interface ChatTranscriptValue {
  readonly environmentId: EnvironmentId;
  readonly threadId: ThreadId;
  readonly margin: number;
  /**
   * On the flat Duo's stage, the column beside the open sidebar, whichever way the sidebar stands:
   * what a row decides by, so a fold renders none of them again. The views it sizes read
   * `ChatColumnContext`.
   */
  readonly stageColumn: ChatColumn;
  readonly slide: ChatSlide | null;
  readonly stage: DuoStage | null;
  readonly markdownStyle: NativeMarkdownTextStyle;
  readonly links: Pick<
    SelectableMarkdownTextProps,
    "onLinkPress" | "onImagePress" | "linkCustomization" | "resolveImageSource" | "fileEmbedLabel"
  >;
  readonly canReply: boolean;
  readonly pdfBotId: string | null;
  readonly reactions: MessageReactions | null;
  readonly canAnswer: boolean;
  readonly discussionId: string | null;
  /** The thread's agent by name ("Claude"), for a steer's "Seen by" receipt. */
  readonly agentName: string | null;
  /** The chat's folder, so work rows can show the files they touch relative to it. */
  readonly workspaceRoot: string | null;
  readonly onPreview: (source: FilePreviewSource) => void;
  readonly onToggleGroup: (key: string, open: boolean) => void;
  /**
   * Scrolls a row that just opened to the top of the transcript, so its start is in view;
   * `onlyIfAbove` leaves it alone unless its start is above the visible top.
   */
  readonly onReveal: (row: ComponentRef<typeof View>, onlyIfAbove?: boolean) => void;
  /**
   * Hide Work Details: a reply's tap opened this group above it, out of view at the transcript's
   * end, so its header brings itself into view once it mounts (`takeReveal`).
   */
  readonly requestReveal: (groupKey: string) => void;
  readonly takeReveal: (groupKey: string) => boolean;
  /** Opens a message on a sheet where its text can be selected. */
  readonly onSelectText: (selection: ChatTextSelection) => void;
  /** Pending approval/question request highlighted when opened from Voice Mode. */
  readonly highlightedRequest?: PendingThreadRequestFocus | null;
  /** Rows a chat outside the thread store reads (Aside's); null for a thread's own. */
  readonly externalEntries: Atom.Atom<ReadonlyArray<ChatTurnEntry>> | null;
}

/** A message whose text is being selected. */
export interface ChatTextSelection {
  readonly text: string;
  /** A reply's markdown, drawn as the transcript draws it; otherwise the bubble's plain text. */
  readonly markdown: boolean;
}

export const ChatTranscriptContext = createContext<ChatTranscriptValue | null>(null);

/**
 * The column the rows lay out in, apart from what they share: the flat Duo's sidebar changes it on
 * every fold, and each reader renders again before the slide can start.
 */
export const ChatColumnContext = createContext<ChatColumn>({ width: 0, tableBleed: 0 });

/** With work details hidden, the live turn's steps, which a tap on its status line unfolds. */
export interface ChatLiveWorkToggle {
  readonly open: boolean;
  readonly onToggle: () => void;
}

/** A message is on its way, so what the last failure offers is behind the reader. */
export const ChatSendingContext = createContext(false);

export const ChatLiveWorkContext = createContext<ChatLiveWorkToggle | null>(null);

export function useChatTranscript(): ChatTranscriptValue {
  const value = use(ChatTranscriptContext);
  if (value === null) throw new Error("A chat row rendered outside its transcript");
  return value;
}
