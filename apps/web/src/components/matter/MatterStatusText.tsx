/* oxlint-disable shadcn/no-unknown-classes -- the `mst*` classes come from matter/status-text.css, which loads outside Tailwind. */
import { type HTMLAttributes, useLayoutEffect, useRef, useState } from "react";

import { attachMatterStatusText, showMatterStatusText } from "../../lib/matterStatusText";
import { observeVisibleAnimation } from "../../lib/visibleAnimation";

/**
 * A live status phrase that changes in place: shared words hold and glide, and one front sweeps
 * the changed ones in behind a glint (status-text.css). Drawn for the eye only: the owner gives
 * screen readers the plain phrase, its class supplies the ink and the glint, and whatever follows
 * the phrase glides with it when marked `data-matter-status-follow` in a `data-matter-status-scope`.
 */
export function MatterStatusText({
  text,
  live = false,
  hold = false,
  band = false,
  className,
  ...rest
}: Omit<HTMLAttributes<HTMLSpanElement>, "children"> & {
  readonly text: string;
  /** Work goes on, so phrases take turns; one that isn't live shows without waiting. */
  readonly live?: boolean;
  /** While a row leaves: keep what is shown, since its item can briefly be an older one. */
  readonly hold?: boolean;
  /** Glint with shimmer.css's band, at one speed and period whatever the phrase. */
  readonly band?: boolean;
}) {
  // The controller owns the text from here on: React must never write it again.
  const [first] = useState(text);
  const root = useRef<HTMLSpanElement>(null);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- the controller and the visibility observer own this DOM node while it is mounted
  useLayoutEffect(() => {
    const element = root.current;
    if (!element) return;
    const detach = attachMatterStatusText(element);
    const unobserve = observeVisibleAnimation(element);
    return () => {
      unobserve?.();
      detach();
    };
  }, []);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- hands the new phrase to the controller, which animates the DOM it owns
  useLayoutEffect(() => {
    if (!hold) showMatterStatusText(root.current, text, live);
  }, [text, hold, live]);
  return (
    <span
      {...rest}
      ref={root}
      className={className === undefined ? "mst" : `mst ${className}`}
      data-mst-live={live ? "" : undefined}
      data-mst-band={band ? "" : undefined}
      aria-hidden
    >
      <span className="mst-text" data-mst-ink="">
        {first}
      </span>
    </span>
  );
}
