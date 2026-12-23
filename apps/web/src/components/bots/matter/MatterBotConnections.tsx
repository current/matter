/* oxlint-disable shadcn/no-unknown-classes -- the `mbc-*` and `mk-*` classes come from the fork stylesheets matter/bot-connections.css and matter/kit.css, which load outside Tailwind. */
import { useAtomValue } from "@effect/atom-react";
import {
  AuthOrchestrationOperateScope,
  AuthProvidersManageScope,
  AuthOrchestrationReadScope,
  AuthSettingsWriteScope,
  MATTER_BOT_PER_TOOL_DRIVERS,
  PROVIDER_DISPLAY_NAMES,
  isHostManagedBotConnection,
  parseBotPresetServer,
  type MatterBotApiInstall,
  type MatterBotConnection,
  type MatterBotConnectionSaved,
  type MatterBotConnectionServer,
  type MatterBotConnectionTool,
  type MatterBotGoogleCallback,
  type MatterBotGoogleGrant,
  type MatterBotToolMode,
  type MatterBotWithActivity,
} from "@t3tools/contracts";
import { describeBotConnection } from "@t3tools/shared/matterBotConnections";
import { botMcpProviderInfo } from "@t3tools/shared/matterBotGrantsCopy";
import { useLocation, useNavigate, useSearch } from "@tanstack/react-router";
import { T, useGT, useLocale, useMessages } from "gt-react";
import {
  BlocksIcon,
  CalendarIcon,
  CheckIcon,
  ChevronRightIcon,
  ClockIcon,
  GlobeIcon,
  InfoIcon,
  LoaderCircleIcon,
  MailIcon,
  PlugIcon,
  RotateCwIcon,
  SearchIcon,
  ShieldCheckIcon,
  TriangleAlertIcon,
} from "lucide-react";
import {
  type ReactNode,
  useEffect,
  useEffectEvent,
  useId,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import { flushSync } from "react-dom";

import type { MatterApiConfig } from "../../../addons/matterApi";
import { requestConfirmDialog } from "../../../confirmDialog";
import { observeResize } from "../../../lib/observeResize";
import { cn } from "../../../lib/utils";
import {
  useEnvironment,
  usePrimaryEnvironmentId,
  type EnvironmentPresentation,
} from "../../../state/environments";
import { serverEnvironment } from "../../../state/server";
import { useEnvironmentScope, useEnvironmentSessionId } from "../../../state/session";
import { MatterSegmented } from "../../matter/kit/MatterSegmented";
import { scrollToSettingsTarget, SettingsSection } from "../../settings/settingsLayout";
import { Button, InlineButton } from "../../ui/button";
import { InputGroup, InputGroupAddon, InputGroupInput } from "../../ui/input-group";
import { SharedTooltipTrigger } from "../../ui/shared-tooltip";
import { toastManager } from "../../ui/toast";
import { Toggle, ToggleGroup } from "../../ui/toggle-group";
import {
  botConnectionIntent,
  botConnectionReview,
  CONNECTIONS_TARGET,
  finishBotConnectionReview,
  type ConnectionSetup,
  type ConnectionIntent,
} from "./matterBotConnectionNavigation";
import { ConnectionPicker, GoogleConnections, HostToolsLink } from "./MatterBotConnectionSetup";
import { MatterBotIntegrationsDialog } from "./MatterBotIntegrationsDialog";
import {
  connectionAccess,
  excludedOnWholeServer,
  FILTER_FROM_TOOLS,
  filterTools,
  mergeStored,
  mergeToolRule,
  modeCounts,
  saveEffect,
  saveKey,
  settledLaterSaves,
  shownMode,
  toolLabel,
  TOOL_MODES,
  wholeServerChange,
  withSaved,
  type ToolFilter,
  type ToolSave,
} from "./matterBotConnections.logic";
import { matterBotConnectionsApi } from "./matterBotConnectionsApi";
import {
  isMatterBotRouteMissing,
  matterBotErrorMessage,
  useMatterBotsQuery,
} from "./matterBotsApi";

type Pending = "add" | "refresh" | "remove" | "health";
/** How long a plain "Saved" stays beside a tool. */
const SAVED_NOTE_MS = 4000;
const OLDER_RULES_POLL_MS = 5000;

function useModeNames(): Record<MatterBotToolMode, string> {
  const gt = useGT();
  return { allow: gt`Allow`, ask: gt`Ask`, off: gt`Off` };
}

/** The providers that keep a rule per tool, by name: "Claude and Codex", "Claude or Codex". */
function usePerToolProviders() {
  const locale = useLocale();
  const names = MATTER_BOT_PER_TOOL_DRIVERS.map(
    (driver) => PROVIDER_DISPLAY_NAMES[driver] ?? driver,
  );
  const list = (type: "conjunction" | "disjunction") =>
    new Intl.ListFormat(locale, { type }).format(names);
  return { all: list("conjunction"), any: list("disjunction") };
}

interface ConnectionProps {
  children?: ReactNode;
  config: MatterApiConfig;
  bot: MatterBotWithActivity;
}

export function MatterBotConnections({ config, bot, children }: ConnectionProps) {
  const gt = useGT();
  const primaryId = usePrimaryEnvironmentId();
  const { topic, environmentId: selected } = useSearch({ from: "/_chat/bots/matter/$botId" });
  const id = selected ?? primaryId;
  const host = useEnvironment(id);
  const session = useEnvironmentSessionId(id);
  const canRead = useEnvironmentScope(id, AuthOrchestrationReadScope);
  const operate = useEnvironmentScope(id, AuthOrchestrationOperateScope);
  const settings = useEnvironmentScope(id, AuthSettingsWriteScope);
  if (!host || host.connection.phase !== "connected" || !canRead) {
    return (
      <>
        <SettingsSection title={gt`Connections`}>
          <p className="mbc-note px-3 py-3 sm:px-4">
            {host
              ? gt`Connections are unavailable on ${{ host: host.label }}.`
              : gt`Connections unavailable`}
          </p>
        </SettingsSection>
        {children}
      </>
    );
  }
  return (
    <HostConnections
      key={JSON.stringify([
        id,
        bot.id,
        bot.projectId,
        bot.providerInstanceId,
        bot.enabled,
        session,
        operate && settings,
      ])}
      host={host}
      config={config}
      bot={bot}
      operate={operate}
      settings={settings}
      topic={topic}
      environmentId={selected}
    >
      {children}
    </HostConnections>
  );
}

export function HostConnections({
  children,
  config,
  bot,
  host,
  operate,
  settings,
  topic,
  environmentId,
}: ConnectionProps & {
  host: Pick<EnvironmentPresentation, "environmentId" | "label">;
  operate: boolean;
  settings: boolean;
  topic?: string | undefined;
  environmentId?: string | undefined;
}) {
  const canEdit = operate && settings;
  const gt = useGT();
  const name = bot.name;
  const messages = useMessages();
  const driver = useAtomValue(
    serverEnvironment.configValueAtom(host.environmentId),
    (config) =>
      config?.providers.find((entry) => entry.instanceId === bot.providerInstanceId)?.driver ??
      config?.settings?.providerInstances[bot.providerInstanceId]?.driver,
  );
  const setup = { environmentId: host.environmentId, botId: bot.id, name, topic };
  const navigate = useNavigate();
  const review = useLocation({
    select: (location) =>
      environmentId === host.environmentId ? botConnectionReview(location, setup) : null,
  });
  const intent = useLocation({
    select: (location) =>
      environmentId === host.environmentId ? botConnectionIntent(location) : null,
  });
  const [picker, setPicker] = useState<ConnectionIntent | null>(() =>
    canEdit && bot.enabled ? (intent ?? (review && !review.server ? { kind: "mcp" } : null)) : null,
  );
  const [integrationsOpen, setIntegrationsOpen] = useState(false);
  const [healthStatus, setHealthStatus] = useState<
    ReadonlyMap<string, { connection: MatterBotConnection; ready: boolean }>
  >(new Map());
  const [reloads, setReloads] = useState(0);
  // Keyed on the model's instance: whether it can enforce single-tool rules depends on it.
  const loaded = useMatterBotsQuery(
    `${bot.id}:connections:${bot.providerInstanceId}:${reloads}`,
    () => matterBotConnectionsApi.state(config, bot.id),
  );
  // Answers from writes until the next full read replaces them. Only what the server confirmed.
  const [local, setLocal] = useState<{ base: unknown; connections: MatterBotConnection[] } | null>(
    null,
  );
  const [olderAnswer, setOlderAnswer] = useState<{
    base: unknown;
    value: boolean;
    servers: ReadonlyArray<string>;
  } | null>(null);
  // One add, refresh or removal at a time per server.
  const [pending, setPending] = useState<ReadonlyMap<string, Pending>>(new Map());
  // Rule changes by tool. A tool being sent holds the choice made meanwhile, sent next.
  const [saves, setSaves] = useState<ReadonlyMap<string, ToolSave>>(new Map());
  const sending = useRef(new Map<string, MatterBotToolMode | null>());
  const [open, setOpen] = useState<ReadonlySet<string>>(
    () => new Set(review?.server ? [review.server] : []),
  );
  // Bumped by a row's "Show Off rules": its tool list reopens on that filter.
  const [offRules, setOffRules] = useState<ReadonlyMap<string, number>>(new Map());
  const addButton = useRef<HTMLButtonElement>(null);
  const state = loaded.data;
  const manage = useEnvironmentScope(host.environmentId, AuthProvidersManageScope);
  const presets = manage && state?.presetInstall === true;
  const provider = botMcpProviderInfo(driver, messages, state);
  const connections =
    local !== null && local.base === state ? local.connections : [...(state?.connections ?? [])];
  const servers = state?.servers ?? [];
  const writable = canEdit && !loaded.loading && !loaded.error && state !== null;
  const writing = pending.size > 0 || [...saves.values()].some((save) => save.phase === "saving");
  const providers = usePerToolProviders();
  const excluded = excludedOnWholeServer(connections, servers);
  const perTool = state?.perTool === true;
  const unlistedAsk = state?.unlistedToolsAsk ?? false;
  // A session opened before the last change is still working, so it has the older rules:
  // `servers` are the connections whose change it has not seen.
  const older =
    olderAnswer !== null && olderAnswer.base === state
      ? olderAnswer
      : {
          value: state?.sessionOnOlderRules ?? false,
          servers: state?.serversOnOlderRules ?? [],
        };
  const sessionOnOlderRules = older.value;

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- consume the return entry once, after the host has supplied the connection rows
  useLayoutEffect(() => {
    if ((!review && !intent) || loaded.loading) return;
    if (!scrollToSettingsTarget("bot-connection-review", { highlight: false })) {
      scrollToSettingsTarget(CONNECTIONS_TARGET, { highlight: false });
    }
    void navigate(finishBotConnectionReview);
  }, [review, intent, loaded.loading, navigate]);

  const heard = (answer: {
    readonly sessionOnOlderRules?: boolean;
    readonly serversOnOlderRules?: ReadonlyArray<string>;
  }) => {
    const servers = answer.serversOnOlderRules ?? [];
    setOlderAnswer({ base: state, value: answer.sessionOnOlderRules === true, servers });
    // A rule set back, or the session's end: nothing of that server waits for a new session.
    setSaves((current) => {
      const settled = settledLaterSaves(current, servers);
      if (settled.length === 0) return current;
      const next = new Map(current);
      for (const key of settled) next.delete(key);
      return next;
    });
  };
  const recheckOlder = useEffectEvent(() =>
    matterBotConnectionsApi.state(config, bot.id).then(heard, () => undefined),
  );
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- asks the bot's host until its working session ends, which no event reports to this page
  useEffect(() => {
    if (!sessionOnOlderRules) return;
    const poll = () => {
      if (document.visibilityState === "hidden") return;
      void recheckOlder();
    };
    const timer = window.setInterval(poll, OLDER_RULES_POLL_MS);
    document.addEventListener("visibilitychange", poll);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", poll);
    };
  }, [sessionOnOlderRules]);

  // Applied to the newest list, so answers that arrive together all land.
  const change = (
    server: string,
    next: (current: MatterBotConnection | undefined) => MatterBotConnection | null,
  ) =>
    setLocal((previous) => {
      const current =
        previous !== null && previous.base === state
          ? previous.connections
          : [...(state?.connections ?? [])];
      const rest = current.filter((entry) => entry.server !== server);
      const entry = next(current.find((candidate) => candidate.server === server));
      return {
        base: state,
        connections: (entry === null ? rest : [...rest, entry]).toSorted((left, right) =>
          left.server.localeCompare(right.server),
        ),
      };
    });
  const mark = (server: string, action: Pending | null) =>
    setPending((current) => {
      const next = new Map(current);
      if (action === null) next.delete(server);
      else next.set(server, action);
      return next;
    });
  const run = (server: string, action: Pending, failure: string, work: () => Promise<unknown>) => {
    if (!writable || pending.has(server)) return Promise.resolve();
    mark(server, action);
    return work()
      .catch((error: unknown) =>
        toastManager.add({
          type: "error",
          title: failure,
          description: matterBotErrorMessage(error),
        }),
      )
      .finally(() => mark(server, null));
  };
  const stored = (server: string, answer: MatterBotConnectionSaved) => {
    change(server, (current) => mergeStored(current, answer.connection));
    heard(answer);
  };
  const add = (server: string) =>
    run(server, "add", gt`Could not connect ${{ server }}`, async () => {
      stored(server, await matterBotConnectionsApi.add(config, bot.id, server));
      setOpen((current) => new Set(current).add(server));
    });
  const refresh = (server: string) =>
    run(server, "refresh", gt`Could not refresh ${{ server }}`, async () => {
      stored(server, await matterBotConnectionsApi.refresh(config, bot.id, server));
    });
  const checkHealth = (connection: MatterBotConnection) => {
    const { server } = connection;
    return run(server, "health", gt`Could not check ${{ server }}`, async () => {
      const { ready } = await matterBotConnectionsApi.health(config, bot.id, server);
      setHealthStatus((current) => new Map(current).set(server, { connection, ready }));
      toastManager.add({
        type: ready ? "success" : "warning",
        title: ready ? gt`Connection ready` : gt`Connection needs attention`,
        description: ready
          ? gt`${{ server: describeBotConnection(server).label }} passed its health check.`
          : gt`${{ server: describeBotConnection(server).label }} isn’t ready. Reconnect or check its credentials.`,
      });
    });
  };
  const reconnect = (server: string) => {
    const info = describeBotConnection(server);
    if (info.kind === "google")
      setPicker({ kind: "google", googleService: info.googleService ?? "gmail" });
    else if (info.kind === "api") setPicker({ kind: "api" });
    else if (presets) setPicker({ kind: "apps", server });
  };
  const googleStart = async (grant: MatterBotGoogleGrant) => {
    const { url } = await matterBotConnectionsApi.googleStart(config, bot.id, grant);
    return url;
  };
  const googleFinish = async (callback: MatterBotGoogleCallback) => {
    const answer = await matterBotConnectionsApi.googleFinish(config, bot.id, callback);
    stored(answer.connection.server, answer);
    setOpen((current) => new Set(current).add(answer.connection.server));
    setReloads((count) => count + 1);
    return true;
  };
  const installApi = async (input: MatterBotApiInstall) => {
    const answer = await matterBotConnectionsApi.installApi(config, bot.id, input);
    stored(answer.connection.server, answer);
    setOpen((current) => new Set(current).add(answer.connection.server));
    setReloads((count) => count + 1);
    return true;
  };
  const remove = async (server: string) => {
    const message = `${gt`Remove ${{ server: describeBotConnection(server).label }} from ${{ name }}?`}\n${gt`This removes the saved grant and tool rules. A running session may keep access until it finishes.`}`;
    const confirmed =
      (await requestConfirmDialog(message, { variant: "destructive" })) ?? window.confirm(message);
    if (!confirmed) return;
    await run(server, "remove", gt`Could not remove ${{ server }}`, async () => {
      heard(await matterBotConnectionsApi.remove(config, bot.id, server));
      // The row and its focused button are gone; focus moves to the section's action. Drawn
      // first, because removing the last connection swaps that action for the empty state's.
      flushSync(() => change(server, () => null));
      addButton.current?.focus();
    });
  };

  const note = (key: string, save: ToolSave | null) =>
    setSaves((current) => {
      const next = new Map(current);
      if (save === null) next.delete(key);
      else next.set(key, save);
      return next;
    });
  const setMode = (
    server: string,
    tool: string,
    mode: MatterBotToolMode,
    /** The rule the server holds, when a queued change follows one it just confirmed. */
    confirmed?: MatterBotToolMode,
  ) => {
    if (!writable || pending.get(server) === "remove") return;
    const key = saveKey(server, tool);
    // The rule this change starts from, to tell afterwards what it did to the bot's access.
    const from =
      confirmed ??
      connections
        .find((entry) => entry.server === server)
        ?.tools.find((entry) => entry.name === tool)?.mode ??
      mode;
    note(key, { phase: "saving", mode });
    // One request per tool at a time: a choice made meanwhile is sent after it, and the same
    // choice again (a held key, a double click) sends nothing.
    if (sending.current.has(key)) {
      sending.current.set(key, mode);
      return;
    }
    sending.current.set(key, null);
    const settled = (stored: MatterBotToolMode, finish: () => void) => {
      const next = sending.current.get(key) ?? null;
      sending.current.delete(key);
      if (next !== null && next !== mode) setMode(server, tool, next, stored);
      else finish();
    };
    matterBotConnectionsApi.setModes(config, bot.id, server, { [tool]: mode }).then(
      (answer) => {
        // Only this tool's rule: another tool's answer may be older or newer than this one.
        change(server, (current) =>
          current === undefined ? null : mergeToolRule(current, answer.connection, tool),
        );
        heard(answer);
        settled(mode, () => {
          const granted = servers.find((entry) => entry.name === server);
          const effect = provider.savedOnly
            ? "kept"
            : saveEffect(
                answer.connection,
                tool,
                from,
                granted,
                perTool,
                answer.serversOnOlderRules?.includes(server) === true,
              );
          const save: ToolSave = {
            phase: "saved",
            effect,
            whole: wholeServerChange(answer.connection, granted, perTool, effect),
          };
          setSaves((current) => withSaved(current, server, tool, save));
          // Stays for as long as the working session keeps the older rule.
          if (save.effect === "later") return;
          window.setTimeout(
            () =>
              setSaves((current) => {
                if (current.get(key) !== save) return current;
                const next = new Map(current);
                next.delete(key);
                return next;
              }),
            SAVED_NOTE_MS,
          );
        });
      },
      (error: unknown) =>
        // The control goes back to the last rule the server confirmed.
        settled(from, () =>
          note(key, { phase: "failed", mode, message: matterBotErrorMessage(error) }),
        ),
    );
  };
  const toggle = (server: string) =>
    setOpen((current) => {
      const next = new Set(current);
      if (!next.delete(server)) next.add(server);
      return next;
    });
  const showOffRules = (server: string) => {
    setOpen((current) => new Set(current).add(server));
    setOffRules((current) => new Map(current).set(server, (current.get(server) ?? 0) + 1));
  };

  const adding = [...pending]
    .filter(
      ([server, action]) =>
        action === "add" && !connections.some((connection) => connection.server === server),
    )
    .map(([server]) => server);
  const empty = state !== null && connections.length === 0 && adding.length === 0;
  const addButtonFor = (label: string, variant: "outline" | "default") => (
    <ConnectionPicker
      presetConfig={presets ? config : null}
      label={label}
      variant={variant}
      buttonRef={addButton}
      disabled={!writable}
      writing={writing}
      paused={!bot.enabled}
      intent={state && canEdit ? picker : null}
      onPreview={
        state?.canPreviewTools && bot.enabled
          ? (server, signal) => matterBotConnectionsApi.preview(config, bot.id, server, signal)
          : undefined
      }
      onReload={() => setReloads((count) => count + 1)}
      host={host}
      setup={setup}
      onOpenChange={(next) => setPicker(next ? { kind: presets ? "apps" : "mcp" } : null)}
      servers={servers}
      connections={connections}
      provider={provider}
      perTool={perTool}
      unlistedAsk={unlistedAsk}
      onAdd={(server) => void add(server)}
      onInstallApi={installApi}
    />
  );

  const browseButton = (
    <Button
      type="button"
      size="xs"
      variant="default"
      data-mbc-browse=""
      disabled={!writable}
      onClick={() => setIntegrationsOpen(true)}
    >
      <BlocksIcon />
      {gt`Browse integrations…`}
    </Button>
  );

  const section = (
    <SettingsSection
      title={gt`Connections`}
      headerAction={
        !canEdit ? undefined : empty ? (
          browseButton
        ) : (
          <div className="flex flex-wrap items-center gap-1.5">
            {browseButton}
            {addButtonFor(gt`Add`, "outline")}
          </div>
        )
      }
      description={
        !canEdit
          ? gt`You can view connections on ${{ host: host.label }} but can't change them.`
          : !bot.enabled
            ? gt`Resume ${{ name }} to check tools or grant access.`
            : undefined
      }
      id={CONNECTIONS_TARGET}
      data-matter-bot-connections=""
    >
      {/* Always mounted, so what appears in it is announced. Empty, it draws no divider. */}
      <div role="status" className="mbc-live">
        {loaded.error ? (
          <div className="mbc-note flex items-start gap-2 px-3 py-2.5 sm:px-4">
            <TriangleAlertIcon className="mt-0.5 size-3.5 shrink-0" />
            <div className="min-w-0 flex-1">
              <p className="text-foreground">
                <T>Couldn't load connections.</T>
              </p>
              <p>
                {isMatterBotRouteMissing(loaded.error)
                  ? gt`Check that Matter is up to date and Matter Bots is enabled on ${{ host: host.label }}.`
                  : matterBotErrorMessage(loaded.error)}
              </p>
            </div>
            <Button size="xs" variant="outline" onClick={() => setReloads((count) => count + 1)}>
              <T>Retry</T>
            </Button>
          </div>
        ) : null}
        {state === null && !loaded.error ? (
          <p className="mbc-note px-3 py-3 sm:px-4">
            <T>Loading…</T>
          </p>
        ) : null}
        {state && provider.note ? (
          <p className="mbc-note flex items-start gap-2 px-3 py-2.5 sm:px-4">
            <InfoIcon aria-hidden className="mt-0.5 size-3.5 shrink-0" />
            <span>{provider.note}</span>
          </p>
        ) : null}
        {sessionOnOlderRules ? (
          <p className="mbc-note flex items-start gap-2 px-3 py-2.5 sm:px-4" data-mbc-older="">
            <ClockIcon className="mt-0.5 size-3.5 shrink-0" />
            <span>
              {gt`${{ name }} is working now. Changes here apply from its next message after this work ends.`}
            </span>
          </p>
        ) : null}
      </div>
      {empty ? (
        <div className="flex items-start gap-3 px-3 py-3.5 sm:px-4" data-mbc-empty="">
          <span className="mbc-tile" aria-hidden>
            <PlugIcon />
          </span>
          <div className="min-w-0 flex-1">
            <h3 className="text-sm font-medium">
              <T>No connections yet</T>
            </h3>
            <p className="mbc-copy mt-0.5">
              {gt`No MCP servers, Google accounts, or HTTP API connectors on ${{ host: host.label }} are attached to ${{ name }}.`}
            </p>
            {canEdit ? (
              <div className="mt-2.5 flex flex-wrap items-center gap-2">
                {browseButton}
                {addButtonFor(gt`Add connection`, "outline")}
              </div>
            ) : null}
          </div>
        </div>
      ) : null}
      {connections.map((connection) => (
        <ConnectionRow
          key={connection.server}
          setup={setup}
          reviewing={review?.server === connection.server}
          host={host}
          writable={writable && (!parseBotPresetServer(connection.server) || manage)}
          connection={connection}
          server={servers.find((server) => server.name === connection.server)}
          savedOnly={provider.savedOnly}
          perTool={perTool}
          unlistedAsk={unlistedAsk}
          open={open.has(connection.server)}
          offRules={offRules.get(connection.server) ?? 0}
          pending={pending.get(connection.server)}
          health={
            healthStatus.get(connection.server)?.connection === connection
              ? healthStatus.get(connection.server)?.ready
              : undefined
          }
          saves={saves}
          sessionOnOlderRules={sessionOnOlderRules && older.servers.includes(connection.server)}
          onToggle={() => toggle(connection.server)}
          onShowOffRules={() => showOffRules(connection.server)}
          onRefresh={canEdit && bot.enabled ? () => void refresh(connection.server) : undefined}
          onHealth={canEdit && bot.enabled ? () => void checkHealth(connection) : undefined}
          onReconnect={
            canEdit &&
            bot.enabled &&
            isHostManagedBotConnection(connection.server) &&
            (!parseBotPresetServer(connection.server) || connection.listError !== null)
              ? () => reconnect(connection.server)
              : undefined
          }
          onRemove={() => void remove(connection.server)}
          onMode={(tool, mode) => setMode(connection.server, tool, mode)}
        />
      ))}
      {adding.map((server) => (
        <div
          key={server}
          data-slot="settings-row"
          className="flex items-center gap-3 px-3 py-3 sm:px-4"
        >
          <span className="mbc-tile" aria-hidden>
            <LoaderCircleIcon className="animate-spin" />
          </span>
          <span className="min-w-0">
            <span className="block truncate text-sm font-medium">{server}</span>
            <span className="mbc-counts block">
              <T>Connecting and listing its tools…</T>
            </span>
          </span>
        </div>
      ))}
      {state && !empty ? (
        <details className="mbc-note px-3 py-2.5 sm:px-4">
          <summary className="cursor-pointer text-foreground">
            {gt`How model changes affect access on ${{ host: host.label }}`}
          </summary>
          <div className="mt-2 space-y-1.5">
            <p>{gt`${{ providers: providers.all }} use per-tool rules. Allow runs a tool freely, Ask requires approval and Off hides it.`}</p>
            <p>{gt`Codex asks before running unlisted tools. Other providers follow the bot’s approval mode for any unlisted tools they receive.`}</p>
            <p>{gt`For providers that accept only whole servers, Matter skips a server if any tool is Off or sign-in is required. Work in progress keeps its current rules.`}</p>
            {excluded.length > 0 ? (
              <p className="wrap-anywhere">{gt`Whole-server models leave out ${{ servers: excluded.join(", ") }}.`}</p>
            ) : null}
            <p>{gt`An Executor rule covers the whole tool, including the apps and actions it can reach. Gmail permissions apply only to Matter's Gmail tools.`}</p>
            {canEdit ? <HostToolsLink environmentId={host.environmentId} setup={setup} /> : null}
          </div>
        </details>
      ) : null}
    </SettingsSection>
  );
  return (
    <GoogleConnections
      value={{
        configured: state?.googleConfigured,
        connections,
        disabled: !writable,
        paused: !bot.enabled,
        writing,
        onGoogleStart: googleStart,
        onGoogleFinish: googleFinish,
        onReload: () => setReloads((count) => count + 1),
        onRemove: (server) => void remove(server),
      }}
    >
      {section}
      <MatterBotIntegrationsDialog
        open={integrationsOpen}
        onOpenChange={setIntegrationsOpen}
        config={config}
        bot={bot}
        host={host}
        topic={topic}
        canEdit={canEdit}
        onChanged={() => setReloads((count) => count + 1)}
      />
      {children}
    </GoogleConnections>
  );
}

/**
 * A fix's buttons leave once the fix worked or its tool list opened: the focus they held goes
 * to the row's heading, not to the page.
 */
const handFocusToRow = (actions: HTMLElement | null) => () => {
  if (actions?.contains(document.activeElement))
    actions.closest(".mbc-row")?.querySelector<HTMLElement>(".mbc-head")?.focus();
};

/** Up to three tools by name, then how many more. */
function useToolList() {
  const gt = useGT();
  return (tools: ReadonlyArray<MatterBotConnectionTool>) => {
    const names = tools.slice(0, 3).map(toolLabel).join(", ");
    return tools.length > 3 ? gt`${{ names }} and ${{ count: tools.length - 3 }} more` : names;
  };
}

function ConnectionRow({
  setup,
  reviewing,
  host,
  writable,
  connection,
  server,
  savedOnly,
  perTool,
  unlistedAsk,
  open,
  offRules,
  pending,
  health,
  saves,
  sessionOnOlderRules,
  onToggle,
  onShowOffRules,
  onRefresh,
  onHealth,
  onReconnect,
  onRemove,
  onMode,
}: {
  setup: ConnectionSetup;
  reviewing: boolean;
  host: Pick<EnvironmentPresentation, "environmentId" | "label">;
  writable: boolean;
  connection: MatterBotConnection;
  server: MatterBotConnectionServer | undefined;
  savedOnly: boolean;
  perTool: boolean;
  /** The bot's provider asks before a tool that has no rule; otherwise its approval mode decides. */
  unlistedAsk: boolean;
  open: boolean;
  /** How often "Show Off rules" was chosen; each time reopens the tool list on that filter. */
  offRules: number;
  pending: Pending | undefined;
  health: boolean | undefined;
  saves: ReadonlyMap<string, ToolSave>;
  /** A session that is still working has not seen this connection's last change. */
  sessionOnOlderRules: boolean;
  onToggle: () => void;
  onShowOffRules: () => void;
  onRefresh: (() => void) | undefined;
  onHealth: (() => void) | undefined;
  onReconnect: (() => void) | undefined;
  onRemove: () => void;
  onMode: (tool: string, mode: MatterBotToolMode) => void;
}) {
  const gt = useGT();
  const listTools = useToolList();
  const panelId = useId();
  const { name } = setup;
  const title = connection.server;
  const info = describeBotConnection(title);
  const hostManaged = info.kind !== "mcp";
  // What the controls show: the rule being sent, else the last one the server confirmed.
  const shown: MatterBotConnection = {
    ...connection,
    tools: connection.tools.map((tool) => ({
      ...tool,
      mode: shownMode(tool, saves.get(saveKey(title, tool.name))),
    })),
  };
  // The row states what the server confirmed, never a rule still being sent.
  const access = connectionAccess(connection, server, perTool);
  const counts = modeCounts(connection.tools);
  const rules = `${gt`Allow`} ${counts.allow} · ${gt`Ask`} ${counts.ask} · ${gt`Off`} ${counts.off}`;
  const summary = ((): { state: string | null; detail: string } => {
    if (savedOnly && access.kind !== "missing" && access.kind !== "disabled") {
      return { state: gt`Not supported`, detail: gt`Grant saved` };
    }
    switch (access.kind) {
      case "missing":
        return { state: gt`Not available`, detail: gt`Removed from your MCP servers` };
      case "disabled":
        return { state: gt`Not available`, detail: gt`Turned off in your MCP servers` };
      case "signIn":
        return { state: gt`Not available`, detail: gt`Needs sign-in` };
      // The session working now opened before the change: what the row says starts after it.
      case "blocked":
        return {
          state: sessionOnOlderRules ? gt`Left out of new sessions` : gt`Left out`,
          detail: gt`An Off rule blocks the whole server`,
        };
      case "unlisted":
        return access.listSignIn
          ? { state: gt`Sign-in needed to list tools`, detail: gt`Grant saved` }
          : { state: null, detail: gt`Grant saved · Tools not listed` };
      case "whole":
        return {
          state: null,
          detail: sessionOnOlderRules
            ? gt`Whole server allowed in new sessions`
            : gt`Whole server allowed`,
        };
      case "rules":
        return access.listSignIn
          ? { state: gt`Sign-in needed to list tools`, detail: gt`Last list: ${{ rules }}` }
          : { state: null, detail: rules };
    }
  })();
  interface Fix {
    text: string;
    /** The command or address to check, on its own line. */
    where?: string;
    retry?: boolean;
    offRules?: boolean;
    setup?: boolean;
  }
  const listFix = ((): Fix | null => {
    if (connection.listError === null) return null;
    if (parseBotPresetServer(title)) return { text: connection.listError, retry: true };
    if (hostManaged) {
      return {
        text:
          info.kind === "google"
            ? gt`Google sign-in expired or needs attention for ${{ label: info.label }}. Reconnect or refresh to check again.`
            : gt`Stored credentials for ${{ label: info.label }} couldn’t be verified. Reinstall the connector or try again.`,
        retry: true,
      };
    }
    const where = server?.summary;
    const stale = connection.tools.length > 0 ? ` ${gt`Showing the last list.`}` : "";
    const unlisted =
      connection.tools.length > 0 || savedOnly
        ? ""
        : ` ${unlistedAsk ? gt`Until its tools are listed, every tool asks first.` : gt`Until its tools are listed, they follow ${{ name }}'s approval mode.`}`;
    const step = (text: string, showWhere = true, until = unlisted): Fix => ({
      text: `${text}${until}${stale}`,
      ...(showWhere && where !== undefined ? { where } : {}),
      retry: true,
      setup: connection.listErrorKind === "sign_in",
    });
    switch (connection.listErrorKind) {
      case "sign_in":
        return step(
          gt`Sign in to ${{ title }} in Tools on ${{ host: host.label }}, then refresh its tools.`,
          false,
          perTool ? unlisted : "",
        );
      case "timeout":
        return step(
          gt`${{ title }} didn't answer within 20 seconds. Check that it is running, then try again.`,
        );
      case "stopped":
        return step(
          gt`${{ title }}'s command stopped before it listed its tools. Check that it runs on ${{ host: host.label }}, then try again.`,
        );
      case "unreachable":
        return step(
          gt`${{ title }} couldn't be reached. Check its address and your network, then try again.`,
        );
      default:
        return step(
          gt`Couldn't list ${{ title }}'s tools: ${{ error: connection.listError }}`,
          false,
        );
    }
  })();
  const short = connection.tools.length <= FILTER_FROM_TOOLS;
  const fixes = ((): Fix[] => {
    if (access.kind === "missing")
      return [
        {
          text: gt`Add ${{ title }} back in Tools on ${{ host: host.label }} or remove this connection.`,
          setup: true,
        },
      ];
    if (access.kind === "disabled")
      return [
        {
          text: gt`${{ title }} is off. Check Tools on ${{ host: host.label }} and the project settings.`,
          setup: true,
        },
      ];
    const blocked: Fix[] =
      !savedOnly && access.kind === "blocked"
        ? [
            {
              text: gt`Matter leaves out ${{ title }} because of the Off setting on ${{ tools: listTools(access.by) }}.`,
              // A short list that is already open shows its Off rules.
              offRules: !(open && short),
            },
          ]
        : [];
    return listFix === null ? blocked : [...blocked, listFix];
  })();
  return (
    <div
      data-slot="settings-row"
      className="mbc-row px-3 py-3 sm:px-4"
      data-open={open || undefined}
      data-mbc-access={access.kind}
    >
      <div className="mbc-top flex items-center gap-3">
        <button
          type="button"
          id={reviewing ? "bot-connection-review" : undefined}
          className="mbc-head flex min-w-0 flex-1 items-center gap-3 text-left"
          aria-expanded={open}
          aria-controls={panelId}
          onClick={onToggle}
        >
          <span className="mbc-tile" aria-hidden>
            {info.kind === "google" ? (
              info.googleService === "calendar" ? (
                <CalendarIcon />
              ) : (
                <MailIcon />
              )
            ) : info.kind === "api" ? (
              <GlobeIcon />
            ) : (
              <PlugIcon />
            )}
          </span>
          <span className="min-w-0 flex-1">
            <span className="block truncate text-sm font-medium">{info.label}</span>
            <span className="mbc-counts flex min-w-0 items-center gap-1.5">
              {health === false ? (
                <span className="mk-pill" data-dot="" data-tone="warning">
                  {gt`Needs attention`}
                </span>
              ) : health === true ? (
                <span className="mk-pill" data-dot="" data-tone="success">
                  {gt`Ready`}
                </span>
              ) : summary.state === null ? null : (
                <span className="mk-pill" data-dot="" data-tone="warning">
                  {summary.state}
                </span>
              )}
              <span className="truncate">
                {info.detail ? `${info.detail} · ${summary.detail}` : summary.detail}
              </span>
            </span>
          </span>
          <ChevronRightIcon
            aria-hidden
            className={cn(
              "text-muted-foreground size-4 shrink-0 transition-transform duration-150",
              open && "rotate-90",
            )}
          />
        </button>
        <div className="mbc-actions flex shrink-0 items-center gap-2">
          {!onHealth || access.kind === "missing" || access.kind === "disabled" ? null : (
            <SharedTooltipTrigger
              label={gt`Check health`}
              render={
                <Button
                  size="icon-xs"
                  variant="ghost"
                  aria-label={gt`Check health for ${{ server: info.label }}`}
                  aria-busy={pending === "health" || undefined}
                  disabled={!writable || pending !== undefined}
                  onClick={onHealth}
                >
                  <ShieldCheckIcon />
                </Button>
              }
            />
          )}
          {onReconnect ? (
            <Button
              size="xs"
              variant="outline"
              disabled={!writable || pending !== undefined}
              aria-label={gt`Reconnect ${{ server: info.label }}`}
              onClick={onReconnect}
            >
              {gt`Reconnect`}
            </Button>
          ) : null}
          {!onRefresh || access.kind === "missing" || access.kind === "disabled" ? null : (
            <SharedTooltipTrigger
              label={gt`Refresh tools`}
              render={
                <Button
                  size="icon-xs"
                  variant="ghost"
                  aria-label={gt`Refresh tools for ${{ server: info.label }}`}
                  aria-busy={pending === "refresh" || undefined}
                  disabled={!writable || pending !== undefined}
                  onClick={onRefresh}
                >
                  <RotateCwIcon className={cn(pending === "refresh" && "animate-spin")} />
                </Button>
              }
            />
          )}
          <Button
            size="xs"
            variant="destructive-outline"
            aria-label={gt`Remove ${{ server: info.label }}`}
            disabled={!writable || pending !== undefined}
            onClick={onRemove}
          >
            {gt`Remove`}
          </Button>
        </div>
      </div>
      {fixes.map((fix) => (
        <div key={fix.text} className="mbc-warning mt-2 flex items-start gap-2 text-xs">
          <TriangleAlertIcon className="mt-0.5 size-3.5 shrink-0" />
          <div className="min-w-0 flex-1">
            <p>{fix.text}</p>
            {fix.where ? <code className="mbc-where">{fix.where}</code> : null}
            {fix.retry || fix.offRules || fix.setup ? (
              <div ref={handFocusToRow} className="mt-1.5 flex flex-wrap gap-1.5">
                {fix.setup && writable ? (
                  <HostToolsLink
                    environmentId={host.environmentId}
                    setup={{ ...setup, server: title }}
                  />
                ) : null}
                {fix.retry && onRefresh ? (
                  <Button
                    size="xs"
                    variant="outline"
                    aria-busy={pending === "refresh" || undefined}
                    disabled={!writable || pending !== undefined}
                    onClick={onRefresh}
                  >
                    <RotateCwIcon className={cn(pending === "refresh" && "animate-spin")} />
                    <T>Try again</T>
                  </Button>
                ) : null}
                {fix.offRules ? (
                  <Button size="xs" variant="outline" onClick={onShowOffRules}>
                    <T>Show Off rules</T>
                  </Button>
                ) : null}
              </div>
            ) : null}
          </div>
        </div>
      ))}
      {open ? (
        <ToolsPanel
          key={offRules}
          id={panelId}
          writable={writable && pending !== "remove"}
          initialFilter={offRules > 0 && !short ? "off" : "all"}
          name={name}
          server={title}
          tools={shown.tools}
          confirmed={connection.tools}
          savedOnly={savedOnly}
          available={
            access.kind !== "missing" && access.kind !== "disabled" && access.kind !== "signIn"
          }
          blocked={access.kind === "blocked"}
          perTool={perTool}
          saves={saves}
          sessionOnOlderRules={sessionOnOlderRules}
          onMode={onMode}
        />
      ) : null}
    </div>
  );
}

function ToolsPanel({
  id,
  writable,
  initialFilter,
  name,
  server,
  tools,
  confirmed,
  savedOnly,
  available,
  blocked,
  perTool,
  saves,
  sessionOnOlderRules,
  onMode,
}: {
  id: string;
  writable: boolean;
  initialFilter: ToolFilter;
  name: string;
  server: string;
  /** With the rule each control shows. */
  tools: ReadonlyArray<MatterBotConnectionTool>;
  /** With the last rule the server confirmed. */
  confirmed: ReadonlyArray<MatterBotConnectionTool>;
  savedOnly: boolean;
  available: boolean;
  /** The row above already says an Off rule leaves the server out, and why. */
  blocked: boolean;
  perTool: boolean;
  saves: ReadonlyMap<string, ToolSave>;
  sessionOnOlderRules: boolean;
  onMode: (tool: string, mode: MatterBotToolMode) => void;
}) {
  const gt = useGT();
  const providers = usePerToolProviders();
  const [query, setQuery] = useState("");
  const [filter, setFilter] = useState<ToolFilter>(initialFilter);
  // A tool changed under the current filter stays listed while the focus is in its row, so
  // the control in use never disappears.
  const [kept, setKept] = useState<ReadonlySet<string>>(new Set());
  // It also stays, wherever the focus went, while its save is sent or its answer shows: the
  // answer is announced in its row. Searching or filtering again lets it go.
  const [changed, setChanged] = useState<ReadonlySet<string>>(new Set());
  const search = useRef<HTMLInputElement>(null);
  const offHintId = useId();
  const searchable = tools.length > FILTER_FROM_TOOLS;
  // A list too short for the toolbar shows every tool: a rule filter left from a longer list
  // would have no control to undo it.
  const rule = searchable ? filter : "all";
  // The filter counts what the search found, so a count is the length of its list.
  const found = filterTools(tools, searchable ? query : "", "all");
  const counts = modeCounts(found);
  const matching = new Set(
    found.filter((tool) => rule === "all" || tool.mode === rule).map((tool) => tool.name),
  );
  const listed = tools.filter(
    (tool) =>
      matching.has(tool.name) ||
      kept.has(tool.name) ||
      (changed.has(tool.name) && saves.has(saveKey(server, tool.name))),
  );
  const refilter = (next: () => void) => {
    next();
    setKept(new Set());
    setChanged(new Set());
  };
  const count = (label: string, total: number) => (
    <>
      {label} <span className="mbc-n">{total}</span>
    </>
  );
  const heading =
    tools.length === 0
      ? null
      : !available
        ? {
            title: gt`Saved rules`,
            text: gt`Kept for when ${{ server }} is available again. They change nothing until then.`,
          }
        : perTool
          ? null
          : {
              title: gt`Saved for ${{ providers: providers.all }}`,
              text:
                blocked || savedOnly
                  ? gt`These rules apply when ${{ name }} runs on ${{ providers: providers.any }}.`
                  : gt`Matter can share only the whole server with this provider. Off excludes it. Allow and Ask apply when ${{ name }} runs on ${{ providers: providers.any }}.`,
            };
  // What a save says when it changed nothing for this model: who the rule is kept for.
  const keptNote =
    available && !perTool ? gt`Saved for ${{ providers: providers.all }}` : gt`Saved`;
  // On a whole-server model one Off rule costs the bot the whole server: said at every Off
  // control, where a screen reader is when it chooses.
  const wholeServer = available && !savedOnly && !perTool && tools.length > 0;
  return (
    <div id={id} className="mbc-panel mt-3" data-mbc-saved-only={heading === null ? undefined : ""}>
      {heading ? (
        <div className="mbc-panel-note flex items-start gap-2 px-3 py-2.5">
          <InfoIcon className="mt-0.5 size-3.5 shrink-0" />
          <p>
            <strong className="block">{heading.title}</strong>
            {heading.text}
          </p>
          {wholeServer ? (
            // Read only as the Off controls' description, which a hidden element still gives.
            <span id={offHintId} hidden>
              {gt`Off on any tool stops Matter from sharing the whole ${{ server }} server.`}
            </span>
          ) : null}
        </div>
      ) : null}
      {tools.length === 0 ? (
        <p className="mbc-note px-3 py-2.5">
          <T>No tools listed yet.</T>
        </p>
      ) : (
        <>
          {searchable ? (
            <div className="mbc-toolbar flex flex-wrap items-center gap-2 px-3 py-2">
              <InputGroup className="min-w-36 flex-1 basis-44">
                <InputGroupAddon>
                  <SearchIcon aria-hidden className="size-3.5" />
                </InputGroupAddon>
                <InputGroupInput
                  ref={search}
                  type="search"
                  size="sm"
                  value={query}
                  aria-label={gt`Search ${{ server }}'s tools`}
                  placeholder={gt`Search ${{ count: tools.length }} tools`}
                  onChange={(event) => refilter(() => setQuery(event.currentTarget.value))}
                  onKeyDown={(event) => {
                    // Esc clears the search first; an empty field lets it through.
                    if (event.key !== "Escape" || query === "") return;
                    event.stopPropagation();
                    refilter(() => setQuery(""));
                  }}
                />
              </InputGroup>
              <MatterSegmented
                label={gt`Show tools by rule`}
                value={filter}
                onChange={(next) => refilter(() => setFilter(next))}
                options={[
                  { value: "all", label: count(gt`All`, found.length) },
                  { value: "allow", label: count(gt`Allow`, counts.allow) },
                  { value: "ask", label: count(gt`Ask`, counts.ask) },
                  { value: "off", label: count(gt`Off`, counts.off) },
                ]}
              />
            </div>
          ) : null}
          {listed.length === 0 ? (
            <div className="mbc-note flex flex-wrap items-center gap-2 px-3 py-3" role="status">
              <span>
                {query.trim() === ""
                  ? gt`No tools with this rule.`
                  : filter === "all"
                    ? gt`No tools match “${{ query: query.trim() }}”.`
                    : gt`No tools match “${{ query: query.trim() }}” with this rule.`}
              </span>
              <Button
                size="xs"
                variant="outline"
                onClick={() => {
                  // This button goes away with the list's return: the focus moves to the search.
                  search.current?.focus();
                  refilter(() => {
                    setQuery("");
                    setFilter("all");
                  });
                }}
              >
                <T>Show all</T>
              </Button>
            </div>
          ) : (
            <ul className="mbc-tools" aria-label={gt`${{ server }}'s tools`}>
              {listed.map((tool) => {
                const save = saves.get(saveKey(server, tool.name));
                return (
                  <ToolRow
                    key={tool.name}
                    tool={tool}
                    writable={writable}
                    confirmed={
                      confirmed.find((entry) => entry.name === tool.name)?.mode ?? tool.mode
                    }
                    save={save}
                    keptNote={keptNote}
                    offHintId={wholeServer ? offHintId : undefined}
                    sessionOnOlderRules={sessionOnOlderRules}
                    onMode={(mode) => {
                      setKept((current) => new Set(current).add(tool.name));
                      setChanged((current) => new Set(current).add(tool.name));
                      onMode(tool.name, mode);
                    }}
                    onLeave={() =>
                      setKept((current) => {
                        if (!current.has(tool.name)) return current;
                        const next = new Set(current);
                        next.delete(tool.name);
                        return next;
                      })
                    }
                  />
                );
              })}
            </ul>
          )}
        </>
      )}
    </div>
  );
}

function ToolRow({
  tool,
  writable,
  confirmed,
  save,
  keptNote,
  offHintId,
  sessionOnOlderRules,
  onMode,
  onLeave,
}: {
  /** With the rule its control shows. */
  tool: MatterBotConnectionTool;
  writable: boolean;
  /** The last rule the server confirmed. */
  confirmed: MatterBotToolMode;
  save: ToolSave | undefined;
  /** What a stored rule says when it left the bot's access as it was. */
  keptNote: string;
  /** The text that says what Off costs on a whole-server model, read at the Off control. */
  offHintId: string | undefined;
  sessionOnOlderRules: boolean;
  onMode: (mode: MatterBotToolMode) => void;
  /** The focus left this row. */
  onLeave: () => void;
}) {
  const gt = useGT();
  const modes = useModeNames();
  const statusId = useId();
  const textId = useId();
  const row = useRef<HTMLLIElement>(null);
  const label = toolLabel(tool);
  const failed = save?.phase === "failed" ? save : null;
  const effect = save?.phase === "saved" ? save.effect : null;
  const whole = save?.phase === "saved" ? save.whole : null;
  const [details, setDetails] = useState(false);
  // The text runs past the two lines a row shows, so there is more to read.
  const [clipped, setClipped] = useState(false);
  const watchText = (text: HTMLElement | null) => {
    if (!text) return;
    // Its full height, open or closed, against two of its lines.
    const measure = () =>
      setClipped(text.scrollHeight > 2 * parseFloat(getComputedStyle(text).lineHeight) + 1);
    measure();
    return observeResize(text, measure);
  };
  return (
    <li
      ref={row}
      className="mbc-tool px-3 py-2"
      data-mbc-save={save?.phase}
      onBlur={(event) => {
        if (!event.currentTarget.contains(event.relatedTarget)) onLeave();
      }}
    >
      <div className="flex items-center gap-3">
        <div className="min-w-0 flex-1">
          <p className="mbc-tool-name text-sm">
            {label}
            {/* The name agents call it by, which search also matches. */}
            {tool.title ? <code className="mbc-tool-id">{tool.name}</code> : null}
          </p>
          {tool.description || tool.readOnly ? (
            <p
              ref={watchText}
              id={textId}
              className={cn(
                "text-muted-foreground wrap-anywhere text-xs",
                !details && "line-clamp-2",
              )}
            >
              {tool.readOnly ? <span className="mbc-readonly">{gt`Read-only`}</span> : null}
              {tool.readOnly && tool.description ? " · " : null}
              {tool.description}
            </p>
          ) : null}
          {clipped ? (
            // A 24px target around its 16px line; the row keeps its own padding under it.
            <div className="-mb-1 text-xs">
              <InlineButton
                tone="muted"
                className="min-h-6"
                aria-expanded={details}
                aria-controls={textId}
                aria-label={
                  details
                    ? gt`Hide details for ${{ tool: label }}`
                    : gt`Show details for ${{ tool: label }}`
                }
                onClick={() => setDetails(!details)}
              >
                {details ? gt`Hide details` : gt`Show details`}
              </InlineButton>
            </div>
          ) : null}
        </div>
        <ToggleGroup
          className="shrink-0"
          aria-label={gt`${{ tool: label }} permission`}
          aria-describedby={statusId}
          aria-busy={save?.phase === "saving" || undefined}
          disabled={!writable}
          value={[tool.mode]}
          onValueChange={(next) => {
            // After a failed save, choosing the rule shown asks the server to confirm it.
            const mode = next[0] ?? (failed ? tool.mode : undefined);
            if (mode !== "allow" && mode !== "ask" && mode !== "off") return;
            // Otherwise choosing the rule already shown sends nothing.
            if (mode !== tool.mode || failed) onMode(mode);
          }}
          data-mbc-mode={tool.mode}
          data-mbc-unverified={failed ? "" : undefined}
        >
          <Toggle value="allow">{modes.allow}</Toggle>
          <Toggle value="ask">{modes.ask}</Toggle>
          <Toggle value="off" aria-describedby={offHintId}>
            {modes.off}
          </Toggle>
        </ToggleGroup>
      </div>
      {/* Always mounted, so a screen reader hears the result where the focus already is. */}
      <div id={statusId} role="status" className="mbc-status" data-phase={save?.phase}>
        {save?.phase === "saving" ? (
          <span className="mbc-status-late">
            <T>Saving…</T>
          </span>
        ) : failed ? (
          <>
            <TriangleAlertIcon aria-hidden />
            <span className="min-w-0 flex-1">
              {gt`Couldn't save ${{ wanted: modes[failed.mode] }}. Showing ${{ confirmed: modes[confirmed] }}, the last confirmed rule; it may be out of date.`}
            </span>
            <Button
              size="xs"
              variant="outline"
              disabled={!writable}
              onClick={() => {
                // This button goes away with the retry: the focus moves to the rule being sent.
                row.current
                  ?.querySelectorAll<HTMLElement>('[data-slot="toggle"]')
                  .item(TOOL_MODES.indexOf(failed.mode))
                  ?.focus();
                onMode(failed.mode);
              }}
            >
              {gt`Retry ${{ wanted: modes[failed.mode] }}`}
            </Button>
          </>
        ) : effect === "later" ? (
          // Gone once the working session has ended: the rule applies from then on.
          sessionOnOlderRules ? (
            <>
              <ClockIcon aria-hidden />
              {whole === "out" ? (
                <span>{gt`Saved · Whole server left out of new sessions`}</span>
              ) : whole === "in" ? (
                <span>{gt`Saved · Whole server allowed in new sessions`}</span>
              ) : (
                <span>
                  <T>Saved · Applies to new sessions</T>
                </span>
              )}
            </>
          ) : null
        ) : effect === null ? null : (
          <>
            <CheckIcon aria-hidden />
            <span>
              {whole === "out"
                ? gt`Saved · Whole server left out`
                : whole === "in"
                  ? gt`Saved · Whole server allowed`
                  : effect === "kept"
                    ? keptNote
                    : gt`Saved`}
            </span>
          </>
        )}
      </div>
    </li>
  );
}
