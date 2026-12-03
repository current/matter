import { useNavigation } from "@react-navigation/native";
import type { ScopedThreadRef } from "@t3tools/contracts";
import { parseThreadLinkHref } from "@t3tools/shared/threadLinks";
import { useColorScheme } from "react-native";

import type { FilePreviewSource } from "../../../../components/ui/FilePreviewModal.types";
import { resolveNativeMarkdownTypography } from "../../../../lib/appearancePreferences";
import { markdownFileEmbedLabel, resolveMarkdownMediaPreview } from "../../../../lib/markdownMedia";
import { resolveMarkdownLinkPresentation } from "../../../../lib/markdownLinks";
import { themeColorContrastRatio, themeColorWithContrast } from "../../../../lib/mobileTheme";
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
import { useMatterRootNavigation } from "../navigation/matterRoutes";
import { selectionHaptic } from "../ui/haptics";
import { CHAT_GROUND_HEX } from "./chatColors";

/**
 * Message text in the theme's markdown colors, at the reader's chosen size. The theme tunes them
 * for its canvas; on the chat's ground links keep their contrast and rules keep their weight.
 */
export function useChatMarkdownStyle(): NativeMarkdownTextStyle {
  const { appearance, fontFamilies, monoFontFamily } = useAppearancePreferences();
  const typography = resolveNativeMarkdownTypography(appearance.baseFontSize);
  const theme = useUniwindTheme();
  const ground = CHAT_GROUND_HEX[useColorScheme() === "dark" ? "dark" : "light"];
  const canvas = theme["--color-thread-canvas"];
  const onGround = (color: string) =>
    themeColorWithContrast(color, ground, themeColorContrastRatio(color, canvas));
  return {
    color: theme["--color-md-body"],
    strongColor: theme["--color-md-strong"],
    mutedColor: theme["--color-md-body"],
    linkColor: themeColorWithContrast(theme["--color-md-link"], [ground, canvas]),
    inlineCodeColor: theme["--color-foreground-secondary"],
    codeColor: theme["--color-md-code-text"],
    codeBackgroundColor: theme["--color-md-code-bg"],
    codeBlockBackgroundColor: theme["--color-md-code-bg"],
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
  const root = useMatterRootNavigation();
  const navigation = useNavigation();
  const { thread, workspaceRoot, onPreview } = input;
  const mediaInput = {
    environmentId: thread.environmentId,
    threadId: thread.threadId,
    workspaceRoot,
  };
  const resolveImageSource = useMarkdownImageSource({
    environmentId: thread.environmentId,
    threadId: thread.threadId,
    workspaceRoot,
  });

  const open = (href: string, imageEmbed: boolean) => {
    const linked = parseThreadLinkHref(href);
    if (linked) {
      selectionHaptic();
      root.navigate("Chat", {
        environmentId: String(linked.environmentId ?? thread.environmentId),
        threadId: String(linked.threadId),
      });
      return;
    }
    const media = resolveMarkdownMediaPreview(href, { ...mediaInput, imageEmbed });
    if (media && media.kind !== "video") {
      selectionHaptic();
      onPreview(media.source);
      return;
    }
    const presentation = resolveMarkdownLinkPresentation(href);
    if (presentation.kind === "file") {
      const path = resolveFileLinkPath(workspaceRoot, presentation.path);
      if (path === null) return;
      selectionHaptic();
      if (navigation.getState()?.routeNames.includes("ThreadFile")) {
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
