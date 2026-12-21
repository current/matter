// Adapted from Rakazo for Matter. Apache-2.0, see matter/NOTICE.
import type { ReactNode } from "react";
import { ChevronRight } from "lucide-react";

// The timeline virtualizes the disclosed rows separately and owns their expansion state.
export function ToolActivityDisclosure({
  expanded,
  loading,
  onToggle,
  children,
}: {
  expanded: boolean;
  loading: boolean;
  onToggle: () => void;
  children: ReactNode;
}) {
  return (
    <button
      type="button"
      className="group flex min-h-6 max-w-full cursor-pointer items-center gap-1 rounded-md py-0.5 pe-1.5 text-sm font-medium text-muted-foreground outline-none hover:text-foreground/75 focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
      aria-expanded={expanded}
      aria-busy={loading}
      data-scroll-anchor-ignore
      onClick={onToggle}
    >
      <ChevronRight
        aria-hidden
        size={14}
        strokeWidth={1.8}
        className="shrink-0 transition-transform duration-150 group-aria-expanded:rotate-90 motion-reduce:transition-none"
      />
      {children}
    </button>
  );
}
