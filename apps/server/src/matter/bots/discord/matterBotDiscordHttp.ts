import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { makeChannelSettingsRoutes } from "../channels/matterBotChannelHttp.ts";
import * as Discord from "./MatterBotDiscordService.ts";

/** Bot Discord settings; ingress is the gateway socket, so there is no public webhook route. */
export const layer = Layer.unwrap(
  Effect.gen(function* () {
    const discord = yield* Discord.MatterBotDiscordService;
    return makeChannelSettingsRoutes({ channel: "discord", service: discord });
  }),
);
