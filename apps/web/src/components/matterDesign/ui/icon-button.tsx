import type { ComponentProps, ReactNode } from "react";

import { cn } from "~/lib/utils";

import { Button } from "../../ui/button";
import { Tooltip, TooltipPopup, TooltipTrigger } from "../../ui/tooltip";

type IconButtonProps = Omit<ComponentProps<typeof Button>, "aria-label" | "children"> & {
  label: string;
  tooltip?: ReactNode;
  tooltipSide?: ComponentProps<typeof TooltipPopup>["side"];
  children: ReactNode;
};

/** An icon-only button: always labelled, with the app's tooltip when one is given. */
export function IconButton({
  label,
  tooltip,
  tooltipSide,
  className,
  size,
  variant,
  children,
  ...buttonProps
}: IconButtonProps) {
  const props = {
    ...buttonProps,
    "aria-label": label,
    className: cn("shrink-0", className),
    size: size ?? "icon-xs",
    variant: variant ?? "ghost",
  } as const;
  if (tooltip === undefined || tooltip === null) return <Button {...props}>{children}</Button>;
  return (
    <Tooltip>
      <TooltipTrigger render={<Button {...props} />}>{children}</TooltipTrigger>
      <TooltipPopup side={tooltipSide ?? "top"}>{tooltip}</TooltipPopup>
    </Tooltip>
  );
}
