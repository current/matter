import {
  MatterBotConnectionHealth,
  MatterBotConnectionPreview,
  MatterBotConnectionSaved,
  MatterBotGoogleStartResult,
  type MatterBotApiInstall,
  type MatterBotConnectionSaved as MatterBotConnectionSavedType,
  type MatterBotConnectionsState,
  type MatterBotGoogleCallback,
  type MatterBotGoogleGrant,
  type MatterBotToolMode,
} from "@t3tools/contracts/matterBotConnections";
import type { MatterBotPresetInstall } from "@t3tools/contracts/matterBotMcpPresets";
import * as Schema from "effect/Schema";

import { matterApiRequest, type MatterApiConfig } from "../../../addons/matterApi";

const isPreview = Schema.is(MatterBotConnectionPreview);
const isSaved = Schema.is(MatterBotConnectionSaved);
const isGoogleStart = Schema.is(MatterBotGoogleStartResult);
const isHealth = Schema.is(MatterBotConnectionHealth);
const path = (id: string, server?: string, suffix = "") =>
  `/api/mattr/native-bots/${encodeURIComponent(id)}/connections${
    server === undefined ? "" : `/${encodeURIComponent(server)}`
  }${suffix}`;

/** A bot's connected apps on its host: MCP servers, Google OAuth, and HTTP/API connectors. */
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
    matterApiRequest<MatterBotConnectionSavedType>(config, path(id, server), {
      method: "POST",
      body: {},
    }),
  refresh: (config: MatterApiConfig, id: string, server: string) =>
    matterApiRequest<MatterBotConnectionSavedType>(config, path(id, server, "/refresh"), {
      method: "POST",
      body: {},
    }),
  health: async (config: MatterApiConfig, id: string, server: string) => {
    const result = await matterApiRequest<unknown>(config, path(id, server, "/health"), {
      method: "POST",
      body: {},
    });
    if (!isHealth(result)) throw new Error("Invalid connection health response");
    return result;
  },
  googleStart: async (config: MatterApiConfig, id: string, grant: MatterBotGoogleGrant) => {
    const result = await matterApiRequest<unknown>(config, `${path(id)}/google/start`, {
      method: "POST",
      body: grant,
    });
    if (!isGoogleStart(result)) throw new Error("Invalid Google OAuth start response");
    return result;
  },
  googleFinish: async (config: MatterApiConfig, id: string, callback: MatterBotGoogleCallback) => {
    const result = await matterApiRequest<unknown>(config, `${path(id)}/google/finish`, {
      method: "POST",
      body: callback,
    });
    if (!isSaved(result)) throw new Error("Invalid Google OAuth finish response");
    return result;
  },
  installPreset: (config: MatterApiConfig, id: string, input: MatterBotPresetInstall) =>
    matterApiRequest<unknown>(config, path(id) + "/preset/install", {
      method: "POST",
      body: input,
    }),
  installApi: async (config: MatterApiConfig, id: string, input: MatterBotApiInstall) => {
    const result = await matterApiRequest<unknown>(config, `${path(id)}/api/install`, {
      method: "POST",
      body: input,
    });
    if (!isSaved(result)) throw new Error("Invalid API connector install response");
    return result;
  },
  setModes: (
    config: MatterApiConfig,
    id: string,
    server: string,
    tools: Record<string, MatterBotToolMode>,
  ) =>
    matterApiRequest<MatterBotConnectionSavedType>(config, path(id, server), {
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
