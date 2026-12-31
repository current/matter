import type {
  MatterBotSlackChannel,
  MatterBotSlackStatus,
  MatterBotSlackTokensRequest,
} from "@t3tools/contracts/matterBotSlack";

import { matterApiRequest, type MatterApiConfig } from "../../../addons/matterApi";

const ACCOUNT = "/api/mattr/bot-slack";
const bot = (id: string) => `/api/mattr/native-bots/${encodeURIComponent(id)}/slack`;

/** Bot Slack on the bots' host. Both tokens are write-only: no route returns them. */
export const matterBotSlackApi = {
  status: (config: MatterApiConfig) => matterApiRequest<MatterBotSlackStatus>(config, ACCOUNT),
  saveTokens: (config: MatterApiConfig, tokens: MatterBotSlackTokensRequest) =>
    matterApiRequest<MatterBotSlackStatus>(config, `${ACCOUNT}/tokens`, {
      method: "POST",
      body: tokens,
    }),
  reconnect: (config: MatterApiConfig) =>
    matterApiRequest<MatterBotSlackStatus>(config, `${ACCOUNT}/reconnect`, {
      method: "POST",
      body: {},
    }),
  setDefaultBot: (config: MatterApiConfig, botId: string | null) =>
    matterApiRequest<MatterBotSlackStatus>(config, `${ACCOUNT}/default-bot`, {
      method: "POST",
      body: { botId },
    }),
  channels: (config: MatterApiConfig) =>
    matterApiRequest<{ channels: MatterBotSlackChannel[] }>(config, `${ACCOUNT}/channels`).then(
      (r) => r.channels,
    ),
  botChannels: (config: MatterApiConfig, id: string) =>
    matterApiRequest<{ channels: string[] }>(config, bot(id)).then((r) => r.channels),
  /** One channel on or off; the answer is the bot's whole list after the change. */
  setBotChannel: (config: MatterApiConfig, id: string, channel: string, listen: boolean) =>
    matterApiRequest<{ channels: string[] }>(config, bot(id), {
      method: "POST",
      body: { channel, listen },
    }).then((r) => r.channels),
};
