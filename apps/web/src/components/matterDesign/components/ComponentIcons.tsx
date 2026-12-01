import { ComponentIcon } from "lucide-react";
import type { SVGProps } from "react";

/** A main component: four diamonds, redrawn by the icon pack like every lucide glyph. */
export const MainComponentIcon = ComponentIcon;

/** An instance: one hollow diamond, the main's glyph reduced to a copy of it. */
export function InstanceIcon(props: SVGProps<SVGSVGElement>) {
  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={2}
      strokeLinejoin="round"
      aria-hidden
      {...props}
    >
      <path d="M12 3.5 20.5 12 12 20.5 3.5 12Z" />
    </svg>
  );
}
