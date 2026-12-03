import type { EnvironmentId, ThreadId } from "@t3tools/contracts";
import { createContext, use } from "react";

import type { FilePreviewSource } from "../../../../components/ui/FilePreviewModal.types";
import type {
  NativeMarkdownTextStyle,
  SelectableMarkdownTextProps,
} from "../../../../native/SelectableMarkdownText.types";

/** What every transcript row shares. Stable while text streams, so rows never re-render for it. */
export interface ChatTranscriptValue {
  readonly environmentId: EnvironmentId;
  readonly threadId: ThreadId;
  readonly margin: number;
  /** The readable column's width: the screen less its margins, capped on wide screens. */
  readonly columnWidth: number;
  readonly markdownStyle: NativeMarkdownTextStyle;
  readonly links: Pick<
    SelectableMarkdownTextProps,
    "onLinkPress" | "onImagePress" | "linkCustomization" | "resolveImageSource" | "fileEmbedLabel"
  >;
  readonly canReply: boolean;
  /** The chat's folder, so work rows can show the files they touch relative to it. */
  readonly workspaceRoot: string | null;
  readonly onPreview: (source: FilePreviewSource) => void;
  readonly onToggleGroup: (key: string, open: boolean) => void;
  /** When each work group last opened in view, so its steps grow in then and only then. */
  readonly workOpenedAtMs: ReadonlyMap<string, number>;
  /** Rows that came in at the end while the chat showed; they grow in however old they are. */
  readonly arrived: ReadonlySet<string>;
  /** Opens a message on a sheet where its text can be selected. */
  readonly onSelectText: (selection: ChatTextSelection) => void;
}

/** A message whose text is being selected. */
export interface ChatTextSelection {
  readonly text: string;
  /** A reply's markdown, drawn as the transcript draws it; otherwise the bubble's plain text. */
  readonly markdown: boolean;
}

export const ChatTranscriptContext = createContext<ChatTranscriptValue | null>(null);

export function useChatTranscript(): ChatTranscriptValue {
  const value = use(ChatTranscriptContext);
  if (value === null) throw new Error("A chat row rendered outside its transcript");
  return value;
}
