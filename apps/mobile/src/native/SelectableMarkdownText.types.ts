import type { AppLinkContext } from "@t3tools/client-runtime/app-links";

export interface NativeMarkdownTextStyle {
  readonly selectionColor?: string;
  readonly selectionHandleColor?: string;
  readonly color: string;
  readonly strongColor: string;
  readonly mutedColor: string;
  readonly linkColor: string;
  readonly inlineCodeColor: string;
  readonly codeColor: string;
  readonly codeBackgroundColor: string;
  readonly codeBlockBackgroundColor: string;
  readonly fileTextColor: string;
  readonly quoteMarkerColor: string;
  readonly dividerColor: string;
  readonly contextChipBorderColor?: string;
  readonly fontSize: number;
  readonly lineHeight: number;
  readonly fontFamily: string;
  readonly headingFontFamily: string;
  readonly boldFontFamily: string;
  /** "normal" draws `boldFontFamily` as it is, where bold would step a semibold face up. */
  readonly boldFontWeight?: "normal";
  readonly monoFontFamily: string;
  readonly headingFontSizes?: ReadonlyArray<number>;
  /**
   * A chat reply's rhythm in points, with semibold headings and tables of plain rows with no box
   * around them. Unset keeps the app-wide style.
   */
  readonly prose?: {
    readonly paragraph: number;
    readonly headingAbove: number;
    readonly headingBelow: number;
    readonly listItem: number;
    readonly bullet: number;
    readonly bulletGap: number;
    readonly blockAbove: number;
    readonly blockBelow: number;
    readonly rowFill: string;
  };
  /** How far a table wider than the text may scroll past it on each side, into the margins. */
  readonly tableBleed?: number;
  /** The widest a link chip may draw before it truncates; the text's own width when unset. */
  readonly pillMaxWidth?: number;
  /** A list's dot, its centre's distance from the text's edge, and the gap to the words and between items. */
  readonly listBullet?: {
    readonly size: number;
    readonly color: string;
    readonly inset: number;
    readonly gap: number;
    readonly itemGap: number;
  };
}

export interface SelectableMarkdownSkill {
  readonly name: string;
  readonly displayName?: string | null;
  readonly path?: string;
}

export interface SelectableMarkdownModel {
  readonly source: string;
  readonly label: string;
  readonly providerLabel: string;
  readonly driver: string;
  readonly iconUrl?: string | undefined;
}

export interface MarkdownImageRequest {
  readonly href: string;
  readonly alt: string | null;
  readonly title: string | null;
}

/** Host apps resolve workspace-relative images. Return null to retain Enriched's native media rendering. */
export type MarkdownImageRenderer = (image: MarkdownImageRequest) => import("react").ReactNode;

export type MarkdownImageSourceResolver = (
  image: MarkdownImageRequest,
) =>
  | { uri: string; headers?: Record<string, string> }
  | null
  | Promise<{ uri: string; headers?: Record<string, string> } | null>;

export interface MarkdownFileContextMenuAction {
  readonly id: string;
  readonly title: string;
  readonly disabled?: boolean;
}

export interface MarkdownFileContextMenu {
  readonly title?: string;
  readonly actions: ReadonlyArray<MarkdownFileContextMenuAction>;
}

export interface MarkdownLinkCustomization {
  readonly iconTintColor?: string;
  readonly color?: string;
  readonly label?: string;
  readonly icon?: import("react-native").ImageSourcePropType;
  readonly chip?: { readonly accent?: string; readonly tintsIcon: boolean };
}

export interface SelectableMarkdownTextProps {
  readonly markdown: string;
  readonly userMessage?: boolean;
  readonly textStyle: NativeMarkdownTextStyle;
  readonly skills?: ReadonlyArray<SelectableMarkdownSkill>;
  readonly models?: ReadonlyArray<SelectableMarkdownModel>;
  readonly preserveSoftBreaks?: boolean;
  readonly onLinkPress?: (href: string) => void;
  readonly onCiteText?: (text: string) => void;
  readonly onCopyThought?: () => void;
  /** Adds Read from here to the selection menu; `start` is where it starts in its block. */
  readonly onReadFromSelection?: (selection: {
    readonly text: string;
    readonly start: number;
  }) => void;
  readonly fileContextMenu?: (href: string) => MarkdownFileContextMenu | undefined;
  readonly onFileContextMenuAction?: (href: string, actionId: string) => void;
  readonly linkCustomization?: (href: string) => MarkdownLinkCustomization | undefined;
  readonly contextClipboardFragment?: string;
  readonly renderImage?: MarkdownImageRenderer;
  readonly fileEmbedLabel?: (href: string, standalone: boolean) => string | null;
  readonly localFileLinks?: boolean;
  readonly appLinkContext?: AppLinkContext;
  /** The host's `windowsDrivePaths` capability; `false` leaves inline `C:\x` as code. */
  readonly windowsDrivePaths?: boolean;
  readonly resolveImageSource?: MarkdownImageSourceResolver;
  readonly onImagePress?: (href: string) => void;
  /**
   * Makes task checkboxes tappable. The renderer ticks the box itself; `index` counts checkboxes
   * in document order and `checked` is the new state.
   */
  readonly onTaskListItemPress?: (event: {
    readonly index: number;
    readonly checked: boolean;
    readonly text: string;
  }) => void;
  /** A tap on plain text; links, images, checkboxes, and table cells keep their taps. */
  readonly onTextPress?: (event: import("react-native-enriched-markdown").TextPressEvent) => void;
  /** `false` leaves touch and hold on a quote, table or code block to the menu around the message. */
  readonly blockMenus?: boolean;
  /** Ranges of the text the view shows, painted behind it; see `onRenderedTextChange`. */
  readonly highlights?: ReadonlyArray<import("react-native-enriched-markdown").TextHighlight>;
  readonly onRenderedTextChange?: (
    event: import("react-native-enriched-markdown").RenderedTextChangeEvent,
  ) => void;
  readonly onHighlightLayout?: (
    event: import("react-native-enriched-markdown").HighlightLayoutEvent,
  ) => void;
  readonly marginTop?: number;
  readonly marginBottom?: number;
  readonly writingDirection?: "ltr" | "rtl";
  readonly textAlign?: "left" | "right";
}
