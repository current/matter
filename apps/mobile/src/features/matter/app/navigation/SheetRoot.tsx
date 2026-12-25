import { use, useMemo, type ReactNode } from "react";

import {
  BarAnchoredLeadingContext,
  BarAvailableWidthContext,
  BarSlideContext,
  ShellBarItemsContext,
} from "../../../../native/header-shell-items";
import { NativeColumnSlidingContext } from "../../../../native/native-layout-metrics";
import {
  PageContentWidthContext,
  PageSlideContext,
  ShellChromeContext,
  ShellSideInsetsContext,
} from "./shellChrome";

const NO_SIDES = { left: 0, right: 0 };

/**
 * Around every presented route (`V5StackView`). A sheet has a frame of its own, so nothing the shell
 * measures for the page behind it holds there: the sidebar's edge and width, its bar's room and
 * items, the sides it keeps clear. A new context about the page's place in the shell is reset here.
 */
export function SheetRoot(props: { readonly children: ReactNode }) {
  const shell = use(ShellChromeContext);
  const chrome = useMemo(() => shell && { ...shell, sidebarMode: "drawer" as const }, [shell]);
  return (
    <ShellChromeContext value={chrome}>
      <ShellSideInsetsContext value={NO_SIDES}>
        <NativeColumnSlidingContext value={false}>
          <PageSlideContext value={null}>
            <PageContentWidthContext value={null}>
              <ShellBarItemsContext value={null}>
                <BarSlideContext value={null}>
                  <BarAnchoredLeadingContext value={0}>
                    <BarAvailableWidthContext value={null}>
                      {props.children}
                    </BarAvailableWidthContext>
                  </BarAnchoredLeadingContext>
                </BarSlideContext>
              </ShellBarItemsContext>
            </PageContentWidthContext>
          </PageSlideContext>
        </NativeColumnSlidingContext>
      </ShellSideInsetsContext>
    </ShellChromeContext>
  );
}
