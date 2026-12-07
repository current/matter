import type {
  MatterBotConnection,
  MatterBotConnectionsState,
  MatterBotToolMode,
} from "@t3tools/contracts";

import { matterApiRequest, type MatterApiConfig } from "../../../addons/matterApi";

const path = (id: string, server?: string, suffix = "") =>
  `/api/mattr/native-bots/${encodeURIComponent(id)}/connections${
    server === undefined ? "" : `/${encodeURIComponent(server)}`
  }${suffix}`;

/** A bot's connected apps on its host: which MCP servers its chats get, and each tool's rule. */
export const matterBotConnectionsApi = {
  state: (config: MatterApiConfig, id: string) =>
    matterApiRequest<MatterBotConnectionsState>(config, path(id)),
  add: (config: MatterApiConfig, id: string, server: string) =>
    matterApiRequest<{ connection: MatterBotConnection }>(config, path(id, server), {
      method: "POST",
      body: {},
    }).then((r) => r.connection),
  refresh: (config: MatterApiConfig, id: string, server: string) =>
    matterApiRequest<{ connection: MatterBotConnection }>(config, path(id, server, "/refresh"), {
      method: "POST",
      body: {},
    }).then((r) => r.connection),
  setModes: (
    config: MatterApiConfig,
    id: string,
    server: string,
    tools: Record<string, MatterBotToolMode>,
  ) =>
    matterApiRequest<{ connection: MatterBotConnection }>(config, path(id, server), {
      method: "PATCH",
      body: { tools },
    }).then((r) => r.connection),
  remove: (config: MatterApiConfig, id: string, server: string) =>
    matterApiRequest<{ ok: true }>(config, path(id, server), { method: "DELETE" }),
};
