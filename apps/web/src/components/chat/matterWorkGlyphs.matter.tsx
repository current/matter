import {
  BookOpenIcon,
  CompassIcon,
  EllipsisIcon,
  GlobeIcon,
  RotateCwIcon,
  UsersIcon,
  WrenchIcon,
  type LucideIcon,
} from "lucide-react";

import { observeVisibleAnimation } from "../../lib/visibleAnimation";

export function ThinkingDots({ className }: { className: string }) {
  return (
    <svg
      width="24"
      height="24"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.5"
      strokeLinecap="round"
      strokeLinejoin="round"
      ref={observeVisibleAnimation}
      className={className}
      data-matter-thinking-dots=""
      aria-hidden
    >
      {/* Hugeicons draws one path with its own stroke, independent of the row's stroke-2. */}
      <circle cx="6.004" cy="12.5" r="1" fill="currentColor" strokeWidth="1.5" />
      <circle cx="12.004" cy="12.5" r="1" fill="currentColor" strokeWidth="1.5" />
      <circle cx="18.004" cy="12.5" r="1" fill="currentColor" strokeWidth="1.5" />
    </svg>
  );
}

export type MatterWorkEntryIconName = "book" | "rotate";

// The iOS work log's glyph set (apps/mobile/src/features/matter/app/chat/cards/workGlyph.ts),
// so a step reads the same on the Mac and the phone.
const MATTER_WORK_GLYPHS: Readonly<Record<string, LucideIcon>> = {
  brain: EllipsisIcon,
  bot: UsersIcon,
  globe: CompassIcon,
  browser: GlobeIcon,
  hammer: WrenchIcon,
  book: BookOpenIcon,
  rotate: RotateCwIcon,
};

export function matterWorkGlyph(name: string, className: string) {
  const Glyph = MATTER_WORK_GLYPHS[name];
  return Glyph ? <Glyph className={className} aria-hidden /> : null;
}
