/* oxlint-disable shadcn/no-unknown-classes -- the `mcb-*` classes come from matterCrewSidebar.css, which loads outside Tailwind. */
import {
  MATTER_BOT_AVATAR_VIEWBOX,
  MATTER_BOT_AVATAR_VIEWBOX_SIZE,
  matterBotAvatarShapePath,
} from "@t3tools/client-runtime/matter/bot-avatar";
import type { BotIdentity } from "@t3tools/contracts/matterBots";
import { useId } from "react";

/** A Matter mascot's outline, so the rail's ring follows the face rather than its box. */
function faceShapePath(bot: BotIdentity): string | null {
  const avatar = bot.metadata["avatar"];
  if (typeof avatar !== "object" || avatar === null || !("kind" in avatar)) return null;
  if (avatar.kind !== "mascot" || !("shape" in avatar) || typeof avatar.shape !== "number")
    return null;
  return matterBotAvatarShapePath(avatar.shape);
}

/** Box-filling avatars (images, initials, Grok's character) are discs in the mascots' view box. */
const DISC_PATH = (() => {
  const half = MATTER_BOT_AVATAR_VIEWBOX_SIZE / 2;
  const centre = half - 15;
  return `M${centre - half} ${centre}a${half} ${half} 0 1 0 ${half * 2} 0a${half} ${half} 0 1 0 ${-half * 2} 0Z`;
})();

/**
 * The rail's state ring: the face's own outline, grown by a 1.5px gap and drawn 2px wide. The
 * stroke straddles the outline, so the mask takes back the face and the gap.
 */
export function MatterCrewFaceRing({ bot, size }: { bot: BotIdentity; size: number }) {
  const id = useId();
  const path = faceShapePath(bot) ?? DISC_PATH;
  const unit = MATTER_BOT_AVATAR_VIEWBOX_SIZE / size;
  return (
    <svg className="mcb-ring" viewBox={MATTER_BOT_AVATAR_VIEWBOX} aria-hidden>
      <mask id={id} maskUnits="userSpaceOnUse" x="-80" y="-80" width="420" height="420">
        <rect className="mcb-ring-keep" x="-80" y="-80" width="420" height="420" />
        <path className="mcb-ring-drop" d={path} strokeWidth={3 * unit} />
      </mask>
      <path
        d={path}
        fill="none"
        stroke="currentColor"
        strokeWidth={7 * unit}
        strokeLinejoin="round"
        mask={`url(#${CSS.escape(id)})`}
      />
    </svg>
  );
}
