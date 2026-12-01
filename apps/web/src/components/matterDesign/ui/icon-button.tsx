import type { ComponentProps, ReactNode } from "react";

import { Button } from "../../ui/button";
import { Tooltip, TooltipPopup, TooltipTrigger } from "../../ui/tooltip";

type IconButtonProps = Omit<ComponentProps<typeof Button>, "aria-label" | "children"> & {
  label: string;
  tooltip?: ReactNode;
  tooltipSide?: ComponentProps<typeof TooltipPopup>["side"];
  children: ReactNode;
};

/** An icon-only ghost button named by `label`, with an optional tooltip. */
export function IconButton({
  label,
  tooltip,
  tooltipSide = "top",
  size = "icon-xs",
  variant = "ghost",
  children,
  ...buttonProps
}: IconButtonProps) {
  const button = (
    <Button {...buttonProps} aria-label={label} size={size} variant={variant}>
      {children}
    </Button>
  );
  if (tooltip === undefined || tooltip === null) return button;
  return (
    <Tooltip>
      <TooltipTrigger render={button} />
      <TooltipPopup side={tooltipSide}>{tooltip}</TooltipPopup>
    </Tooltip>
  );
}
