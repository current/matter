import type { NativeStackHeaderItem } from "@react-navigation/native-stack";
import { act, createContext, type ReactElement } from "react";
import { createRoot } from "react-dom/client";
import type { SharedValue } from "react-native-reanimated";
import type { StackHeaderConfigProps } from "react-native-screens";
import { expect, it, vi } from "vite-plus/test";
import {
  BarAnchoredLeadingContext,
  BarAvailableWidthContext,
  BarSlideContext,
  ShellBarItemsContext,
  type KeyboardRailItem,
} from "./header-shell-items";
import type { NativeLayoutMetrics } from "../lib/reserved-regions";

const bridge = vi.hoisted(() => ({
  ios: undefined as StackHeaderConfigProps["ios"],
  keyboardVisible: false,
  verticalBarEdge: "none" as "none" | "left" | "right",
  nativeMetricsOverride: undefined as NativeLayoutMetrics | null | undefined,
}));

vi.mock("@react-navigation/native", () => ({
  NavigationContext: createContext(undefined),
}));
vi.mock("react-native", () => ({
  PlatformColor: (name: string) => name,
  StyleSheet: { flatten: (style: unknown) => style },
  Text: "Text",
  View: "View",
}));
vi.mock("react-native-reanimated", () => ({
  default: { View: "View" },
  useAnimatedStyle: (style: () => unknown) => style(),
}));
vi.mock("react-native-keyboard-controller", () => ({
  KeyboardController: { dismiss: vi.fn() },
  useKeyboardState: (selector: (state: { isVisible: boolean }) => unknown) =>
    selector({ isVisible: bridge.keyboardVisible }),
}));
vi.mock("../lib/useMobileNavigationTheme", () => ({
  useMobileNavigationTheme: () => ({ colors: { card: "white" } }),
}));
vi.mock("./native-layout-metrics", () => ({
  useDeviceType: () => (bridge.verticalBarEdge === "none" ? "phone" : "duo-folded"),
  useNativeLayoutMetrics: () =>
    bridge.nativeMetricsOverride !== undefined
      ? bridge.nativeMetricsOverride
      : bridge.verticalBarEdge === "none"
        ? null
        : {
            verticalBarEdge: bridge.verticalBarEdge,
            horizontalSizeClass: "compact",
            width: 430,
            height: 932,
            safeArea: { top: 0, bottom: 0, left: 0, right: 84 },
            reservedRegions: [],
            hasHinge: true,
          },
}));
vi.mock("react-native-screens", () => ({
  SearchBar: () => null,
  Stack: {
    HeaderConfig: ({ ios }: StackHeaderConfigProps) => {
      bridge.ios = ios;
      return null;
    },
  },
}));

import { resolveReservedTitleMaxWidth, V5StackHeader } from "./V5StackHeader.ios";

it.each(["leadingItems", "trailingItems", "toolbarItems"] as const)(
  "updates native enabled state after permissions change in %s",
  (placement) => {
    bridge.ios = undefined;
    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
    const root = createRoot(document.createElement("div"));
    const onPress = () => {};
    try {
      for (const disabled of [true, false, undefined, true]) {
        const items: NativeStackHeaderItem[] = [
          { type: "button", label: "Files", disabled, onPress },
          {
            type: "menu",
            label: "Terminal",
            disabled,
            menu: { items: [{ type: "action", label: "Open terminal", onPress }] },
          },
        ];
        act(() =>
          root.render(
            <V5StackHeader
              canGoBack={false}
              options={{
                unstable_headerLeftItems: () => (placement === "leadingItems" ? items : []),
                unstable_headerRightItems: () => (placement === "trailingItems" ? items : []),
                unstable_headerToolbarItems: () => (placement === "toolbarItems" ? items : []),
              }}
            />,
          ),
        );
        const nativeItems = (bridge.ios as StackHeaderConfigProps["ios"])?.[placement];
        expect(nativeItems).toHaveLength(2);
        for (const item of nativeItems ?? []) {
          if (item.type !== "item" || "render" in item)
            throw new Error("Expected a native bar item");
          // RNSHeaderContentFactory sets UIBarButtonItem.enabled to !item.disabled.
          expect(!item.disabled).toBe(!disabled);
        }
      }
    } finally {
      act(() => root.unmount());
      vi.unstubAllGlobals();
    }
  },
);

it("hands Duo keyboard-up dismiss and trailing items to the shell keyboard rail", () => {
  bridge.ios = undefined;
  bridge.keyboardVisible = true;
  bridge.verticalBarEdge = "right";
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const root = createRoot(document.createElement("div"));
  const published = { current: null as ReadonlyArray<KeyboardRailItem> | null };
  const setKeyboardRail = (_ownerId: string, items: ReadonlyArray<KeyboardRailItem> | null) => {
    published.current = items;
  };
  const onPress = () => {};
  const more: NativeStackHeaderItem = {
    type: "menu",
    identifier: "more",
    label: "",
    accessibilityLabel: "More",
    icon: { type: "sfSymbol", name: "ellipsis" },
    menu: { items: [{ type: "action", label: "Archive", onPress }] },
  };
  try {
    act(() =>
      root.render(
        <ShellBarItemsContext value={{ leading: [], toolbar: [], setKeyboardRail }}>
          <V5StackHeader canGoBack={false} options={{ unstable_headerRightItems: () => [more] }} />
        </ShellBarItemsContext>,
      ),
    );
    expect((bridge.ios as StackHeaderConfigProps["ios"])?.trailingItems).toEqual([]);
    expect(published.current?.map((item) => item.identifier)).toEqual(["dismiss-keyboard", "more"]);

    bridge.keyboardVisible = false;
    act(() =>
      root.render(
        <ShellBarItemsContext value={{ leading: [], toolbar: [], setKeyboardRail }}>
          <V5StackHeader canGoBack={false} options={{ unstable_headerRightItems: () => [more] }} />
        </ShellBarItemsContext>,
      ),
    );
    expect(published.current).toBeNull();
    expect((bridge.ios as StackHeaderConfigProps["ios"])?.trailingItems).toHaveLength(1);
  } finally {
    bridge.keyboardVisible = false;
    bridge.verticalBarEdge = "none";
    act(() => root.unmount());
    vi.unstubAllGlobals();
  }
});

it("reserves leading title space on inline root headers when the shell supplies titleLeadingReserve", () => {
  bridge.ios = undefined;
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const root = createRoot(document.createElement("div"));
  try {
    // Root inline header (e.g. Duo landscape Settings): emits a leading-padded titleItem.
    act(() =>
      root.render(
        <ShellBarItemsContext value={{ leading: [], toolbar: [], titleLeadingReserve: 56 }}>
          <V5StackHeader
            canGoBack={false}
            options={{ title: "Settings", headerLargeTitle: false }}
          />
        </ShellBarItemsContext>,
      ),
    );
    const rootTitleItem = (bridge.ios as StackHeaderConfigProps["ios"])?.titleItem;
    expect(rootTitleItem?.id).toBe("title-reserved");
    const rendered = rootTitleItem?.render() as {
      props?: { style?: { paddingLeft?: number } };
    };
    expect(rendered?.props?.style?.paddingLeft).toBe(56);

    // Pushed child screen with native Back: never replaces the native title.
    act(() =>
      root.render(
        <ShellBarItemsContext value={{ leading: [], toolbar: [], titleLeadingReserve: 56 }}>
          <V5StackHeader
            canGoBack={true}
            options={{ title: "Appearance", headerLargeTitle: false }}
          />
        </ShellBarItemsContext>,
      ),
    );
    expect((bridge.ios as StackHeaderConfigProps["ios"])?.titleItem).toBeUndefined();

    // Large-title root screen (e.g. Portrait Settings): leaves UIKit's large title alone.
    act(() =>
      root.render(
        <ShellBarItemsContext value={{ leading: [], toolbar: [], titleLeadingReserve: 56 }}>
          <V5StackHeader
            canGoBack={false}
            options={{ title: "Settings", headerLargeTitle: true }}
          />
        </ShellBarItemsContext>,
      ),
    );
    expect((bridge.ios as StackHeaderConfigProps["ios"])?.titleItem).toBeUndefined();

    // Duo landscape (vertical rail) with open sidebar: pushed screens keep a centered titleItem
    // clear of the 310pt sidebar, while searchable root screens stay balanced before Search.
    bridge.verticalBarEdge = "right";
    act(() =>
      root.render(
        <ShellBarItemsContext value={{ leading: [], toolbar: [], titleLeadingReserve: 56 }}>
          <BarAnchoredLeadingContext value={310}>
            <V5StackHeader
              canGoBack={true}
              options={{ title: "Machines", headerLargeTitle: false }}
            />
          </BarAnchoredLeadingContext>
        </ShellBarItemsContext>,
      ),
    );
    const pushedLandscape = (bridge.ios as StackHeaderConfigProps["ios"])?.titleItem;
    expect(pushedLandscape?.id).toBe("title-reserved");
    expect(
      (pushedLandscape?.render() as { props?: { style?: { paddingLeft?: number } } })?.props?.style
        ?.paddingLeft,
    ).toBe(310);

    act(() =>
      root.render(
        <ShellBarItemsContext value={{ leading: [], toolbar: [], titleLeadingReserve: 56 }}>
          <BarAnchoredLeadingContext value={310}>
            <V5StackHeader
              canGoBack={false}
              options={{
                title: "Settings",
                headerLargeTitle: false,
                headerSearchBarOptions: { placement: "integrated" },
              }}
            />
          </BarAnchoredLeadingContext>
        </ShellBarItemsContext>,
      ),
    );
    const settingsLandscape = (bridge.ios as StackHeaderConfigProps["ios"])?.titleItem;
    expect(settingsLandscape?.id).toBe("title-reserved");
    expect(
      (settingsLandscape?.render() as { props?: { style?: { paddingLeft?: number } } })?.props
        ?.style?.paddingLeft,
    ).toBe(56);
  } finally {
    bridge.verticalBarEdge = "none";
    act(() => root.unmount());
    vi.unstubAllGlobals();
  }
});

it("draws an inline title itself only while it carries a mark, and speaks the mark", () => {
  bridge.ios = undefined;
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const root = createRoot(document.createElement("div"));
  const titleItem = () => (bridge.ios as StackHeaderConfigProps["ios"])?.titleItem;
  const options = {
    title: "Orchard release",
    headerLargeTitle: false,
    unstable_headerRightItems: (): NativeStackHeaderItem[] => [
      { type: "button", identifier: "more", label: "More", onPress: () => {} },
    ],
  };
  const show = (headerTitleMark?: { element: ReactElement; spoken: string }) =>
    act(() =>
      root.render(
        <BarAvailableWidthContext value={402}>
          <V5StackHeader canGoBack options={{ ...options, headerTitleMark }} />
        </BarAvailableWidthContext>,
      ),
    );

  try {
    show();
    expect(titleItem()).toBeUndefined();

    show({ element: <i />, spoken: "shared with Maya" });
    const drawn = JSON.stringify(titleItem()?.render(), (key, value) =>
      key === "_owner" ? undefined : value,
    );
    expect(drawn).toContain("Orchard release, shared with Maya");
    // 402 less margins, Back, More and the 12 UIKit keeps beside each of them.
    expect(drawn).toContain('"maxWidth":258');

    show();
    expect(titleItem()).toBeUndefined();
  } finally {
    act(() => root.unmount());
    vi.unstubAllGlobals();
  }
});

it("bounds reserved inline titles before trailing controls and Duo status band in portrait and landscape", () => {
  bridge.ios = undefined;
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const root = createRoot(document.createElement("div"));
  const more: NativeStackHeaderItem = {
    type: "menu",
    identifier: "more",
    label: "",
    accessibilityLabel: "More",
    icon: { type: "sfSymbol", name: "ellipsis" },
    menu: { items: [{ type: "action", label: "Archive", onPress: () => {} }] },
  };
  const git: NativeStackHeaderItem = {
    type: "menu",
    identifier: "git",
    label: "",
    accessibilityLabel: "Git",
    icon: { type: "sfSymbol", name: "arrow.triangle.branch" },
    menu: { items: [{ type: "action", label: "Commit", onPress: () => {} }] },
  };
  const duoPortraitMetrics: NativeLayoutMetrics = {
    width: 669,
    height: 951,
    hasHinge: true,
    horizontalSizeClass: "regular",
    verticalBarEdge: "none",
    safeArea: { top: 82, bottom: 20, left: 0, right: 0 },
    reservedRegions: [{ kind: "occlusion", x: 535, y: 0, width: 134, height: 82 }],
  };
  const duoLandscapeMetrics: NativeLayoutMetrics = {
    width: 951,
    height: 669,
    hasHinge: true,
    horizontalSizeClass: "regular",
    verticalBarEdge: "right",
    safeArea: { top: 0, bottom: 20, left: 0, right: 84 },
    reservedRegions: [],
  };
  const edge = { get: () => 267 } as SharedValue<number>;
  const renderTitleStyle = () =>
    (
      (bridge.ios as StackHeaderConfigProps["ios"])?.titleItem?.render() as {
        props?: { style?: { paddingLeft?: number; maxWidth?: number } };
      }
    )?.props?.style;

  try {
    // Portrait with sidebar closed (669pt visible pane, 134pt status band, 1 trailing More button).
    bridge.nativeMetricsOverride = duoPortraitMetrics;
    act(() =>
      root.render(
        <ShellBarItemsContext value={{ leading: [], toolbar: [], titleLeadingReserve: 56 }}>
          <BarAvailableWidthContext value={669}>
            <V5StackHeader
              canGoBack={false}
              options={{
                title: "Review the release checklist",
                unstable_headerSubtitle: "Orchard",
                headerLargeTitle: false,
                unstable_headerRightItems: () => [more],
              }}
            />
          </BarAvailableWidthContext>
        </ShellBarItemsContext>,
      ),
    );
    expect(renderTitleStyle()).toMatchObject({ paddingLeft: 56, maxWidth: 445 });

    // Portrait with sidebar open (290pt sidebar -> 379pt visible pane): title clamps cleanly left of More.
    act(() =>
      root.render(
        <ShellBarItemsContext value={{ leading: [], toolbar: [], titleLeadingReserve: 56 }}>
          <BarAvailableWidthContext value={379}>
            <V5StackHeader
              canGoBack={false}
              options={{
                title: "Review the release checklist",
                unstable_headerSubtitle: "Orchard",
                headerLargeTitle: false,
                unstable_headerRightItems: () => [more],
              }}
            />
          </BarAvailableWidthContext>
        </ShellBarItemsContext>,
      ),
    );
    expect(renderTitleStyle()).toMatchObject({ paddingLeft: 56, maxWidth: 155 });

    // Opening, the title takes the toggle's room, and the blank item that holds More still is not
    // counted, so its width is the settled bar's.
    act(() =>
      root.render(
        <ShellBarItemsContext value={{ leading: [], toolbar: [], titleLeadingReserve: 56 }}>
          <BarSlideContext value={{ open: true, sliding: true, edge }}>
            <BarAvailableWidthContext value={379}>
              <V5StackHeader
                canGoBack={false}
                options={{
                  title: "Review the release checklist",
                  unstable_headerSubtitle: "Orchard",
                  headerLargeTitle: false,
                  unstable_headerRightItems: () => [more],
                }}
              />
            </BarAvailableWidthContext>
          </BarSlideContext>
        </ShellBarItemsContext>,
      ),
    );
    expect(renderTitleStyle()).toMatchObject({ paddingLeft: 0, maxWidth: 155 });

    // Portrait closed with two trailing actions (Git + More) accounts for both buttons and their gap.
    act(() =>
      root.render(
        <ShellBarItemsContext value={{ leading: [], toolbar: [], titleLeadingReserve: 56 }}>
          <BarAvailableWidthContext value={669}>
            <V5StackHeader
              canGoBack={false}
              options={{
                title: "Review the release checklist",
                headerLargeTitle: false,
                unstable_headerRightItems: () => [more, git],
              }}
            />
          </BarAvailableWidthContext>
        </ShellBarItemsContext>,
      ),
    );
    expect(renderTitleStyle()).toMatchObject({ paddingLeft: 56, maxWidth: 393 });

    // Duo landscape with open sidebar (vertical rail owns trailing buttons, bar spans 867pt).
    bridge.nativeMetricsOverride = duoLandscapeMetrics;
    act(() =>
      root.render(
        <ShellBarItemsContext value={{ leading: [], toolbar: [], titleLeadingReserve: 56 }}>
          <BarAnchoredLeadingContext value={310}>
            <BarAvailableWidthContext value={867}>
              <V5StackHeader
                canGoBack={true}
                options={{
                  title: "Machines",
                  headerLargeTitle: false,
                  unstable_headerRightItems: () => [more],
                }}
              />
            </BarAvailableWidthContext>
          </BarAnchoredLeadingContext>
        </ShellBarItemsContext>,
      ),
    );
    expect(renderTitleStyle()).toMatchObject({ paddingLeft: 310, maxWidth: 791 });

    // Direct helper checks: undefined when bar width is unknown, and adapts to wider Live Activity occlusion.
    expect(
      resolveReservedTitleMaxWidth({
        barWidth: null,
        hasVerticalBar: false,
        hasBackButton: false,
        hasSearchButton: false,
        leadingItemsWidth: 0,
        trailingItemsWidth: 44,
        trailingItemCount: 1,
        sharedTopBand: { left: 0, right: 134 },
      }),
    ).toBeUndefined();
    expect(
      resolveReservedTitleMaxWidth({
        barWidth: 379,
        hasVerticalBar: false,
        hasBackButton: false,
        hasSearchButton: false,
        leadingItemsWidth: 0,
        trailingItemsWidth: 44,
        trailingItemCount: 1,
        sharedTopBand: { left: 0, right: 180 },
      }),
    ).toBe(109);
  } finally {
    bridge.nativeMetricsOverride = undefined;
    bridge.verticalBarEdge = "none";
    act(() => root.unmount());
    vi.unstubAllGlobals();
  }
});
