import { NavigationContext } from "@react-navigation/native";
import type {
  NativeStackHeaderItem,
  NativeStackHeaderItemMenu,
} from "@react-navigation/native-stack";
import { useGT } from "gt-react-native";
import {
  isValidElement,
  use,
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useSyncExternalStore,
  type ReactElement,
  type ReactNode,
} from "react";
import { PlatformColor, StyleSheet, Text, View } from "react-native";
import { KeyboardController, useKeyboardState } from "react-native-keyboard-controller";
import Animated, { useAnimatedStyle, type SharedValue } from "react-native-reanimated";
import { useComposerHidesKeyboard } from "../features/matter/app/ui/useSoftwareKeyboard";
import { isDuoDevice } from "../lib/device-type";
import { deriveSharedTopBand } from "../lib/reserved-regions";
import { useMobileNavigationTheme } from "../lib/useMobileNavigationTheme";
import { useDeviceType, useNativeLayoutMetrics } from "./native-layout-metrics";
import type { ScreenOptions } from "./StackHeader";
import { HeaderItemsWidthContext } from "./header-items-width";
import {
  BarAnchoredLeadingContext,
  BarAvailableWidthContext,
  BarSlideContext,
  ShellBarItemsContext,
  type KeyboardRailItem,
} from "./header-shell-items";
import {
  SearchBar,
  Stack,
  type HeaderBarButtonMailSearchToolbarItem,
  type SearchBarCommands,
  type StackHeaderConfigProps,
  type StackHeaderMinimizationBehaviorIOS,
  type StackHeaderMenuElementIOS,
  type StackHeaderMenuIOS,
  type HeaderBarButtonItemWithMenu,
  type HeaderBarButtonSearchBarPlacementItem,
} from "react-native-screens";

// UIKit's bar margins, and the width of a glass bar button.
const BAR_MARGINS = 32;
const BAR_BUTTON_WIDTH = 44;
/** What UIKit keeps free between its own title and the buttons on either side. */
const BAR_TITLE_GAP = 12;
/** What a capsule of several buttons takes over the buttons and gaps in it. */
const BAR_CAPSULE_PADDING = 6;
// Clearance between adjacent trailing buttons and between trailing controls and Duo's status block.
const BAR_ITEM_GAP = 8;
const STATUS_BAND_GAP = 14;
const NARROW_BAR_INSET = 4;
/** The bar keeps one height, so its title stops growing there, as UIKit's own does. */
const TITLE_TEXT_LIMIT = 1.2;
const BAR_TRAILING_RESERVE_ID = "bar-trailing-reserve";
const LABEL_COLOR = PlatformColor("label");
const SECONDARY_LABEL_COLOR = PlatformColor("secondaryLabel");

export interface ReservedTitleMaxWidthInput {
  readonly barWidth: number | null;
  readonly hasVerticalBar: boolean;
  readonly hasBackButton: boolean;
  readonly hasSearchButton: boolean;
  readonly leadingItemsWidth: number;
  readonly trailingItemsWidth: number;
  readonly trailingItemCount: number;
  readonly sharedTopBand: { readonly left: number; readonly right: number } | null;
}

/**
 * Maximum width of a custom `titleItem` inside the visible navigation bar so long titles ellipsize
 * before trailing bar items and Duo's top-right status block instead of bleeding behind them.
 */
export function resolveReservedTitleMaxWidth(
  input: ReservedTitleMaxWidthInput,
): number | undefined {
  if (input.barWidth === null || !Number.isFinite(input.barWidth)) return undefined;
  const statusOcclusion =
    input.sharedTopBand === null
      ? 0
      : input.sharedTopBand.left + input.sharedTopBand.right + STATUS_BAND_GAP;
  const horizontalLeading =
    (input.hasBackButton ? BAR_BUTTON_WIDTH : 0) +
    (input.hasVerticalBar ? 0 : input.leadingItemsWidth);
  const horizontalTrailing =
    (input.hasSearchButton ? BAR_BUTTON_WIDTH : 0) +
    (input.hasVerticalBar
      ? 0
      : input.trailingItemsWidth + Math.max(0, input.trailingItemCount - 1) * BAR_ITEM_GAP);
  return Math.max(
    0,
    Math.floor(
      input.barWidth - BAR_MARGINS - statusOcclusion - horizontalLeading - horizontalTrailing,
    ),
  );
}

/**
 * The inline title's words, which slide clear of the shell's fixed toggle as the sidebar opens. As
 * it closes they take only the room there is by then before the trailing items. Mounted anew for
 * each way (`key`), so the commit that turns it draws with that way's style, not the last one's.
 */
function BesideToggle(props: {
  readonly reserve: number;
  readonly open: boolean;
  /** The words' width once the bar rests. */
  readonly room: number;
  readonly edge: SharedValue<number>;
  readonly children: ReactNode;
}) {
  const { reserve, open, room, edge } = props;
  const kept = open ? 0 : reserve;
  const slide = useAnimatedStyle(() => ({
    maxWidth: open ? room : Math.max(0, room - Math.max(0, edge.get() - reserve)),
    transform: [{ translateX: Math.max(0, reserve - edge.get()) - kept }],
  }));
  return <Animated.View style={slide}>{props.children}</Animated.View>;
}

/** As wide as the bar has slid past the window's edge, so the items before it hold still. */
function TrailingHold(props: { readonly edge: SharedValue<number> }) {
  const { edge } = props;
  const width = useAnimatedStyle(() => ({ width: edge.get() }));
  return (
    <Animated.View
      pointerEvents="none"
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
      style={[{ height: 1 }, width]}
    />
  );
}

function measureHeaderItems(items: ReadonlyArray<HeaderItem>) {
  let width = 0;
  let count = 0;
  for (const item of items) {
    if (item.type === "spacer") {
      if (item.sizing === "fixed") width += item.width;
      continue;
    }
    // Keyboard dismiss rides the vertical bar, and the synthetic reserve is already subtracted from barWidth.
    if (item.id === "dismiss-keyboard" || item.id === BAR_TRAILING_RESERVE_ID) continue;
    width += BAR_BUTTON_WIDTH;
    count += 1;
  }
  return { width, count };
}

type HeaderItem = NonNullable<NonNullable<StackHeaderConfigProps["ios"]>["leadingItems"]>[number];
type ToolbarItem =
  | NativeStackHeaderItem
  | HeaderBarButtonMailSearchToolbarItem
  | HeaderBarButtonSearchBarPlacementItem;
type Options = ScreenOptions & {
  readonly unstable_navigationItemStyle?: "editor" | "navigator";
  readonly unstable_headerMinimizationBehavior?: StackHeaderMinimizationBehaviorIOS;
  readonly headerSubtitle?: string;
  readonly headerTitleMenu?: StackHeaderMenuIOS;
  readonly unstable_headerSubtitle?: string;
  readonly headerSubtitleStyle?: { color?: string; fontSize?: number; fontFamily?: string };
  /** Stands after an inline title, which gives way to it. UIKit's own title can't hold one. */
  readonly headerTitleMark?: { readonly element: ReactElement; readonly spoken: string };
  readonly unstable_headerCenterItems?: () => NativeStackHeaderItem[];
  readonly unstable_headerToolbarItems?: () => ToolbarItem[];
};

type MenuElementInput =
  | NativeStackHeaderItemMenu["menu"]["items"][number]
  | HeaderBarButtonItemWithMenu["menu"]["items"][number];
type MenuInput = { readonly title?: string; readonly items: readonly MenuElementInput[] };

function convertIcon(
  icon:
    | Extract<NativeStackHeaderItem, { type: "button" }>["icon"]
    | HeaderBarButtonItemWithMenu["icon"],
) {
  if (!icon) return undefined;
  if (icon.type === "image")
    return icon.tinted === false
      ? { type: "imageSource" as const, imageSource: icon.source }
      : { type: "templateSource" as const, templateSource: icon.source };
  return icon;
}

function convertMenu(menu: MenuInput, id: string): StackHeaderMenuIOS {
  const children = menu.items.flatMap<StackHeaderMenuElementIOS>((item, index) => {
    if ("hidden" in item && item.hidden) return [];
    const childId = `${id}:${index}`;
    if (item.type === "submenu") {
      return [
        {
          ...convertMenu({ items: item.items }, childId),
          title: "label" in item ? item.label : item.title,
          icon: convertIcon(item.icon),
          displayInline:
            "inline" in item
              ? item.inline
              : "displayInline" in item
                ? item.displayInline
                : undefined,
        },
      ];
    }
    return [
      {
        id: childId,
        type: "menuItem" as const,
        itemType: "action" as const,
        title: "label" in item ? item.label : item.title,
        icon: convertIcon(item.icon),
        onPress: item.disabled ? undefined : item.onPress,
        keepsMenuPresented: item.keepsMenuPresented,
        disabled: item.disabled,
        destructive: item.destructive,
        subtitle:
          ("subtitle" in item ? item.subtitle : undefined) ??
          ("description" in item ? item.description : undefined),
        state: item.state,
      },
    ];
  });
  return { id, type: "menu", title: menu.title, children };
}

function convertItems(items: NativeStackHeaderItem[], prefix: string): HeaderItem[] {
  return items.map((item, index): HeaderItem => {
    const id =
      item.type === "spacing" ? `${prefix}:${index}` : (item.identifier ?? `${prefix}:${index}`);
    switch (item.type) {
      case "spacing":
        return "flexible" in item && item.flexible === true
          ? { type: "spacer", id, sizing: "flexible" }
          : { type: "spacer", id, sizing: "fixed", width: item.spacing };
      case "custom":
        return {
          type: "item",
          id,
          render: () => item.element,
          hidesSharedBackground: item.hidesSharedBackground,
        };
      case "menu":
        return {
          type: "item",
          id,
          identifier: item.identifier,
          title: item.label || item.accessibilityLabel || undefined,
          axisBehavior: item.axisBehavior,
          icon: convertIcon(item.icon),
          menu: item.disabled ? undefined : convertMenu(item.menu, `${id}:menu`),
          disabled: item.disabled,
          variant: item.variant,
          tintColor: item.tintColor,
          hidesSharedBackground: item.hidesSharedBackground,
        };
      case "button":
        return {
          type: "item",
          id,
          identifier: item.identifier,
          title: item.label || item.accessibilityLabel || undefined,
          axisBehavior: item.axisBehavior,
          icon: convertIcon(item.icon),
          onPress: item.disabled ? undefined : item.onPress,
          disabled: item.disabled,
          visibilityPriority:
            item.visibilityPriority === "default" ? "standard" : item.visibilityPriority,
          variant: item.variant,
          tintColor: item.tintColor,
          hidesSharedBackground: item.hidesSharedBackground,
        };
    }
  });
}

function useHeaderFocused(): boolean {
  const navigation = use(NavigationContext);
  return useSyncExternalStore(
    (onStoreChange) => {
      if (!navigation) return () => {};
      const unsubFocus = navigation.addListener("focus", onStoreChange);
      const unsubBlur = navigation.addListener("blur", onStoreChange);
      return () => {
        unsubFocus();
        unsubBlur();
      };
    },
    () => navigation?.isFocused() ?? true,
  );
}

export function V5StackHeader(props: {
  readonly options: Options;
  readonly canGoBack: boolean;
  /** The page under this one shows no title, so UIKit has no words for the back button. */
  readonly backUntitled?: boolean;
  /** Workspace split columns share the vertical bar with the workspace tab bar. */
  readonly column?: "primary" | "detail";
  /** UIKit morphs search items that share an identifier between bars as columns change. */
  readonly searchIdentifier?: string;
}) {
  const { options } = props;
  const gt = useGT();
  const theme = useMobileNavigationTheme();
  const nativeMetrics = useNativeLayoutMetrics();
  const deviceType = useDeviceType();
  const keyboardVisible = useKeyboardState((state) => state.isVisible);
  const ownerId = useId();
  const focused = useHeaderFocused();
  const searchRef = useRef<SearchBarCommands>(null);
  const itemProps = { tintColor: options.headerTintColor, canGoBack: props.canGoBack };
  const card = (options.presentation ?? "card") === "card";
  const shell = card ? use(ShellBarItemsContext) : null;
  const backHidden = options.headerBackVisible === false;
  const leading = convertItems(
    [
      ...(props.canGoBack ? [] : (shell?.leading ?? [])),
      ...(options.unstable_headerLeftItems?.(itemProps) ?? []),
    ],
    "leading",
  );
  // UIKit lays trailing items out from the far end, so what holds them comes first. It is a blank view:
  // iOS 26 draws a fixed space as the standard gap between glass groups, whatever its width.
  const anchoredLeading = card ? use(BarAnchoredLeadingContext) : 0;
  const barSlide = card ? use(BarSlideContext) : null;
  const barAvailableWidth = card ? use(BarAvailableWidthContext) : null;
  const rawTrailing: NativeStackHeaderItem[] = [
    ...(barSlide?.sliding
      ? [
          {
            type: "custom" as const,
            identifier: BAR_TRAILING_RESERVE_ID,
            hidesSharedBackground: true,
            element: <TrailingHold edge={barSlide.edge} />,
          },
        ]
      : []),
    ...(options.unstable_headerCenterItems?.() ?? []),
    ...(options.unstable_headerRightItems?.(itemProps) ?? []),
  ];
  const composerHidesKeyboard = useComposerHidesKeyboard();
  const wantsVerticalDismiss =
    keyboardVisible &&
    nativeMetrics !== null &&
    nativeMetrics.verticalBarEdge !== "none" &&
    (props.column !== "primary" || nativeMetrics.horizontalSizeClass === "compact");
  const setKeyboardRail = shell?.setKeyboardRail;
  const usesShellKeyboardRail = wantsVerticalDismiss && setKeyboardRail !== undefined;
  const railTrailing = usesShellKeyboardRail
    ? rawTrailing.filter(
        (item): item is KeyboardRailItem => item.type === "button" || item.type === "menu",
      )
    : [];
  const trailing = convertItems(
    usesShellKeyboardRail
      ? rawTrailing.filter((item) => item.type !== "button" && item.type !== "menu")
      : rawTrailing,
    "trailing",
  );
  const toolbar = [...(options.unstable_headerToolbarItems?.() ?? []), ...(shell?.toolbar ?? [])];
  const mailSearch = toolbar.find(
    (item): item is HeaderBarButtonMailSearchToolbarItem => item.type === "mailSearchToolbar",
  );
  const bottomSearch = Boolean(mailSearch) && deviceType !== "pad";
  // A vertical bar keeps fixed spaces at full length and separates items itself.
  const spacesSearch = bottomSearch && (nativeMetrics?.verticalBarEdge ?? "none") === "none";
  const bottom = toolbar.flatMap<HeaderItem>((item, index) => {
    if (item.type === "mailSearchToolbar") return [];
    if (item.type === "searchBarPlacement")
      return [
        {
          type: "item",
          id: `toolbar-search:${index}`,
          searchBarPlacement: true,
          ...(props.searchIdentifier ? { identifier: props.searchIdentifier } : {}),
        },
      ];
    return convertItems([item], `toolbar:${index}`);
  });
  if (mailSearch) {
    if (mailSearch.filterMenu)
      bottom.push({
        type: "item",
        id: mailSearch.filterButtonId ?? "filter",
        icon: {
          type: "sfSymbol",
          name: mailSearch.filterSystemImageName ?? "line.3.horizontal.decrease",
        },
        menu: convertMenu(mailSearch.filterMenu, "filter-menu"),
      });
    if (bottomSearch) {
      if (spacesSearch && bottom.length)
        bottom.push({ type: "spacer", id: "before-search", sizing: "fixed", width: 8 });
      bottom.push({
        type: "item",
        id: "home-search",
        searchBarPlacement: true,
        ...(props.searchIdentifier ? { identifier: props.searchIdentifier } : {}),
      });
      if (spacesSearch && mailSearch.onComposePress)
        bottom.push({ type: "spacer", id: "after-search", sizing: "fixed", width: 8 });
    }
    if (mailSearch.onComposePress)
      bottom.push({
        type: "item",
        id: mailSearch.composeButtonId ?? "compose",
        identifier: "workspace-trailing-action",
        icon: { type: "sfSymbol", name: mailSearch.composeSystemImageName ?? "square.and.pencil" },
        onPress: mailSearch.onComposePress,
      });
  }
  // UIKit doesn't stack a column's toolbar against the workspace tab bar, which owns the
  // bottom of the vertical bar and draws over it. Those columns keep the group in their
  // navigation items. Integrated search stays in the column's horizontal bottom toolbar.
  if (
    props.column &&
    nativeMetrics &&
    nativeMetrics.verticalBarEdge !== "none" &&
    (props.column === "detail" ||
      (nativeMetrics.horizontalSizeClass === "compact" &&
        !toolbar.some((item) => item.type === "searchBarPlacement")))
  ) {
    if (trailing.length && bottom.length)
      trailing.push({ type: "spacer", id: "toolbar-group", sizing: "fixed", width: 8 });
    trailing.push(...bottom);
    bottom.length = 0;
  }
  const keyboardRailItems: KeyboardRailItem[] | null =
    usesShellKeyboardRail && focused
      ? [
          ...(composerHidesKeyboard
            ? []
            : [
                {
                  type: "button" as const,
                  identifier: "dismiss-keyboard",
                  label: "",
                  accessibilityLabel: gt`Dismiss keyboard`,
                  icon: {
                    type: "sfSymbol" as const,
                    name: "keyboard.chevron.compact.down" as const,
                  },
                  onPress: () => void KeyboardController.dismiss(),
                },
              ]),
          // UIKit lays right items out from the trailing edge, so reversing keeps More at the foot.
          ...[...railTrailing].reverse(),
        ]
      : null;
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- mirrors the focused screen's Duo keyboard-up rail items into the shell's composer-glass overlay
  useLayoutEffect(() => {
    setKeyboardRail?.(ownerId, keyboardRailItems);
  });
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- releases Duo keyboard-rail ownership when this screen unmounts
  useLayoutEffect(() => () => setKeyboardRail?.(ownerId, null), [setKeyboardRail, ownerId]);
  // The vertical bar has no keyboard accessory row, so it carries its own dismiss. A regular-width
  // primary column draws a horizontal bar beside the detail column's vertical one. The first
  // trailing item sits at the bar's far end; the flexible space keeps it next to the keyboard.
  if (wantsVerticalDismiss && !usesShellKeyboardRail && !composerHidesKeyboard) {
    trailing.unshift(
      {
        type: "item",
        id: "dismiss-keyboard",
        title: gt`Dismiss keyboard`,
        icon: { type: "sfSymbol", name: "keyboard.chevron.compact.down" },
        onPress: () => void KeyboardController.dismiss(),
        // The folded bar is short; keep this out of the overflow menu.
        visibilityPriority: "high",
      },
      { type: "spacer", id: "dismiss-keyboard-space", sizing: "flexible" },
    );
  }
  const left = options.headerLeft?.(itemProps);
  const right = options.headerRight?.(itemProps);
  if (!options.unstable_headerLeftItems && isValidElement(left))
    leading.push({ type: "item", id: "custom-left", render: () => left });
  if (!options.unstable_headerRightItems && isValidElement(right))
    trailing.push({ type: "item", id: "custom-right", render: () => right });
  const title = typeof options.headerTitle === "string" ? options.headerTitle : options.title;
  const titleElement =
    typeof options.headerTitle === "function"
      ? options.headerTitle({ children: title ?? "", tintColor: options.headerTintColor })
      : undefined;
  const subtitle = options.unstable_headerSubtitle ?? options.headerSubtitle;
  const searchOptions = options.headerSearchBarOptions;
  const hasVerticalBar = nativeMetrics !== null && nativeMetrics.verticalBarEdge !== "none";
  const hasSearchBar = Boolean(mailSearch || searchOptions);
  const shellTitleReserve = shell?.titleLeadingReserve ?? 0;
  const titleLeadingReserve =
    !options.headerLargeTitle && (!props.canGoBack || hasVerticalBar)
      ? hasVerticalBar && anchoredLeading > 0 && !hasSearchBar
        ? anchoredLeading
        : // A leading item (a subagent chat's Back) stands where the toggle would.
          !props.canGoBack && leading.length === 0
          ? shellTitleReserve
          : 0
      : 0;
  const beside = titleLeadingReserve > 0 && !hasVerticalBar ? barSlide : null;
  // At rest the narrow bar's own margin is less than the page's, whose words the title stands over.
  const keptLeading = !beside?.open ? titleLeadingReserve : beside.sliding ? 0 : NARROW_BAR_INSET;
  const besideShell =
    titleLeadingReserve > 0 ||
    (shellTitleReserve > 0 && (hasVerticalBar || (!props.canGoBack && leading.length > 0)));
  const useReservedTitle =
    !isValidElement(titleElement) &&
    !options.headerLargeTitle &&
    typeof title === "string" &&
    title.length > 0 &&
    (options.headerTitleMark !== undefined || besideShell);
  const autofocusRef = searchOptions?.ref ?? searchRef;
  // iOS ignores the native autoFocus prop, and SearchBar's imperative handle changes every
  // commit, so a ref callback would refocus on each render; focus once after the header mounts.
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- schedules a frame to focus the native SearchBar once after the header mounts, since iOS ignores autoFocus
  useEffect(() => {
    if (!searchOptions?.autoFocus) return;
    const frame = requestAnimationFrame(() => autofocusRef.current?.focus());
    return () => cancelAnimationFrame(frame);
  }, [searchOptions?.autoFocus, autofocusRef]);
  const searchButton = !bottomSearch && searchOptions?.placement === "integratedButton";
  const hasBackButton = props.canGoBack && !backHidden;
  const leadingMetrics = measureHeaderItems(leading);
  const trailingMetrics = measureHeaderItems(trailing);
  const itemsWidth =
    BAR_MARGINS +
    (hasBackButton ? BAR_BUTTON_WIDTH : 0) +
    (searchButton ? BAR_BUTTON_WIDTH : 0) +
    leadingMetrics.width +
    trailingMetrics.width;
  const fallbackBarWidth =
    nativeMetrics === null
      ? null
      : Math.max(
          0,
          nativeMetrics.width - nativeMetrics.safeArea.left - nativeMetrics.safeArea.right,
        );
  const reservedTitleMaxWidth = resolveReservedTitleMaxWidth({
    barWidth: barAvailableWidth ?? fallbackBarWidth,
    hasVerticalBar,
    hasBackButton,
    hasSearchButton: searchButton,
    leadingItemsWidth: leadingMetrics.width,
    trailingItemsWidth: trailingMetrics.width,
    trailingItemCount: trailingMetrics.count,
    sharedTopBand: deriveSharedTopBand(nativeMetrics),
  });
  // A title that stands in for UIKit's has UIKit's room, or its mark ends behind the buttons.
  const titleGaps = besideShell
    ? 0
    : (hasBackButton || leadingMetrics.count > 0 ? BAR_TITLE_GAP : 0) +
      (searchButton || trailingMetrics.count > 0 ? BAR_TITLE_GAP : 0) +
      (trailingMetrics.count > 1 ? BAR_CAPSULE_PADDING : 0);
  const titleRoom =
    reservedTitleMaxWidth === undefined
      ? undefined
      : Math.max(0, reservedTitleMaxWidth - titleGaps);
  const titleStyle = StyleSheet.flatten(options.headerTitleStyle);
  const headerStyle = StyleSheet.flatten(options.headerStyle);
  const mark = options.headerTitleMark;
  // Where UIKit draws the title without a mark, it takes 15 over a subtitle, in the label's own
  // ink; so does this one, or the title would change as the mark comes and goes.
  const titleSize = titleStyle?.fontSize ?? (subtitle && !besideShell ? 15 : 17);
  const titleText = (
    <Text
      accessibilityRole="header"
      accessibilityLabel={mark ? `${title}, ${mark.spoken}` : undefined}
      numberOfLines={1}
      maxFontSizeMultiplier={TITLE_TEXT_LIMIT}
      ellipsizeMode="tail"
      style={{
        ...(mark ? { flexShrink: 1 } : null),
        fontSize: titleSize,
        fontWeight: titleStyle?.fontWeight ?? "600",
        fontFamily: titleStyle?.fontFamily,
        color: titleStyle?.color ?? (besideShell ? theme.colors.text : undefined) ?? LABEL_COLOR,
      }}
    >
      {title}
    </Text>
  );
  const titleWords = (
    <>
      {mark ? (
        <View style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
          {titleText}
          {mark.element}
        </View>
      ) : (
        titleText
      )}
      {subtitle ? (
        <Text
          numberOfLines={1}
          maxFontSizeMultiplier={TITLE_TEXT_LIMIT}
          ellipsizeMode="tail"
          style={{
            fontSize: options.headerSubtitleStyle?.fontSize ?? 12,
            fontFamily: options.headerSubtitleStyle?.fontFamily,
            color: options.headerSubtitleStyle?.color ?? SECONDARY_LABEL_COLOR,
          }}
        >
          {subtitle}
        </Text>
      ) : null}
    </>
  );
  const reservedTitleElement = useReservedTitle ? (
    <View
      style={{
        paddingLeft: keptLeading,
        ...(titleRoom !== undefined ? { maxWidth: titleRoom } : null),
        // UIKit lays the bar out for this width, so it stays put while the words' own changes.
        width: beside?.sliding ? titleRoom : undefined,
        justifyContent: "center",
      }}
    >
      {beside && titleRoom !== undefined ? (
        <BesideToggle
          key={beside.open ? "open" : "shut"}
          reserve={titleLeadingReserve}
          open={beside.open}
          room={titleRoom - keptLeading}
          edge={beside.edge}
        >
          {titleWords}
        </BesideToggle>
      ) : (
        titleWords
      )}
    </View>
  ) : null;
  const appearance = {
    // Clear colors remove UIKit material; let translucent bars supply their own blur background.
    backgroundColor: options.headerTransparent
      ? undefined
      : (headerStyle?.backgroundColor ?? theme.colors.card),
    shadowColor: options.headerShadowVisible === false ? "transparent" : undefined,
    titleFontSize: titleStyle?.fontSize,
    titleFontFamily: titleStyle?.fontFamily,
    titleFontWeight: titleStyle?.fontWeight,
    titleFontColor: titleStyle?.color,
    subtitleFontSize: options.headerSubtitleStyle?.fontSize,
    subtitleFontColor: options.headerSubtitleStyle?.color,
  };
  return (
    <HeaderItemsWidthContext value={itemsWidth}>
      <Stack.HeaderConfig
        hidden={options.headerShown === false}
        transparent={options.headerTransparent}
        // UIKit names the bar after its own title, which VoiceOver would read beside a marked one.
        title={mark && useReservedTitle ? "" : title}
        subtitle={reservedTitleElement ? undefined : subtitle}
        backButtonHidden={backHidden}
        ios={{
          titleMenu: options.headerTitleMenu,
          // A centred title is laid out anew on every frame the bar slides, now centred, now beside
          // Back; a leading one rides with Back, and stands as a chat's title does.
          navigationItemStyle:
            options.unstable_navigationItemStyle ??
            (barSlide && props.canGoBack ? "editor" : undefined),
          // Opt-ins apply only where the Duo is short: folded, or held landscape. The Duo
          // resolves `automatic` to minimize on scroll, so the tall unfolded display opts out.
          minimizationBehavior: !isDuoDevice(deviceType)
            ? undefined
            : options.headerMinimizationDisabled ||
                (deviceType === "duo-unfolded" &&
                  nativeMetrics &&
                  nativeMetrics.height > nativeMetrics.width)
              ? "never"
              : options.unstable_headerMinimizationBehavior,
          tintColor: options.headerTintColor,
          searchBar:
            mailSearch || searchOptions ? (
              <SearchBar
                {...searchOptions}
                ref={searchOptions?.ref ?? searchRef}
                hideNavigationBar={false}
                hideWhenScrolling={false}
                allowToolbarIntegration={searchOptions?.allowToolbarIntegration ?? true}
                placement={bottomSearch ? "integrated" : (searchOptions?.placement ?? "automatic")}
                placeholder={
                  mailSearch?.placeholder ??
                  searchOptions?.placeholder ??
                  gt({ context: "search field placeholder" })`Search`
                }
                onFocus={(event) => {
                  searchOptions?.onFocus?.(event);
                }}
                onChangeText={(event) => {
                  mailSearch?.onSearchTextChange?.(event.nativeEvent.text);
                  searchOptions?.onChangeText?.(event);
                }}
              />
            ) : undefined,
          toolbarItems: bottom,
          leadingItems: leading,
          trailingItems: trailing,
          titleItem: isValidElement(titleElement)
            ? { id: "title", render: () => titleElement }
            : reservedTitleElement !== null
              ? { id: "title-reserved", render: () => reservedTitleElement }
              : undefined,
          largeTitleEnabled: options.headerLargeTitle,
          backButtonDisplayMode: options.headerBackButtonDisplayMode ?? "minimal",
          backButtonMenuEnabled: options.headerBackButtonMenuEnabled ?? true,
          // VoiceOver reads it; the minimal button never draws it.
          backButtonTitle:
            options.headerBackTitle || (props.backUntitled ? gt`Back` : mark ? title : undefined),
          standardAppearance: appearance,
          scrollEdgeAppearance: appearance,
        }}
      />
    </HeaderItemsWidthContext>
  );
}
