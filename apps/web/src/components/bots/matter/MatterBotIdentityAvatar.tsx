import type { BotAvatarProps } from "../BotAvatarRenderer";
import { MatterBotAvatar } from "./MatterBotAvatar";
import { matterBotIdentityFace } from "./matterBotIdentityFace";

export { matterBotIdentityFace };

/** A Matter Bot in Bots surfaces (Crew rows), drawn from its own avatar rather than the generic disc. */
export function MatterBotIdentityAvatar({ bot, size, still, className }: BotAvatarProps) {
  const face = matterBotIdentityFace(bot);
  return (
    <MatterBotAvatar
      avatar={face.avatar}
      activity={face.activity}
      identity={bot.remoteBotId}
      size={size}
      still={still && face.activity === "idle"}
      className={className}
    />
  );
}
