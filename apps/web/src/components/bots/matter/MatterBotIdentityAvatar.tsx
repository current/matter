import { defaultMatterBotAvatar } from "@t3tools/client-runtime/matter/bot-avatar";
import type { BotIdentity } from "@t3tools/contracts/matterBots";
import {
  MatterBotActivity,
  MatterBotAvatar as MatterBotAvatarSchema,
} from "@t3tools/contracts/matterNativeBots";
import * as Schema from "effect/Schema";

import type { BotAvatarProps } from "../BotAvatarRenderer";
import { MatterBotAvatar } from "./MatterBotAvatar";

const isAvatar = Schema.is(MatterBotAvatarSchema);
const isActivity = Schema.is(MatterBotActivity);

/** The face and activity the Matter Bots provider puts in a Bot's metadata. */
export function matterBotIdentityFace(bot: BotIdentity) {
  const avatar = bot.metadata["avatar"];
  const activity = bot.metadata["activity"];
  return {
    avatar: isAvatar(avatar) ? avatar : defaultMatterBotAvatar(bot.remoteBotId),
    activity: isActivity(activity) ? activity : "idle",
  };
}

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
