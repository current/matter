import type { ReactNode } from "react";

/**
 * Matter: setup never asks for an account. Matter Connect sign-in is offered in Settings, where
 * phone and remote access are turned on, so this passes `children` through.
 */
export function DesktopSignInStep({
  children,
}: {
  readonly enabled: boolean;
  readonly children: ReactNode;
}) {
  return children;
}
