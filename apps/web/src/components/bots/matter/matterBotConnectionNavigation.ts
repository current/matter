import { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import { MatterBotConnection } from "@t3tools/contracts/matterBotConnections";
import { MatterBot } from "@t3tools/contracts/matterNativeBots";
import { linkOptions, type HistoryState } from "@tanstack/react-router";
import * as Schema from "effect/Schema";

const ConnectionSetup = Schema.Struct({
  environmentId: EnvironmentId,
  botId: MatterBot.fields.id,
  name: MatterBot.fields.name,
  topic: Schema.optional(Schema.String),
  server: Schema.optionalKey(MatterBotConnection.fields.server),
});
export type ConnectionSetup = typeof ConnectionSetup.Type;
const isConnectionSetup = Schema.is(ConnectionSetup);

const ConnectionIntent = Schema.Struct({
  kind: Schema.Literals(["apps", "mcp", "google", "api"]),
  googleService: Schema.optionalKey(Schema.Literals(["gmail", "calendar"])),
  server: Schema.optionalKey(Schema.String),
});
export type ConnectionIntent = typeof ConnectionIntent.Type;
const isConnectionIntent = Schema.is(ConnectionIntent);
export const CONNECTIONS_TARGET = "bot-connections";

declare module "@tanstack/react-router" {
  interface HistoryState {
    matterBotConnections?: ConnectionSetup;
    matterBotConnectionIntent?: ConnectionIntent;
  }
}

export function botConnectionIntent(location: {
  hash: string;
  state: HistoryState;
}): ConnectionIntent | null {
  const intent = location.state.matterBotConnectionIntent;
  return location.hash === CONNECTIONS_TARGET && isConnectionIntent(intent) ? intent : null;
}

// Only this history entry carries the way back. A copied Tools URL has no return destination.
export function hostToolsLink(environmentId: EnvironmentId, setup?: ConnectionSetup) {
  return linkOptions({
    to: "/settings/tools",
    search: { machine: environmentId },
    hash: "mcp-servers",
    state: setup ? { matterBotConnections: setup } : {},
  });
}

export function botConnectionReviewLink(
  state: HistoryState,
  machine: string | undefined,
  environmentId: EnvironmentId | undefined,
) {
  const setup = state.matterBotConnections;
  if (!isConnectionSetup(setup) || setup.environmentId !== machine || machine !== environmentId)
    return null;
  return linkOptions({
    to: "/bots/matter/$botId",
    params: { botId: setup.botId },
    search: { environmentId: setup.environmentId, tab: "settings", topic: setup.topic },
    state: { matterBotConnections: setup },
    hash: CONNECTIONS_TARGET,
    hashScrollIntoView: false,
    replace: true,
  });
}

// The outgoing Tools entry can already be current while the bot page is still mounted.
export function botConnectionReview(
  location: { hash: string; state: HistoryState },
  current: ConnectionSetup,
) {
  const origin = location.state.matterBotConnections;
  return location.hash === CONNECTIONS_TARGET &&
    isConnectionSetup(origin) &&
    origin.environmentId === current.environmentId &&
    origin.botId === current.botId &&
    origin.topic === current.topic
    ? origin
    : null;
}

export const finishBotConnectionReview = linkOptions({
  from: "/bots/matter/$botId",
  to: ".",
  search: true,
  hash: "",
  state: {},
  replace: true,
  resetScroll: false,
});
