import { defaultMatterBotAvatar } from "@t3tools/client-runtime/matter/bot-avatar";
import {
  MatterBotActivity,
  MatterBotAvatar as MatterBotAvatarSchema,
  type BotIdentity,
} from "@t3tools/contracts";
import * as Schema from "effect/Schema";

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
