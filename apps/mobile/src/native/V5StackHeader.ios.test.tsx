import type { NativeStackHeaderItem } from "@react-navigation/native-stack";
import { act, createContext } from "react";
import { createRoot } from "react-dom/client";
import type { StackHeaderConfigProps } from "react-native-screens";
import { expect, it, vi } from "vite-plus/test";
import {
  BarAnchoredLeadingContext,
  ShellBarItemsContext,
  type KeyboardRailItem,
} from "./header-shell-items";

const bridge = vi.hoisted(() => ({
  ios: undefined as StackHeaderConfigProps["ios"],
  keyboardVisible: false,
  verticalBarEdge: "none" as "none" | "left" | "right",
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
    bridge.verticalBarEdge === "none"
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

import { V5StackHeader } from "./V5StackHeader.ios";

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
        <ShellBarItemsContext
          value={{ leading: [], toolbar: [], backOnDeck: false, setKeyboardRail }}
        >
          <V5StackHeader canGoBack={false} options={{ unstable_headerRightItems: () => [more] }} />
        </ShellBarItemsContext>,
      ),
    );
    expect((bridge.ios as StackHeaderConfigProps["ios"])?.trailingItems).toEqual([]);
    expect(published.current?.map((item) => item.identifier)).toEqual(["dismiss-keyboard", "more"]);

    bridge.keyboardVisible = false;
    act(() =>
      root.render(
        <ShellBarItemsContext
          value={{ leading: [], toolbar: [], backOnDeck: false, setKeyboardRail }}
        >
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
        <ShellBarItemsContext
          value={{ leading: [], toolbar: [], backOnDeck: false, titleLeadingReserve: 56 }}
        >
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
        <ShellBarItemsContext
          value={{ leading: [], toolbar: [], backOnDeck: false, titleLeadingReserve: 56 }}
        >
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
        <ShellBarItemsContext
          value={{ leading: [], toolbar: [], backOnDeck: false, titleLeadingReserve: 56 }}
        >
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
        <ShellBarItemsContext
          value={{ leading: [], toolbar: [], backOnDeck: false, titleLeadingReserve: 56 }}
        >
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
        <ShellBarItemsContext
          value={{ leading: [], toolbar: [], backOnDeck: false, titleLeadingReserve: 56 }}
        >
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
