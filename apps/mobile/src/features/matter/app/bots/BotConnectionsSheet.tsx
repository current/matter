import {
  AuthOrchestrationOperateScope,
  AuthOrchestrationReadScope,
  AuthSettingsWriteScope,
  AuthProvidersManageScope,
} from "@t3tools/contracts/auth";
import {
  isHostManagedBotConnection,
  parseGoogleBotConnection,
  type MatterBotApiInstall,
  type MatterBotConnection,
  type MatterBotConnectionPreview,
  type MatterBotConnectionsState,
  type MatterBotGoogleCallback,
  type MatterBotGoogleGrant,
  type MatterBotToolMode,
} from "@t3tools/contracts/matterBotConnections";
import { parseBotPresetServer } from "@t3tools/contracts/matterBotMcpPresets";
import { isGmailSearch, type BotAppMatch } from "@t3tools/client-runtime/matter/bot-app-search";
import {
  connectCardTarget,
  describeBotConnection,
  parseGoogleCallbackInput,
  validateApiConnectorDraft,
  type ApiConnectorValidationError,
} from "@t3tools/shared/matterBotConnections";
import { MATTER_GOOGLE_GUIDE_URL } from "@t3tools/shared/matterLinks";
import { botMcpProviderInfo } from "@t3tools/shared/matterBotGrantsCopy";
import { useGT, useMessages } from "gt-react-native";
import { useState, useEffect, useRef } from "react";
import { AppState, Keyboard, Linking } from "react-native";

import { useStableCallback } from "../../../../lib/useStableCallback";
import * as Dialog from "../../../../components/ui/Dialog";
import { RefreshControl } from "../../../../components/ui/RefreshControl";
import { createV5StackNavigator } from "../../../../native/createV5StackNavigator";
import { ShellBarItemsContext } from "../../../../native/header-shell-items";
import { useEnvironmentServerConfig } from "../../../../state/entities";
import { useEnvironmentScope, useEnvironmentSessionId } from "../../../../state/session";
import { useWorkspaceEnvironments } from "../../../../state/workspace";
import {
  botConnections,
  filterServers,
  filterTools,
  serverAccess,
  type ConnectionOwner,
  type ConnectionChange,
} from "../api/matterBotConnections";
import { useMachineBot, type MachineBot } from "../api/matterBots";
import {
  useMatterNavigation,
  useMatterRoute,
  type MatterRootParamList,
} from "../navigation/matterRoutes";
import { pageOptions } from "../navigation/matterScreenOptions";
import {
  MMenuRow,
  MSegmentedRow,
  MTextFieldRow,
  type MChoice,
} from "../settings/kit/MSettingsRows";
import { MRow, MSection, type MRowIcon } from "../ui/MList";
import { MGroupedScreen } from "../ui/MScreen";
import { BotPresetApps } from "./BotPresetApps";
import { BotConnectionsStatus } from "./BotConnectionsStatus";
import { useConnectionResource } from "./BotConnectionsResource";
import { MatterBotAvatar } from "./avatar/MatterBotAvatar";
import { BotConnectionsGmail, useBotGmail } from "./BotConnectionsGmail";
import { describeBotError } from "./botErrors";
import { useDraftHoldsLinks } from "../../../../native/presentedRoutes";

type ConnectionPages = {
  Connections: undefined;
  Server: { server: string };
  GoogleSetup: { service?: "gmail" | "calendar" } | undefined;
  ApiSetup: undefined;
  PresetApps: { query: string } | undefined;
};
type McpProviderInfo = ReturnType<typeof botMcpProviderInfo>;
const Stack = createV5StackNavigator<ConnectionPages>();
/** As often as the Mac asks whether a working session has ended. */
const OLDER_RULES_POLL_MS = 5000;

export function BotConnectionsSheet() {
  const gt = useGT();
  const { params } = useMatterRoute<MatterRootParamList, "BotConnections">();
  const entry = useMachineBot(params.environmentId, params.botId);
  const id = entry?.environmentId ?? null;
  const connected = useWorkspaceEnvironments().some(
    (env) => env.environmentId === id && env.connectionState === "connected",
  );
  const read = useEnvironmentScope(id, AuthOrchestrationReadScope);
  const operate = useEnvironmentScope(id, AuthOrchestrationOperateScope);
  const settings = useEnvironmentScope(id, AuthSettingsWriteScope);
  const session = useEnvironmentSessionId(id);
  const navigation = useMatterNavigation();
  if (!entry || !connected || !read) {
    return (
      <MGroupedScreen>
        <MSection>
          <MRow
            title={gt`Connections Unavailable`}
            subtitle={
              !entry || !connected
                ? gt`Check that the bot and its machine are available.`
                : gt`This device can’t read bots on this machine.`
            }
          />
          <MRow action title={gt`Done`} accessory="none" onPress={() => navigation.goBack()} />
        </MSection>
      </MGroupedScreen>
    );
  }
  const { bot } = entry;
  return (
    <ConnectionStack
      key={JSON.stringify([
        id,
        bot.id,
        bot.projectId,
        bot.mainThreadId,
        bot.providerInstanceId,
        bot.enabled,
        session,
        operate,
        settings,
      ])}
      entry={entry}
      operate={operate && settings}
      settings={settings}
      initialServer={params.server}
    />
  );
}

function ConnectionStack({
  entry,
  operate,
  settings,
  initialServer,
}: {
  readonly entry: MachineBot;
  readonly operate: boolean;
  readonly settings: boolean;
  readonly initialServer?: string | undefined;
}) {
  const gt = useGT();
  const messages = useMessages();
  const navigation = useMatterNavigation();
  const { environmentId, bot, machineLabel } = entry;
  const config = useEnvironmentServerConfig(environmentId);
  const manage = useEnvironmentScope(environmentId, AuthProvidersManageScope);
  const driver =
    config?.providers.find((entry) => entry.instanceId === bot.providerInstanceId)?.driver ??
    config?.settings?.providerInstances[bot.providerInstanceId]?.driver;
  const owner: ConnectionOwner = { environmentId, botId: bot.id };
  const mcp = useConnectionResource(() => botConnections.read(owner));
  const state = mcp.value;
  const provider = botMcpProviderInfo(driver, messages, state);
  const older = state?.sessionOnOlderRules === true;
  const recheck = useStableCallback(mcp.recheck);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- asks the bot's host until its working session ends, which no event reports here
  useEffect(() => {
    if (!older) return;
    const timer = setInterval(() => {
      if (AppState.currentState === "active") void recheck();
    }, OLDER_RULES_POLL_MS);
    return () => clearInterval(timer);
  }, [older, recheck]);
  const gmail = useBotGmail(owner, settings, !bot.enabled);
  const reload = () => {
    mcp.reload();
    gmail.reload();
  };
  const change = (server: string, action: ConnectionChange) => {
    if (!state || !operate || mcp.busy) return;
    void mcp.save(() => botConnections.change(owner, state, server, action));
  };
  const finishGoogle = async (callback: MatterBotGoogleCallback) => {
    if (!state || !operate || mcp.busy) return false;
    return (await mcp.save(() => botConnections.googleFinish(owner, state, callback))).ok;
  };
  const installApi = async (input: MatterBotApiInstall) => {
    if (!state || !operate || mcp.busy) return false;
    return (await mcp.save(() => botConnections.installApi(owner, state, input))).ok;
  };
  const initialTarget = initialServer ? connectCardTarget(initialServer) : null;
  const unavailable = <BotConnectionsStatus {...mcp} header={gt`Connections`} />;
  return (
    <ShellBarItemsContext value={null}>
      <Stack.Navigator initialRouteName="Connections">
        <Stack.Screen
          name="Connections"
          options={{
            ...pageOptions(gt`Connections`),
            unstable_headerRightItems: () => [
              {
                type: "button",
                label: gt`Done`,
                variant: "done",
                onPress: () => navigation.goBack(),
              },
            ],
          }}
        >
          {({ navigation: stack }) => (
            <MGroupedScreen
              keyboard
              refreshControl={
                <RefreshControl
                  refreshing={mcp.refreshing || gmail.refreshing}
                  onRefresh={reload}
                />
              }
            >
              <MSection>
                <MRow
                  title={bot.name}
                  subtitle={machineLabel}
                  leading={
                    <MatterBotAvatar
                      identity={bot.id}
                      avatar={bot.avatar}
                      activity={bot.activity}
                      size={40}
                      motion="static"
                    />
                  }
                />
                {!bot.enabled ? (
                  <MRow
                    title={gt`Bot Paused`}
                    subtitle={gt`Resume the bot to grant access or refresh tools.`}
                  />
                ) : null}
                {!operate ? (
                  <MRow
                    title={gt`Read-Only Connections Access`}
                    subtitle={gt`This device can view connections but can’t change them.`}
                  />
                ) : null}
                {older ? (
                  <MRow
                    title={gt`${{ name: bot.name }} is working now`}
                    subtitle={gt`Changes here apply from its next message after this work ends.`}
                  />
                ) : null}
              </MSection>
              {state ? (
                <ServerList
                  state={state}
                  name={bot.name}
                  provider={provider}
                  open={(server) => {
                    Keyboard.dismiss();
                    stack.push("Server", { server });
                  }}
                />
              ) : (
                unavailable
              )}
              {state && operate && bot.enabled ? (
                <MSection
                  header={gt`Add Connection`}
                  footer={
                    initialTarget?.kind === "google"
                      ? gt`Requested from chat: connect ${{ app: initialTarget.service === "gmail" ? "Gmail" : "Google Calendar" }} under Apps.`
                      : initialTarget?.kind === "api"
                        ? gt`Requested from chat: add an HTTP / API connector below.`
                        : undefined
                  }
                >
                  <MRow
                    title={gt`Apps`}
                    subtitle={gt`Gmail, Google Calendar, Notion, Linear and more`}
                    icon={{ glyph: "addons" }}
                    onPress={() => {
                      Keyboard.dismiss();
                      stack.push(
                        "PresetApps",
                        initialTarget?.kind === "google"
                          ? {
                              query:
                                initialTarget.service === "gmail" ? "Gmail" : "Google Calendar",
                            }
                          : undefined,
                      );
                    }}
                  />
                  <MRow
                    title={gt`Add HTTP / API Connector`}
                    subtitle={gt`REST, OpenAPI, or GraphQL with encrypted credentials`}
                    icon={{ glyph: "browser" }}
                    onPress={() => {
                      Keyboard.dismiss();
                      stack.push("ApiSetup");
                    }}
                  />
                </MSection>
              ) : null}
              {settings ? (
                <BotConnectionsGmail
                  host={machineLabel}
                  gmail={gmail}
                  owner={owner}
                  name={bot.name}
                  paused={!bot.enabled}
                >
                  {state?.connections.map(({ server, tools, listError }) => {
                    const google = parseGoogleBotConnection(server);
                    if (google?.service !== "gmail") return null;
                    return (
                      <MRow
                        key={server}
                        title={google.email}
                        subtitle={
                          listError
                            ? gt`Reconnect Google account`
                            : tools.some((tool) => tool.readOnly === false)
                              ? gt`Read & Write`
                              : gt`Read Only`
                        }
                        onPress={() => stack.push("Server", { server })}
                      />
                    );
                  })}
                </BotConnectionsGmail>
              ) : (
                <MSection header={gt`Gmail`}>
                  <MRow
                    title={gt`Settings Access Required`}
                    subtitle={gt`To view Gmail accounts, this device needs permission to change settings on the bot’s machine.`}
                  />
                </MSection>
              )}
            </MGroupedScreen>
          )}
        </Stack.Screen>
        <Stack.Screen
          name="Server"
          options={({ route }) => pageOptions(describeBotConnection(route.params.server).label)}
        >
          {({ route, navigation: stack }) => (
            <MGroupedScreen
              keyboard
              refreshControl={<RefreshControl refreshing={mcp.refreshing} onRefresh={mcp.reload} />}
            >
              {state ? (
                <ServerDetail
                  owner={owner}
                  state={state}
                  provider={provider}
                  server={route.params.server}
                  name={bot.name}
                  paused={!bot.enabled}
                  operate={operate && (manage || !parseBotPresetServer(route.params.server))}
                  busy={mcp.busy}
                  change={(action) => change(route.params.server, action)}
                  reconnect={
                    isHostManagedBotConnection(route.params.server)
                      ? () => {
                          const info = describeBotConnection(route.params.server);
                          if (info.kind === "google") {
                            stack.push("GoogleSetup", {
                              service: info.googleService ?? "gmail",
                            });
                          } else if (info.kind === "api") {
                            stack.push("ApiSetup");
                          } else {
                            stack.push("PresetApps", {
                              query: parseBotPresetServer(route.params.server)?.id ?? "",
                            });
                          }
                        }
                      : undefined
                  }
                />
              ) : (
                unavailable
              )}
            </MGroupedScreen>
          )}
        </Stack.Screen>
        <Stack.Screen name="PresetApps" options={pageOptions(gt`Apps`)}>
          {({ route, navigation: stack }) => (
            <MGroupedScreen
              keyboard
              refreshControl={<RefreshControl refreshing={mcp.refreshing} onRefresh={mcp.reload} />}
            >
              {state && operate && bot.enabled ? (
                <BotPresetApps
                  initialQuery={route.params?.query ?? ""}
                  owner={owner}
                  state={state}
                  disabled={mcp.busy}
                  presetsEnabled={manage && state.presetInstall === true}
                  onConnectGoogle={(service) => {
                    Keyboard.dismiss();
                    stack.push("GoogleSetup", { service });
                  }}
                  onOpenCustom={() => {
                    Keyboard.dismiss();
                    stack.push("ApiSetup");
                  }}
                  onConnected={() => {
                    mcp.reload();
                    if (stack.canGoBack()) stack.goBack();
                  }}
                />
              ) : (
                unavailable
              )}
            </MGroupedScreen>
          )}
        </Stack.Screen>
        <Stack.Screen name="GoogleSetup" options={pageOptions(gt`Connect Google`)}>
          {({ route, navigation: stack }) => (
            <MGroupedScreen keyboard>
              <GoogleSetupScreen
                owner={owner}
                host={machineLabel}
                configured={state === null || state.googleConfigured === true}
                initialService={route.params?.service ?? "gmail"}
                busy={mcp.busy || !state}
                onFinish={async (callback) => {
                  const ok = await finishGoogle(callback);
                  if (ok) stack.goBack();
                }}
                onReload={async (service, automatic) => {
                  const result = await mcp.refresh();
                  if (!result.ok) return;
                  const updated = result.value.connections.some(
                    (item) =>
                      describeBotConnection(item.server).googleService === service &&
                      !state?.connections.some(
                        (before) =>
                          before.server === item.server && before.updatedAt === item.updatedAt,
                      ),
                  );
                  if (!stack.isFocused()) return;
                  if (updated) stack.goBack();
                  else if (!automatic)
                    Dialog.alert(
                      gt`Couldn’t Finish Google Sign-In`,
                      gt`No new connection found. Finish signing in with Google and try again.`,
                    );
                }}
              />
              {mcp.failure ? unavailable : null}
            </MGroupedScreen>
          )}
        </Stack.Screen>
        <Stack.Screen name="ApiSetup" options={pageOptions(gt`HTTP / API Connector`)}>
          {({ navigation: stack }) => (
            <MGroupedScreen keyboard>
              <ApiSetupScreen
                host={machineLabel}
                busy={mcp.busy || !state}
                onInstall={async (input) => {
                  const ok = await installApi(input);
                  if (ok) stack.goBack();
                }}
              />
              {mcp.failure ? unavailable : null}
            </MGroupedScreen>
          )}
        </Stack.Screen>
      </Stack.Navigator>
    </ShellBarItemsContext>
  );
}

/** What the bot gets from a connection now: `state` is said only when something is in the way. */
function accessWords(
  gt: ReturnType<typeof useGT>,
  state: MatterBotConnectionsState,
  connection: MatterBotConnection,
  provider: McpProviderInfo,
): { readonly state: string | null; readonly detail: string } {
  const pending = state.serversOnOlderRules?.includes(connection.server);
  const access = serverAccess(state, connection);
  if (provider.savedOnly && access !== "missing" && access !== "disabled") {
    return { state: gt`Not supported`, detail: gt`Grant saved` };
  }
  const signIn = connection.listErrorKind === "sign_in" ? gt`Sign-in needed to list tools` : null;
  switch (access) {
    case "missing":
      return { state: gt`Not available`, detail: gt`Removed from your MCP servers` };
    case "disabled":
      return { state: gt`Not available`, detail: gt`Turned off in your MCP servers` };
    case "sign_in":
      return { state: gt`Not available`, detail: gt`Needs sign-in` };
    case "blocked":
      return {
        state: pending ? gt`Left out of new sessions` : gt`Left out`,
        detail: gt`An Off rule blocks the whole server`,
      };
    case "unlisted":
      return signIn
        ? { state: signIn, detail: gt`Grant saved` }
        : { state: null, detail: gt`Grant saved · Tools not listed` };
    case "whole":
      return {
        state: null,
        detail: pending ? gt`Whole server allowed in new sessions` : gt`Whole server allowed`,
      };
    case "rules": {
      const counts = { off: 0, ask: 0, allow: 0 };
      for (const tool of connection.tools) counts[tool.mode]++;
      const rules = gt`Allow ${{ allow: counts.allow }} · Ask ${{ ask: counts.ask }} · Off ${{ off: counts.off }}`;
      return signIn
        ? { state: signIn, detail: gt`Last list: ${{ rules }}` }
        : { state: null, detail: rules };
    }
  }
}

/** The Mac's glyph for each kind of connection, amber while something is in the way. */
function connectionGlyph(info: ReturnType<typeof describeBotConnection>, needs: boolean): MRowIcon {
  const tone = needs ? { tone: "needs" as const } : {};
  if (info.kind === "google" && info.googleService === "calendar")
    return { name: "calendar", ...tone };
  return {
    glyph: info.kind === "google" ? "email" : info.kind === "api" ? "browser" : "addons",
    ...tone,
  };
}

function ServerList({
  state,
  provider,
  name,
  open,
}: {
  readonly state: MatterBotConnectionsState;
  readonly name: string;
  readonly provider: McpProviderInfo;
  readonly open: (server: string) => void;
}) {
  const gt = useGT();
  const [query, setQuery] = useState("");
  const { attached, other, searchable, evidence } = filterServers(state, query);
  const hint = (match: BotAppMatch | undefined) =>
    match?.kind === "tool"
      ? gt`Last listed · ${{ tool: match.name }}`
      : match?.kind === "workspace"
        ? gt`Possible Google Workspace match. App support is unconfirmed.`
        : match?.kind === "name"
          ? gt`Matched the server name or address`
          : null;
  return (
    <>
      {searchable ? (
        <MSection header={gt`Search Apps, Servers and Tools`} footer={provider.note}>
          <MTextFieldRow
            search
            value={query}
            onChangeText={setQuery}
            placeholder={gt`Search Apps, Servers and Tools`}
            accessibilityLabel={gt`Search Apps, Servers and Tools`}
          />
          {isGmailSearch(query) ? (
            <MRow
              title={gt`Gmail`}
              subtitle={gt`Use the Gmail section below for inbox permissions. MCP servers have separate access.`}
            />
          ) : null}
          {!attached.length && !other.length ? (
            <MRow
              title={gt`No Matching Servers`}
              subtitle={gt`To add an app, configure its server in Settings → MCP servers on the bot’s machine.`}
            />
          ) : null}
        </MSection>
      ) : null}
      {attached.length || !searchable || !query.trim() ? (
        <MSection header={gt`Connections`} footer={searchable ? null : provider.note}>
          {state.connections.length === 0 ? (
            <MRow
              title={gt`No connections yet`}
              subtitle={gt`Add an app, a Google account, an MCP server or an API that ${{ name }} may use.`}
            />
          ) : null}
          {attached.map((connection) => {
            const server = connection.server;
            const info = describeBotConnection(server);
            const access = serverAccess(state, connection);
            const words = accessWords(gt, state, connection, provider);
            const issue =
              connection.listError !== null &&
              connection.listErrorKind !== "sign_in" &&
              access !== "missing" &&
              access !== "disabled";
            return (
              <MRow
                key={server}
                title={info.label}
                icon={connectionGlyph(info, words.state !== null)}
                detailColor="secondaryInk"
                subtitle={[
                  info.detail,
                  [words.state, words.detail].filter(Boolean).join(" · "),
                  hint(evidence.get(server)),
                  issue ? gt`Couldn’t refresh tools` : null,
                ]
                  .filter(Boolean)
                  .join("\n")}
                onPress={() => open(server)}
              />
            );
          })}
        </MSection>
      ) : null}
      {other.length > 0 ? (
        <MSection header={gt`Other MCP Servers`}>
          {other.map(({ name, enabled }) =>
            enabled ? (
              <MRow
                key={name}
                title={name}
                subtitle={hint(evidence.get(name))}
                onPress={() => open(name)}
              />
            ) : (
              <MRow key={name} title={name} subtitle={gt`Turned off in Settings → MCP servers`} />
            ),
          )}
        </MSection>
      ) : null}
    </>
  );
}

function listingFailure(gt: ReturnType<typeof useGT>, connection: MatterBotConnection) {
  if (parseBotPresetServer(connection.server) && connection.listError) return connection.listError;
  switch (connection.listErrorKind) {
    case "sign_in": {
      const { kind } = describeBotConnection(connection.server);
      if (kind === "google") return gt`Reconnect Google account`;
      if (kind === "api") return gt`Reinstall API Connector`;
      return gt`Sign in under Settings → MCP servers on the bot’s machine, then refresh tools.`;
    }
    case "timeout":
      return gt`The server took too long to respond.`;
    case "stopped":
      return gt`The server stopped before it listed its tools.`;
    case "unreachable":
      return gt`The bot’s machine couldn’t reach the server.`;
    default:
      return gt`Check the server on the bot’s machine, then refresh tools.`;
  }
}

const TOOL_PAGE_SIZE = 30;

/** About the two lines the Mac shows of a tool's own description. */
function shortDescription(text: string | null | undefined) {
  const line = text?.replace(/\s+/g, " ").trim() ?? "";
  return line.length > 120 ? `${line.slice(0, 119).trimEnd()}…` : line;
}

function ServerDetail({
  owner,
  state,
  provider,
  server,
  name,
  paused,
  operate,
  busy,
  change,
  reconnect,
}: {
  readonly state: MatterBotConnectionsState;
  readonly provider: McpProviderInfo;
  readonly owner: ConnectionOwner;
  readonly server: string;
  readonly name: string;
  readonly paused: boolean;
  readonly operate: boolean;
  readonly busy: boolean;
  readonly change: (action: ConnectionChange) => void;
  readonly reconnect?: (() => void) | undefined;
}) {
  const gt = useGT();
  const [query, setQuery] = useState("");
  const [limit, setLimit] = useState(TOOL_PAGE_SIZE);
  const [filter, setFilter] = useState<MatterBotToolMode | "all">("all");
  const [check, setCheck] = useState<{
    connection: MatterBotConnection;
    result: "checking" | boolean;
  } | null>(null);
  const info = describeBotConnection(server);
  const hostManaged = isHostManagedBotConnection(server);
  const connection = state.connections.find((item) => item.server === server);
  const enabled = state.servers.find((item) => item.name === server)?.enabled;
  const health = check && check.connection === connection ? check.result : null;
  const checkHealth = async () => {
    if (!connection || !operate || paused || busy || health === "checking") return;
    setCheck({ connection, result: "checking" });
    try {
      const { ready } = await botConnections.health(owner, server);
      setCheck({ connection, result: ready });
    } catch (error) {
      setCheck(null);
      Dialog.alert(gt`Couldn’t Check Health`, describeBotError(error, gt));
    }
  };
  const unlisted = state.unlistedToolsAsk
    ? gt`Unlisted tools ask first.`
    : gt`Unlisted tools follow the bot’s approval mode.`;
  const defaults = state.perTool
    ? gt`New tools marked read-only run without asking. Other new tools ask first.`
    : gt`Matter can share only the whole server. Off excludes it. Ask and Allow don’t limit access.`;
  const guidance = provider.savedOnly
    ? provider.note
    : [provider.note, defaults, unlisted].filter(Boolean).join(" ");
  const canList = enabled && operate && !paused;
  const [preview, setPreview] = useState<{
    base: MatterBotConnectionsState;
    value: MatterBotConnectionPreview | "loading" | null;
  } | null>(null);
  const request = useRef<{ controller: AbortController; base: MatterBotConnectionsState } | null>(
    null,
  );
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- cancel an explicit tool check when this screen closes or its host, session or grant changes.
  useEffect(
    () => () => {
      if (request.current?.base !== state) return;
      request.current.controller.abort();
      request.current = null;
    },
    [state],
  );
  const canCheck = canList && !hostManaged && state.canPreviewTools === true && !connection;
  const checked = canCheck && preview?.base === state ? preview.value : undefined;
  const checking = checked === "loading";
  const inspect = async () => {
    if (!canCheck || busy || request.current) return;
    const controller = new AbortController();
    request.current = { base: state, controller };
    setPreview({ base: state, value: "loading" });
    const value = await botConnections.preview(owner, server, controller.signal).catch(() => null);
    if (controller.signal.aborted) return;
    request.current = null;
    setPreview({ base: state, value });
  };
  const pending = state.serversOnOlderRules?.includes(server);
  const access = connection ? serverAccess(state, connection) : null;
  const words = connection ? accessWords(gt, state, connection, provider) : null;
  const headline = words?.state ?? words?.detail ?? gt`Not added`;
  const blockers = connection?.tools.filter((tool) => tool.mode === "off") ?? [];
  const blockedBy = blockers
    .slice(0, 3)
    .map((tool) => tool.title || tool.name)
    .join(", ");
  const choices: readonly MChoice<MatterBotToolMode>[] = [
    {
      value: "allow",
      label: gt`Allow`,
      description: state.perTool
        ? gt`Run without asking.`
        : gt`Saved for models with per-tool rules.`,
    },
    {
      value: "ask",
      label: gt`Ask`,
      description: state.perTool
        ? gt`Ask before every use.`
        : gt`Saved for models with per-tool rules.`,
    },
    {
      value: "off",
      label: gt`Off`,
      description: provider.savedOnly
        ? gt`Saved for other providers.`
        : state.perTool
          ? gt`Hide this tool.`
          : gt`Stop Matter from sharing this server.`,
    },
  ];
  const searchable = connection && connection.tools.length >= 8;
  const tools = !connection
    ? []
    : searchable
      ? filterTools(connection.tools, query, filter)
      : connection.tools;
  return (
    <>
      <MSection header={gt`Access for ${{ name }}`} footer={enabled ? guidance : provider.note}>
        <MRow
          title={headline}
          icon={connectionGlyph(info, !!words?.state)}
          detailColor="secondaryInk"
          accessory={busy ? "spinner" : "none"}
          subtitle={[
            words?.state ? words.detail : null,
            pending || (state.sessionOnOlderRules && !state.serversOnOlderRules)
              ? gt`Changes here apply from its next message after this work ends.`
              : null,
          ]
            .filter(Boolean)
            .join("\n")}
        />
        {access === "blocked" && !provider.savedOnly ? (
          <MRow
            title={gt`Off Rules`}
            detailColor="secondaryInk"
            subtitle={
              blockers.length > 3
                ? gt`Matter leaves out ${{ server: info.label }} because of the Off setting on ${{ tools: blockedBy }} and ${{ count: blockers.length - 3 }} more.`
                : gt`Matter leaves out ${{ server: info.label }} because of the Off setting on ${{ tools: blockedBy }}.`
            }
          />
        ) : null}
        {paused ? (
          <MRow
            title={gt`Bot Paused`}
            subtitle={gt`Resume the bot to grant access or refresh tools.`}
          />
        ) : null}
        {!operate ? <MRow title={gt`This device can only view these settings.`} /> : null}
        {enabled && connection && connection.listError !== null ? (
          <MRow
            title={
              connection.tools.length ? gt`Showing the Last Tool List` : gt`Couldn’t List Tools`
            }
            subtitle={listingFailure(gt, connection)}
          />
        ) : null}
        {canCheck ? (
          <MRow
            action
            title={checking ? gt`Checking Tools…` : gt`Check Tools`}
            disabled={busy || checking}
            subtitle={gt`This may start or contact the server. It won’t grant access.`}
            accessory={checking ? "spinner" : "none"}
            onPress={() => void inspect()}
          />
        ) : null}
        {connection && operate && !paused ? (
          <MRow
            action
            title={gt`Check Health`}
            value={health === true ? gt`Ready` : health === false ? gt`Needs attention` : undefined}
            detailColor="secondaryInk"
            disabled={busy || health === "checking"}
            accessory={health === "checking" ? "spinner" : "none"}
            onPress={() => void checkHealth()}
          />
        ) : null}
        {reconnect && operate && !paused && (info.kind !== "mcp" || connection?.listError) ? (
          <MRow
            action
            title={
              info.kind === "mcp"
                ? gt`Reconnect in Apps`
                : info.kind === "google"
                  ? gt`Reconnect Google`
                  : gt`Reinstall API Connector`
            }
            disabled={busy}
            accessory="chevron"
            onPress={reconnect}
          />
        ) : null}
        {canList ? (
          <MRow
            action
            disabled={busy || checking}
            accessory="none"
            title={connection ? gt`Refresh Tools` : gt`Add Connection`}
            onPress={() => {
              if (connection && state.perTool) return change({ kind: "refresh" });
              Dialog.confirm({
                title: connection
                  ? gt`Refresh tools for ${{ server: info.label }}?`
                  : gt`Add ${{ server: info.label }} to ${{ name }}?`,
                message: [
                  guidance,
                  connection
                    ? gt`If a blocked tool disappears, providers that accept whole servers may regain access.`
                    : gt`Matter saves the grant even if the server can’t list its tools.`,
                ].join(" "),
                confirmText: connection ? gt`Refresh Tools` : gt`Add Connection`,
                onConfirm: () => change({ kind: connection ? "refresh" : "attach" }),
              });
            }}
          />
        ) : null}
        {operate && connection ? (
          <MRow
            destructive
            disabled={busy}
            accessory="none"
            title={gt`Remove Connection`}
            onPress={() =>
              Dialog.confirm({
                title: gt`Remove ${{ server: info.label }} from ${{ name }}?`,
                message: gt`This removes this bot’s saved grant and tool rules. A running session may keep access until it finishes.`,
                confirmText: gt`Remove Connection`,
                destructive: true,
                onConfirm: () => change({ kind: "detach" }),
              })
            }
          />
        ) : null}
      </MSection>
      {checked !== undefined && checked !== "loading" ? <PreviewTools result={checked} /> : null}
      {connection && connection.tools.length > 0 ? (
        <MSection header={access === "rules" ? gt`Tool Permissions` : gt`Saved Rules`}>
          {searchable ? (
            <MTextFieldRow
              search
              value={query}
              onChangeText={(text) => {
                setQuery(text);
                setLimit(TOOL_PAGE_SIZE);
              }}
              placeholder={gt`Search Tools`}
              accessibilityLabel={gt`Search Tools`}
            />
          ) : null}
          {searchable ? (
            <MSegmentedRow
              choices={[{ value: "all", label: gt`All` }, ...choices]}
              selected={filter}
              onSelect={(mode) => {
                setFilter(mode);
                setLimit(TOOL_PAGE_SIZE);
              }}
            />
          ) : null}
          {tools.length === 0 ? <MRow title={gt`No Matching Tools`} /> : null}
          {tools.slice(0, limit).map((tool) => {
            const available = paused
              ? choices.slice(choices.findIndex((item) => item.value === tool.mode))
              : choices;
            const title = tool.title || tool.name;
            const subtitle = [
              tool.title && tool.title !== tool.name ? tool.name : null,
              [tool.readOnly ? gt`Read-only` : null, shortDescription(tool.description)]
                .filter(Boolean)
                .join(" · "),
            ]
              .filter(Boolean)
              .join("\n");
            if (!operate || !enabled || access === "sign_in" || available.length === 1)
              return (
                <MRow
                  key={tool.name}
                  title={title}
                  subtitle={subtitle}
                  value={choices.find((item) => item.value === tool.mode)?.label}
                />
              );
            return (
              <MMenuRow
                key={tool.name}
                title={title}
                subtitle={subtitle}
                selected={tool.mode}
                choices={available}
                disabled={busy}
                onSelect={(mode) => {
                  if (mode === tool.mode || !available.some((item) => item.value === mode)) return;
                  const save = () => change({ kind: "rule", tool: tool.name, mode });
                  if (!state.perTool && tool.mode === "off") {
                    Dialog.confirm({
                      title: gt`Remove the block on ${{ tool: tool.name }}?`,
                      message: gt`If this is the last Off rule, providers without per-tool controls may get the whole server, even with Ask selected.`,
                      confirmText: gt`Save Rule`,
                      onConfirm: save,
                    });
                  } else save();
                }}
              />
            );
          })}
          {tools.length > limit ? (
            <MRow
              title={gt`Show More Tools`}
              action
              accessory="none"
              onPress={() => setLimit((value) => value + TOOL_PAGE_SIZE)}
            />
          ) : null}
        </MSection>
      ) : null}
    </>
  );
}

function PreviewTools({ result }: { readonly result: MatterBotConnectionPreview | null }) {
  const gt = useGT();
  const [query, setQuery] = useState("");
  const [limit, setLimit] = useState(TOOL_PAGE_SIZE);
  if (!result || result.listErrorKind)
    return (
      <MSection>
        <MRow
          title={gt`Couldn’t List Tools`}
          subtitle={
            result?.listErrorKind === "sign_in"
              ? gt`Sign in under Settings → MCP servers, then check again.`
              : gt`No access was granted. Check the server on the bot’s machine.`
          }
        />
      </MSection>
    );
  const tools = result.tools.filter((tool) =>
    tool.name.toLowerCase().includes(query.trim().toLowerCase()),
  );
  return (
    <MSection
      header={
        result.total > result.tools.length
          ? gt`First ${{ count: result.tools.length }} of ${{ total: result.total }} tools`
          : gt`Tools listed · ${{ count: result.total }}`
      }
    >
      {result.tools.length >= 8 ? (
        <MTextFieldRow
          search
          placeholder={gt`Search Tools`}
          accessibilityLabel={gt`Search Tools`}
          value={query}
          onChangeText={(value) => {
            setQuery(value);
            setLimit(TOOL_PAGE_SIZE);
          }}
        />
      ) : null}
      {!tools.length ? (
        <MRow title={result.total ? gt`No Matching Tools` : gt`The server listed no tools.`} />
      ) : null}
      {tools.slice(0, limit).map((tool) => (
        <MRow
          key={tool.name}
          title={tool.name}
          subtitle={tool.readOnly ? gt`Marked read-only` : null}
        />
      ))}
      {tools.length > limit ? (
        <MRow
          title={gt`Show More Tools`}
          action
          accessory="none"
          onPress={() => setLimit((value) => value + TOOL_PAGE_SIZE)}
        />
      ) : null}
    </MSection>
  );
}

function apiValidationMessage(
  gt: ReturnType<typeof useGT>,
  error: ApiConnectorValidationError,
): string {
  switch (error) {
    case "url_required":
      return gt`Enter the API’s HTTPS URL.`;
    case "url_https":
      return gt`Use an https:// URL.`;
    case "url_invalid":
      return gt`Use a public HTTPS URL without ports, credentials, query strings, or fragments.`;
    case "graphql_required":
      return gt`Paste the GraphQL schema as SDL or introspection JSON.`;
    case "document_required":
      return gt`Paste the OpenAPI YAML or JSON specification.`;
    case "document_too_large":
      return gt`The API document exceeds the 1 MB limit.`;
    case "auth_name_required":
      return gt`Enter the header or query parameter name.`;
    case "auth_name_invalid":
      return gt`Use a valid non-reserved header or parameter name.`;
    case "credential_required":
      return gt`Enter the authentication credential.`;
    case "credential_invalid":
      return gt`Credentials can’t contain line breaks.`;
  }
}

function GoogleSetupScreen({
  owner,
  host,
  configured,
  initialService,
  busy,
  onFinish,
  onReload,
}: {
  readonly owner: ConnectionOwner;
  readonly host: string;
  readonly configured: boolean;
  readonly initialService: "gmail" | "calendar";
  readonly busy: boolean;
  readonly onFinish: (callback: MatterBotGoogleCallback) => Promise<void>;
  readonly onReload: (
    service: MatterBotGoogleGrant["service"],
    automatic?: boolean,
  ) => Promise<void>;
}) {
  const gt = useGT();
  const [service, setService] = useState<"gmail" | "calendar">(initialService);
  const [access, setAccess] = useState<"read" | "write">("read");
  const [authUrl, setAuthUrl] = useState<string | null>(null);
  const [callbackText, setCallbackText] = useState("");
  const [starting, setStarting] = useState(false);

  const checkGoogle = useStableCallback(() => onReload(service, true));
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Google completes in the phone’s browser while Matter is in the background.
  useEffect(() => {
    if (!authUrl) return;
    const subscription = AppState.addEventListener("change", (state) => {
      if (state === "active") void checkGoogle();
    });
    return () => subscription.remove();
  }, [authUrl, checkGoogle]);

  const start = async () => {
    if (starting || busy) return;
    setStarting(true);
    setCallbackText("");
    setAuthUrl(null);
    try {
      const grant: MatterBotGoogleGrant = { service, access };
      const { url } = await botConnections.googleStart(owner, grant);
      setAuthUrl(url);
      await Linking.openURL(url);
    } catch (error) {
      Dialog.alert(gt`Couldn’t Start Google Sign-In`, describeBotError(error, gt));
    }
    setStarting(false);
  };

  const complete = async () => {
    const parsed = parseGoogleCallbackInput(callbackText, authUrl);
    if (!parsed) {
      Dialog.alert(
        gt`Invalid Callback URL`,
        gt`Paste the full redirect URL (or state and code parameters) from Google.`,
      );
      return;
    }
    setCallbackText("");
    await onFinish(parsed);
  };

  if (!configured) {
    return (
      <MSection>
        <MRow
          title={gt`Uses Your Own Google Key`}
          subtitle={gt`Matter has no Google key of its own. You make one for free in Google Cloud and save it on ${{ host }}. You do this once, and it works for both Gmail and Google Calendar.`}
          subtitleLines={8}
        />
        <MRow
          action
          title={gt`Step-by-Step Guide`}
          accessory="none"
          onPress={() =>
            void Linking.openURL(MATTER_GOOGLE_GUIDE_URL).catch((cause: unknown) =>
              Dialog.alert(gt`Step-by-Step Guide`, describeBotError(cause, gt)),
            )
          }
        />
      </MSection>
    );
  }

  return (
    <>
      <MSection
        header={gt`Google Service`}
        footer={
          access === "read"
            ? gt`Read-only tools run freely by default. Write tools aren’t attached.`
            : gt`Read tools run freely by default. Write tools ask for approval first.`
        }
      >
        <MSegmentedRow
          choices={[
            { value: "gmail" as const, label: gt`Gmail` },
            { value: "calendar" as const, label: gt`Calendar` },
          ]}
          selected={service}
          disabled={starting || busy || authUrl !== null}
          onSelect={setService}
        />
        <MSegmentedRow
          choices={[
            { value: "read" as const, label: gt`Read Only` },
            { value: "write" as const, label: gt`Read & Write` },
          ]}
          selected={access}
          disabled={starting || busy || authUrl !== null}
          onSelect={setAccess}
        />
        <MRow
          action
          title={starting ? gt`Opening Google…` : gt`Sign In with Google`}
          disabled={starting || busy}
          accessory={starting ? "spinner" : "none"}
          onPress={() => void start()}
        />
        {authUrl ? (
          <MRow
            action
            title={gt`I Finished Signing In`}
            disabled={busy}
            accessory="none"
            onPress={() => void onReload(service)}
          />
        ) : null}
      </MSection>
      {authUrl ? (
        <MSection
          header={gt`Manual Callback (Optional)`}
          footer={gt`If Google redirected to a URL this device couldn’t open, paste the full redirect URL below to finish setup.`}
        >
          <MTextFieldRow
            title={gt`Callback`}
            value={callbackText}
            placeholder="https://…/callback?state=…&code=…"
            disabled={busy}
            onChangeText={setCallbackText}
          />
          <MRow
            action
            title={gt`Complete Sign-In`}
            disabled={busy || !callbackText.trim()}
            accessory={busy ? "spinner" : "none"}
            onPress={() => void complete()}
          />
        </MSection>
      ) : null}
    </>
  );
}

function ApiSetupScreen({
  host,
  busy,
  onInstall,
}: {
  readonly host: string;
  readonly busy: boolean;
  readonly onInstall: (input: MatterBotApiInstall) => Promise<void>;
}) {
  const gt = useGT();
  const [format, setFormat] = useState<MatterBotApiInstall["format"]>("rest");
  const [url, setUrl] = useState("");
  const [document, setDocument] = useState("");
  const [auth, setAuth] = useState<MatterBotApiInstall["auth"]>("bearer");
  const [authName, setAuthName] = useState("x-api-key");
  const [credential, setCredential] = useState("");
  useDraftHoldsLinks(url !== "" || document !== "" || credential !== "");

  const submit = async () => {
    if (busy) return;
    const validated = validateApiConnectorDraft({
      url,
      format,
      document,
      auth,
      name: authName,
      credential,
    });
    if (!validated.ok) {
      Dialog.alert(gt`Check API Settings`, apiValidationMessage(gt, validated.error));
      return;
    }
    setCredential("");
    await onInstall(validated.value);
  };

  return (
    <>
      <MSection header={gt`Endpoint`}>
        <MSegmentedRow
          choices={[
            { value: "rest" as const, label: gt`REST` },
            { value: "openapi" as const, label: gt`OpenAPI` },
            { value: "graphql" as const, label: gt`GraphQL` },
          ]}
          selected={format}
          disabled={busy}
          onSelect={setFormat}
        />
        <MTextFieldRow
          title={gt`URL`}
          value={url}
          placeholder={
            format === "graphql" ? "https://api.example.com/graphql" : "https://api.example.com"
          }
          keyboardType="url"
          disabled={busy}
          onChangeText={setUrl}
        />
        {format !== "rest" ? (
          <MTextFieldRow
            multiline
            title={format === "graphql" ? gt`GraphQL schema` : gt`OpenAPI`}
            value={document}
            placeholder={
              format === "graphql"
                ? gt`Paste the GraphQL schema as SDL or introspection JSON.`
                : gt`Paste OpenAPI YAML or JSON`
            }
            disabled={busy}
            onChangeText={setDocument}
          />
        ) : null}
      </MSection>
      <MSection
        header={gt`Authentication`}
        footer={gt`Credentials are encrypted on ${{ host }} and never sent to the model.`}
      >
        <MMenuRow
          title={gt`Auth`}
          selected={auth}
          disabled={busy}
          choices={[
            { value: "none", label: gt`None` },
            { value: "bearer", label: gt`Bearer Token` },
            { value: "header", label: gt`API Key Header` },
            { value: "query", label: gt`Query Parameter` },
          ]}
          onSelect={setAuth}
        />
        {auth === "header" || auth === "query" ? (
          <MTextFieldRow
            title={auth === "header" ? gt`Header` : gt`Param`}
            value={authName}
            placeholder={auth === "header" ? "x-api-key" : "api_key"}
            disabled={busy}
            onChangeText={setAuthName}
          />
        ) : null}
        {auth !== "none" ? (
          <MTextFieldRow
            secure
            title={auth === "bearer" ? gt`Token` : gt`Secret`}
            value={credential}
            placeholder={gt`Enter credential`}
            disabled={busy}
            onChangeText={setCredential}
          />
        ) : null}
      </MSection>
      <MSection>
        <MRow
          action
          title={busy ? gt`Installing…` : gt`Install API Connector`}
          disabled={busy}
          accessory={busy ? "spinner" : "none"}
          onPress={() => void submit()}
        />
      </MSection>
    </>
  );
}
