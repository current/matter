import { MatterBotConnectionPreview } from "@t3tools/contracts";
import * as Schema from "effect/Schema";
import type {
  MatterBotConnectionSaved,
  MatterBotConnectionsState,
  MatterBotToolMode,
} from "@t3tools/contracts";

import { matterApiRequest, type MatterApiConfig } from "../../../addons/matterApi";

const isPreview = Schema.is(MatterBotConnectionPreview);
const path = (id: string, server?: string, suffix = "") =>
  `/api/mattr/native-bots/${encodeURIComponent(id)}/connections${
    server === undefined ? "" : `/${encodeURIComponent(server)}`
  }${suffix}`;

/** A bot's connected apps on its host: which MCP servers its chats get, and each tool's rule. */
export const matterBotConnectionsApi = {
  state: (config: MatterApiConfig, id: string) =>
    matterApiRequest<MatterBotConnectionsState>(config, path(id)),
  preview: async (config: MatterApiConfig, id: string, server: string, signal: AbortSignal) => {
    const result = await matterApiRequest<unknown>(config, path(id, server, "/preview"), {
      method: "POST",
      body: {},
      signal,
    });
    return isPreview(result) && result.server === server && result.botId === id ? result : null;
  },
  add: (config: MatterApiConfig, id: string, server: string) =>
    matterApiRequest<MatterBotConnectionSaved>(config, path(id, server), {
      method: "POST",
      body: {},
    }),
  refresh: (config: MatterApiConfig, id: string, server: string) =>
    matterApiRequest<MatterBotConnectionSaved>(config, path(id, server, "/refresh"), {
      method: "POST",
      body: {},
    }),
  setModes: (
    config: MatterApiConfig,
    id: string,
    server: string,
    tools: Record<string, MatterBotToolMode>,
  ) =>
    matterApiRequest<MatterBotConnectionSaved>(config, path(id, server), {
      method: "PATCH",
      body: { tools },
    }),
  remove: (config: MatterApiConfig, id: string, server: string) =>
    matterApiRequest<{
      ok: true;
      sessionOnOlderRules?: boolean;
      serversOnOlderRules?: ReadonlyArray<string>;
    }>(config, path(id, server), {
      method: "DELETE",
    }),
};
