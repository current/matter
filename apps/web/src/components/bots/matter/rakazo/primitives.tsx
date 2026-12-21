// Adapted from Rakazo for Matter. Apache-2.0, see matter/NOTICE.
import { tickLiveDuration } from "../../../../lib/tickTextContent";
import { useMessages } from "gt-react";
import { observeVisibleAnimation } from "../../../../lib/visibleAnimation";
import { cn } from "../../../../lib/utils";
import { useState } from "react";
import "./beautiful-ui.css";

/* Beautiful UI primitives — hand-ported from beautifului.dev
   (github.com/TurboKach/ai-native-react-components, MIT © 2026 Turbo). */

/** A light sweep travelling across a text label. */
export function Shimmer({ children }: { children: React.ReactNode }) {
  return (
    <span
      ref={observeVisibleAnimation}
      data-bui-motion="shimmer"
      className="bg-linear-to-r from-muted-foreground from-35% via-foreground via-50% to-muted-foreground to-65% bg-clip-text text-transparent motion-reduce:bg-none motion-reduce:text-muted-foreground"
    >
      {children}
    </span>
  );
}

// Chevron wavefront: each 3×3 cell fires by column distance from the center row.
const CHEVRON_DELAYS = Array.from({ length: 9 }, (_, i) => {
  const row = Math.floor(i / 3);
  const column = i % 3;
  return { row, column, delay: (column + Math.abs(row - 1)) * 90 };
});

/** Pixel-grid loader with shimmering label and live elapsed timer. */
function DefaultLoadingState({
  label,
  startedAt,
}: {
  label: string;
  startedAt?: number | undefined;
}) {
  const [mountedAt] = useState(() => Date.now());
  const messages = useMessages();
  return (
    <>
      <span aria-hidden className="grid grid-cols-[repeat(3,4px)] gap-0.5">
        {CHEVRON_DELAYS.map(({ row, column, delay }) => (
          <span
            key={`pixel-${row}-${column}`}
            className="size-1 rounded-xs bg-foreground opacity-15"
            ref={observeVisibleAnimation}
            data-bui-motion="pixel"
            style={{ animationDelay: `${delay}ms` }}
          />
        ))}
      </span>
      <span className="min-w-0 truncate font-medium">
        <Shimmer>{label}</Shimmer>
      </span>
      <span
        aria-hidden
        className="shrink-0 font-mono text-xs tabular-nums text-muted-foreground"
        data-bui-elapsed=""
        ref={tickLiveDuration(
          startedAt !== undefined && Number.isFinite(startedAt) ? startedAt : mountedAt,
          messages,
        )}
      />
    </>
  );
}

export function LoadingState({
  label,
  startedAt,
}: {
  label: string;
  startedAt?: number | undefined;
}) {
  return (
    <span className="flex w-fit max-w-full items-center gap-2.5">
      <DefaultLoadingState label={label} startedAt={startedAt} />
    </span>
  );
}

/** Pop-in green check with a fading-up label — the approval-card success beat. */
export function SuccessPop({ label }: { label: string }) {
  return (
    <span data-bui-success="" role="status" className="flex min-w-0 items-center gap-2">
      <span className="flex size-5 shrink-0 items-center justify-center rounded-full bg-success text-background">
        <svg
          width="12"
          height="12"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth="3"
          strokeLinecap="round"
          strokeLinejoin="round"
          aria-hidden
        >
          <path d="M20 6L9 17l-5-5" />
        </svg>
      </span>
      <span className="truncate text-sm font-medium text-foreground">{label}</span>
    </span>
  );
}

/** Card shell for every card in the chat. */
export function BuiCard({ className, ...props }: React.ComponentPropsWithoutRef<"div">) {
  return <div {...props} className={cn("rounded-2xl bg-card", className)} />;
}
