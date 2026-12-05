import type { ReactElement } from "react";

import { Tooltip, TooltipPopup, TooltipTrigger } from "../../ui/tooltip";

/** A hover label for an icon-only control. */
export function MatterTip({
  label,
  side = "bottom",
  children,
}: {
  label: string;
  side?: "top" | "bottom" | "left" | "right";
  children: ReactElement;
}) {
  return (
    <Tooltip>
      <TooltipTrigger render={children} />
      <TooltipPopup side={side}>{label}</TooltipPopup>
    </Tooltip>
  );
}
