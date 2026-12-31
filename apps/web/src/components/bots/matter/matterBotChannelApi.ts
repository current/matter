import type {
  MatterBotChannelSettingsRequest,
  MatterBotChannelStatus,
} from "@t3tools/contracts/matterBotChannels";

import { matterApiRequest, type MatterApiConfig } from "../../../addons/matterApi";

const bot = (channel: "telegram" | "discord", id: string) =>
  `/api/mattr/native-bots/${encodeURIComponent(id)}/${channel}`;

/** Per-bot Telegram/Discord settings. Tokens are write-only: no route returns them. */
export const matterBotChannelApi = {
  status: (
    config: MatterApiConfig,
    channel: "telegram" | "discord",
    id: string,
    signal?: AbortSignal,
  ) => matterApiRequest<MatterBotChannelStatus>(config, bot(channel, id), signal ? { signal } : {}),
  connect: (config: MatterApiConfig, channel: "telegram" | "discord", id: string, token: string) =>
    matterApiRequest<MatterBotChannelStatus>(config, `${bot(channel, id)}/token`, {
      method: "POST",
      body: { token },
    }),
  disconnect: (config: MatterApiConfig, channel: "telegram" | "discord", id: string) =>
    matterApiRequest<MatterBotChannelStatus>(config, `${bot(channel, id)}/disconnect`, {
      method: "POST",
    }),
  reconnect: (config: MatterApiConfig, channel: "telegram" | "discord", id: string) =>
    matterApiRequest<MatterBotChannelStatus>(config, `${bot(channel, id)}/reconnect`, {
      method: "POST",
    }),
  saveSettings: (
    config: MatterApiConfig,
    channel: "telegram" | "discord",
    id: string,
    input: MatterBotChannelSettingsRequest,
  ) =>
    matterApiRequest<MatterBotChannelStatus>(config, bot(channel, id), {
      method: "POST",
      body: input,
    }),
};
