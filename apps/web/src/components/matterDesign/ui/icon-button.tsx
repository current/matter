import type { ComponentProps, ReactNode } from "react";
import { Button } from "../../ui/button";
import { Tooltip, TooltipPopup, TooltipTrigger } from "../../ui/tooltip";

type IconButtonProps = Omit<ComponentProps<typeof Button>, "aria-label" | "children"> & {
  label: string;
  tooltip?: ReactNode;
  tooltipSide?: ComponentProps<typeof TooltipPopup>["side"];
  children: ReactNode;
};

/** A ghost icon button with its accessible label and optional tooltip wired the same way everywhere. */
export function IconButton({
  label,
  tooltip,
  tooltipSide = "top",
  size = "icon-xs",
  variant = "ghost",
  children,
  ...buttonProps
}: IconButtonProps) {
  const button = <Button {...buttonProps} aria-label={label} size={size} variant={variant} />;
  if (tooltip === undefined || tooltip === null) {
    return (
      <Button {...buttonProps} aria-label={label} size={size} variant={variant}>
        {children}
      </Button>
    );
  }
  return (
    <Tooltip>
      <TooltipTrigger render={button}>{children}</TooltipTrigger>
      <TooltipPopup side={tooltipSide}>
        {typeof tooltip === "string" ? <p>{tooltip}</p> : tooltip}
      </TooltipPopup>
    </Tooltip>
  );
}
