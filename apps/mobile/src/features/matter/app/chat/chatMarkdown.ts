import { useNavigation } from "@react-navigation/native";
import type { ScopedThreadRef } from "@t3tools/contracts/environment";
import { hostPreviewMimeTypeFromExtension } from "@t3tools/shared/filePreview";
import { parseThreadLinkHref } from "@t3tools/shared/threadLinks";

import type { FilePreviewSource } from "../../../../components/ui/FilePreviewModal.types";
import { resolveNativeMarkdownTypography } from "../../../../lib/appearancePreferences";
import { markdownFileEmbedLabel, resolveMarkdownMediaPreview } from "../../../../lib/markdownMedia";
import { resolveMarkdownLinkPresentation } from "../../../../lib/markdownLinks";
import {
  themeColorContrastRatio,
  themeColorWithAlpha,
  themeColorWithContrast,
} from "../../../../lib/mobileTheme";
import { tryOpenExternalUrl } from "../../../../lib/openExternalUrl";
// oxlint-disable-next-line t3code/no-mobile-uniwind-theme-escape-hatches -- the native markdown view takes resolved colors, as in ThreadFeed
import { useUniwindTheme } from "../../../../lib/useUniwindTheme";
import type {
  NativeMarkdownTextStyle,
  SelectableMarkdownTextProps,
} from "../../../../native/SelectableMarkdownText.types";
import { enrichedThreadLinkCustomization } from "../../../../native/useEnrichedLinkVariants";
import { useMarkdownImageSource } from "../../../../native/useMarkdownImageSource";
import { fileRoutePathSegments, resolveFileLinkPath } from "../../../files/filePath";
import { useAppearancePreferences } from "../../../settings/appearance/AppearancePreferencesProvider";
import {
  asideAnswerFilePreview,
  asideAnswerImageSource,
  isAsideAnswerFile,
} from "../aside/asideAnswerFiles";
import { useOpenLinkedChat } from "../navigation/useOpenChat";
import { errorHaptic, selectionHaptic } from "../ui/haptics";
import { useInterfaceFontFamilies } from "../ui/interfaceFontStore";
import { useChatGround } from "./chatColors";
import { CHAT_PROSE } from "./chatSpacing";

/** Whether a reply holds a GFM table: a delimiter row such as `| --- | :-: |`. */
export function hasMarkdownTable(markdown: string): boolean {
  return (
    markdown.includes("|") &&
    /^[ \t>]*\|?[ \t]*:?-+:?[ \t]*(?:\|[ \t]*:?-+:?[ \t]*)+\|?[ \t]*$/m.test(markdown)
  );
}

/** An agent's reply in the chat's own rhythm (`CHAT_PROSE`), at the reader's chosen size. */
export function chatProseStyle(
  style: NativeMarkdownTextStyle,
  scale: number,
  fontScale: number,
  headingFontFamily: string,
): NativeMarkdownTextStyle {
  // The gaps grow with the reader's text size, up to a point: past it they would only cost lines.
  const room = (points: number) => Math.round(points * Math.min(Math.max(fontScale, 1), 1.6));
  return {
    ...style,
    fontSize: Math.round(CHAT_PROSE.fontSize * scale),
    lineHeight: Math.round(CHAT_PROSE.lineHeight * scale),
    headingFontFamily,
    headingFontSizes: CHAT_PROSE.headingSizes.map((size) => Math.round(size * scale)),
    prose: {
      paragraph: room(CHAT_PROSE.paragraph),
      headingAbove: room(CHAT_PROSE.headingAbove),
      headingBelow: room(CHAT_PROSE.headingBelow),
      listItem: room(CHAT_PROSE.listItem),
      bullet: CHAT_PROSE.bullet,
      bulletGap: CHAT_PROSE.bulletGap,
      blockAbove: CHAT_PROSE.blockAbove,
      blockBelow: room(CHAT_PROSE.blockBelow),
      rowFill: themeColorWithAlpha(style.color, 0.05),
    },
  };
}

/** Takes back the space over a heading that opens a reply: nothing above it to stand clear of. */
export const proseOpeningInset = (markdown: string, style: NativeMarkdownTextStyle): number =>
  style.prose && /^\s*#{1,6}\s/.test(markdown) ? -style.prose.headingAbove : 0;

/**
 * Message text in the theme's markdown colors, at the reader's chosen size. The theme tunes them
 * for its canvas; on the chat's ground, or the `bubble` the text sits in, links keep their contrast
 * and rules keep their weight.
 */
export function useChatMarkdownStyle(bubble?: string): NativeMarkdownTextStyle {
  const { appearance, monoFontFamily } = useAppearancePreferences();
  const fontFamilies = useInterfaceFontFamilies();
  const typography = resolveNativeMarkdownTypography(appearance.baseFontSize);
  const theme = useUniwindTheme();
  const { hex: ground, card } = useChatGround();
  const canvas = theme["--color-thread-canvas"];
  // A theme whose code is drawn in the ground's own colour (white on a white page) gets the cards'.
  const code = theme["--color-md-code-bg"];
  const codeFill = code.toUpperCase() === ground ? card : code;
  const onGround = (color: string) =>
    themeColorWithContrast(color, ground, themeColorContrastRatio(color, canvas));
  return {
    color: theme["--color-md-body"],
    strongColor: theme["--color-md-strong"],
    mutedColor: theme["--color-md-body"],
    linkColor: themeColorWithContrast(theme["--color-md-link"], [bubble ?? ground, canvas]),
    inlineCodeColor: theme["--color-foreground-secondary"],
    codeColor: theme["--color-md-code-text"],
    codeBackgroundColor: codeFill,
    codeBlockBackgroundColor: codeFill,
    fileTextColor: theme["--color-md-code-text"],
    quoteMarkerColor: onGround(theme["--color-md-blockquote-border"]),
    dividerColor: onGround(theme["--color-md-hr"]),
    fontSize: typography.fontSize,
    lineHeight: typography.lineHeight,
    headingFontSizes: typography.headingFontSizes,
    fontFamily: fontFamilies.regular,
    headingFontFamily: fontFamilies.bold,
    boldFontFamily: fontFamilies.bold,
    monoFontFamily,
  };
}

type ChatLinkHandlers = Pick<
  SelectableMarkdownTextProps,
  "onLinkPress" | "onImagePress" | "linkCustomization" | "resolveImageSource" | "fileEmbedLabel"
>;

/**
 * Where a link in a message goes: another chat opens as a chat, media and files open in the
 * system viewer, web links in Safari. Files with a line open the file page when it is mounted.
 */
export function useChatLinkHandlers(input: {
  readonly thread: ScopedThreadRef;
  readonly workspaceRoot: string | null;
  readonly onPreview: (source: FilePreviewSource) => void;
}): ChatLinkHandlers {
  const openLinked = useOpenLinkedChat();
  const navigation = useNavigation();
  const { thread, workspaceRoot, onPreview } = input;
  const mediaInput = {
    environmentId: thread.environmentId,
    threadId: thread.threadId,
    workspaceRoot,
  };
  const resolveThreadImage = useMarkdownImageSource({
    environmentId: thread.environmentId,
    threadId: thread.threadId,
    workspaceRoot,
  });
  const resolveImageSource: ChatLinkHandlers["resolveImageSource"] = (image) =>
    isAsideAnswerFile(image.href)
      ? asideAnswerImageSource(thread.environmentId, image.href)
      : resolveThreadImage(image);

  const open = (href: string, imageEmbed: boolean) => {
    if (isAsideAnswerFile(href)) {
      selectionHaptic();
      void asideAnswerFilePreview(thread.environmentId, href).then(onPreview, errorHaptic);
      return;
    }
    const linked = parseThreadLinkHref(href);
    if (linked) {
      selectionHaptic();
      openLinked({
        environmentId: String(linked.environmentId ?? thread.environmentId),
        threadId: String(linked.threadId),
      });
      return;
    }
    const filePage = navigation.getState()?.routeNames.includes("ThreadFile") === true;
    const media = resolveMarkdownMediaPreview(href, { ...mediaInput, imageEmbed });
    // The machine previews media and documents; a workspace text file (notes.md, a source file
    // linked without a line) has no preview there, so the file page reads it.
    const name = media && media.kind === "file" ? (media.source.name ?? "") : "";
    const unpreviewable =
      media?.kind === "file" &&
      hostPreviewMimeTypeFromExtension(name.slice(name.lastIndexOf("."))) === null;
    if (media && media.kind !== "video" && !(unpreviewable && filePage)) {
      selectionHaptic();
      onPreview(media.source);
      return;
    }
    const presentation = resolveMarkdownLinkPresentation(href);
    if (presentation.kind === "file") {
      const path = resolveFileLinkPath(workspaceRoot, presentation.path);
      if (path === null) return;
      selectionHaptic();
      if (filePage) {
        navigation.navigate(
          ...([
            "ThreadFile",
            {
              environmentId: String(thread.environmentId),
              threadId: String(thread.threadId),
              path: fileRoutePathSegments(path),
              ...(presentation.line ? { line: String(presentation.line) } : {}),
            },
          ] as never),
        );
        return;
      }
      onPreview({
        kind: "document",
        name: path.slice(path.lastIndexOf("/") + 1),
        mimeType: "text/plain",
        environmentId: thread.environmentId,
        resource: { _tag: "media-file", threadId: thread.threadId, path },
      });
      return;
    }
    if (presentation.href) void tryOpenExternalUrl(presentation.href, "markdown-link");
  };

  return {
    onLinkPress: (href) => open(href, false),
    onImagePress: (href) => open(href, true),
    linkCustomization: enrichedThreadLinkCustomization,
    resolveImageSource,
    fileEmbedLabel: (href, standalone) => markdownFileEmbedLabel(href, mediaInput, standalone),
  };
}
