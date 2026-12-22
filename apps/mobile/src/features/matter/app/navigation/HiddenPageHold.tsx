import { startTransition, use, useEffect, useState, type ReactNode } from "react";

import {
  BarAnchoredLeadingContext,
  BarAvailableWidthContext,
  BarTrailingReserveContext,
} from "../../../../native/header-shell-items";
import { NativeColumnSlidingContext } from "../../../../native/native-layout-metrics";
import { PageContentWidthContext } from "./shellChrome";

/** Past the sidebar's slide and what its landing sets off. */
const HIDDEN_PAGE_DELAY_MS = 600;

/**
 * A section out of sight on the flat Duo in landscape takes a new page width once the sidebar has
 * landed, or as it shows, since every page's layout in the slide's first commit holds the slide.
 */
export function HiddenPageHold(props: { readonly hidden: boolean; readonly children: ReactNode }) {
  const width = use(PageContentWidthContext);
  const sliding = use(NativeColumnSlidingContext);
  const reserve = use(BarTrailingReserveContext);
  const leading = use(BarAnchoredLeadingContext);
  const available = use(BarAvailableWidthContext);
  const live = { width, sliding, reserve, leading, available };
  const [held, setHeld] = useState(live);
  // Another posture's page lays out at once, under the cover its turn draws.
  const holds =
    props.hidden &&
    width?.contentEdge != null &&
    held.width?.contentEdge === width.contentEdge &&
    held.width.shellWidth === width.shellWidth;
  const behind = held.width !== width || held.sliding !== sliding;
  if (!holds && behind) setHeld(live);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- waits out the native slide before the pages out of sight lay out
  useEffect(() => {
    if (!holds || !behind || sliding) return;
    const timer = setTimeout(
      () => startTransition(() => setHeld({ width, sliding, reserve, leading, available })),
      HIDDEN_PAGE_DELAY_MS,
    );
    return () => clearTimeout(timer);
  }, [holds, behind, width, sliding, reserve, leading, available]);
  const shown = holds ? held : live;
  return (
    <NativeColumnSlidingContext value={shown.sliding}>
      <PageContentWidthContext value={shown.width}>
        <BarTrailingReserveContext value={shown.reserve}>
          <BarAnchoredLeadingContext value={shown.leading}>
            <BarAvailableWidthContext value={shown.available}>
              {props.children}
            </BarAvailableWidthContext>
          </BarAnchoredLeadingContext>
        </BarTrailingReserveContext>
      </PageContentWidthContext>
    </NativeColumnSlidingContext>
  );
}
