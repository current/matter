import { useLayoutEffect, useRef, useState } from "react";

import { onWorkspaceControlsChange, workspaceControlsNear } from "~/lib/matterWorkspaceControls";

/** The gap between the panel buttons, kept in front of the first one too. */
const GAP_PX = 4;

/**
 * Keeps a header's own content, and the desktop drag region, clear of the floating panel buttons.
 * Goes last in the header.
 */
export function MatterWorkspaceControlsRoom({
  reserve = true,
  closing = false,
}: {
  /** False keeps only the buttons clickable, where the header makes room some other way. */
  readonly reserve?: boolean;
  /** The panel is sliding shut: its tabs may give way to a wider cluster but never spread out. */
  readonly closing?: boolean;
}) {
  const ref = useRef<HTMLSpanElement | null>(null);
  const [width, setWidth] = useState(0);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- reads the floating buttons' measured width, which only the DOM knows
  useLayoutEffect(() => {
    const read = () => {
      const controls = workspaceControlsNear(ref.current);
      if (!controls) return;
      const next = controls.width + GAP_PX;
      setWidth((current) => (closing ? Math.max(current, next) : next));
    };
    read();
    return onWorkspaceControlsChange(read);
  }, [closing]);
  return (
    <>
      {reserve && width > 0 ? <span aria-hidden className="shrink-0" style={{ width }} /> : null}
      <span
        ref={ref}
        aria-hidden
        className="pointer-events-none fixed top-[var(--workspace-controls-top)] right-[var(--workspace-controls-right)] h-[var(--workspace-topbar-height)] [-webkit-app-region:no-drag]"
        style={{ width }}
      />
    </>
  );
}
