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
    <EllipsisIcon
      ref={observeVisibleAnimation}
      className={className}
      data-matter-thinking-dots=""
      aria-hidden
    />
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
