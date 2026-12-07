/* oxlint-disable shadcn/no-unknown-classes -- the `mbc-*` classes come from the fork stylesheet matter/bot-connections.css, which loads outside Tailwind. */
import type {
  MatterBotConnection,
  MatterBotConnectionServer,
  MatterBotConnectionTool,
  MatterBotToolMode,
  MatterBotWithActivity,
} from "@t3tools/contracts";
import { T, useGT } from "gt-react";
import {
  ChevronRightIcon,
  InfoIcon,
  LoaderCircleIcon,
  PlugIcon,
  PlusIcon,
  RotateCwIcon,
  TriangleAlertIcon,
  XIcon,
} from "lucide-react";
import { useRef, useState } from "react";

import type { MatterApiConfig } from "../../../addons/matterApi";
import { requestConfirmDialog } from "../../../confirmDialog";
import { cn } from "../../../lib/utils";
import { SettingsSection } from "../../settings/settingsLayout";
import { Button } from "../../ui/button";
import { Menu, MenuItem, MenuPopup, MenuTrigger } from "../../ui/menu";
import { SharedTooltipTrigger } from "../../ui/shared-tooltip";
import { toastManager } from "../../ui/toast";
import { Toggle, ToggleGroup } from "../../ui/toggle-group";
import { matterBotConnectionsApi } from "./matterBotConnectionsApi";
import { matterBotErrorMessage, useMatterBotsQuery } from "./matterBotsApi";

const MODES: ReadonlyArray<MatterBotToolMode> = ["allow", "ask", "off"];
type Pending = "add" | "refresh" | "remove" | "save";

/**
 * The user's MCP servers this bot may use, and per tool whether it runs freely, asks on the
 * approval card, or stays hidden. The server enforces it: a bot's chats get nothing else.
 */
export function MatterBotConnections({
  config,
  bot,
}: {
  config: MatterApiConfig;
  bot: MatterBotWithActivity;
}) {
  const gt = useGT();
  const [reloads, setReloads] = useState(0);
  // Keyed on the model's instance: whether it can enforce single-tool rules depends on it.
  const loaded = useMatterBotsQuery(
    `${bot.id}:connections:${bot.providerInstanceId}:${reloads}`,
    () => matterBotConnectionsApi.state(config, bot.id),
  );
  // Answers from writes until the next full read replaces them.
  const [local, setLocal] = useState<{ base: unknown; connections: MatterBotConnection[] } | null>(
    null,
  );
  // One action at a time per server; its controls wait until it ends.
  const [pending, setPending] = useState<ReadonlyMap<string, Pending>>(new Map());
  const [open, setOpen] = useState<ReadonlySet<string>>(new Set());
  const addButton = useRef<HTMLButtonElement>(null);
  const state = loaded.data;
  const connections =
    local !== null && local.base === state ? local.connections : [...(state?.connections ?? [])];
  const servers = state?.servers ?? [];
  const unconnected = servers.filter(
    (server) => !connections.some((connection) => connection.server === server.name),
  );
  const perTool = state?.perTool ?? true;

  // Applied to the newest list, so answers that arrive together all land.
  const replace = (next: MatterBotConnection | null, server: string) =>
    setLocal((previous) => {
      const current =
        previous !== null && previous.base === state
          ? previous.connections
          : [...(state?.connections ?? [])];
      const rest = current.filter((entry) => entry.server !== server);
      return {
        base: state,
        connections: (next === null ? rest : [...rest, next]).toSorted((left, right) =>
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
    if (pending.has(server)) return Promise.resolve();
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
  const add = (server: string) =>
    run(server, "add", gt`Could not connect ${{ server }}`, async () => {
      replace(await matterBotConnectionsApi.add(config, bot.id, server), server);
      setOpen((current) => new Set(current).add(server));
    });
  const refresh = (server: string) =>
    run(server, "refresh", gt`Could not refresh ${{ server }}`, async () => {
      replace(await matterBotConnectionsApi.refresh(config, bot.id, server), server);
    });
  const remove = async (server: string) => {
    const message = `${gt`Remove ${{ server }} from ${{ name: bot.name }}?`}\n${gt`Its chats lose this server, and its tool rules are forgotten.`}`;
    const confirmed =
      (await requestConfirmDialog(message, { variant: "destructive" })) ?? window.confirm(message);
    if (!confirmed) return;
    await run(server, "remove", gt`Could not remove ${{ server }}`, async () => {
      await matterBotConnectionsApi.remove(config, bot.id, server);
      replace(null, server);
      // The row and its focused button are gone; focus moves to the section's action.
      addButton.current?.focus();
    });
  };
  const setMode = (connection: MatterBotConnection, tool: string, mode: MatterBotToolMode) => {
    if (pending.has(connection.server)) return;
    replace(
      {
        ...connection,
        tools: connection.tools.map((entry) => (entry.name === tool ? { ...entry, mode } : entry)),
      },
      connection.server,
    );
    void run(connection.server, "save", gt`Could not save ${{ tool }}`, () =>
      matterBotConnectionsApi
        .setModes(config, bot.id, connection.server, { [tool]: mode })
        .then((saved) => replace(saved, connection.server))
        .catch((error: unknown) => {
          // A failed save shows the stored rule again.
          setReloads((count) => count + 1);
          throw error;
        }),
    );
  };
  const toggle = (server: string) =>
    setOpen((current) => {
      const next = new Set(current);
      if (!next.delete(server)) next.add(server);
      return next;
    });

  const addMenu = (
    <Menu>
      <MenuTrigger
        render={
          <Button
            ref={addButton}
            size="xs"
            variant="outline"
            disabled={state === null}
            data-mbc-add=""
          />
        }
      >
        <PlusIcon />
        <T>Add</T>
      </MenuTrigger>
      <MenuPopup align="end" className="w-72 max-w-[calc(100vw-2rem)]">
        {unconnected.length === 0 ? (
          <MenuItem disabled>
            {servers.length === 0 ? (
              <T>No MCP servers on this computer yet</T>
            ) : (
              <T>Every MCP server is connected</T>
            )}
          </MenuItem>
        ) : (
          unconnected.map((server) => (
            <MenuItem
              key={server.name}
              disabled={!server.enabled || pending.has(server.name)}
              onClick={() => void add(server.name)}
            >
              <span className="flex min-w-0 flex-col">
                <span className="truncate">{server.name}</span>
                <span className="text-muted-foreground truncate text-xs">
                  {server.enabled ? server.summary : gt`Off in your MCP settings`}
                </span>
              </span>
            </MenuItem>
          ))
        )}
      </MenuPopup>
    </Menu>
  );

  const adding = [...pending]
    .filter(
      ([server, action]) =>
        action === "add" && !connections.some((connection) => connection.server === server),
    )
    .map(([server]) => server);

  return (
    <SettingsSection title={gt`Connections`} headerAction={addMenu} data-matter-bot-connections="">
      <div role="status" className="contents">
        {loaded.error ? (
          <div className="mbc-note flex items-start gap-2 px-3 py-2.5 sm:px-4">
            <TriangleAlertIcon className="mt-0.5 size-3.5 shrink-0" />
            <div className="min-w-0 flex-1">
              <p className="text-foreground">
                <T>Couldn't load connections.</T>
              </p>
              <p>{matterBotErrorMessage(loaded.error)}</p>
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
      </div>
      {state !== null && connections.length === 0 && adding.length === 0 ? (
        <div className="flex items-start gap-3 px-3 py-3 sm:px-4">
          <span className="mbc-tile" aria-hidden>
            <PlugIcon />
          </span>
          <div className="min-w-0 space-y-0.5">
            <h3 className="text-sm font-medium">
              <T>No connections</T>
            </h3>
            <p className="text-muted-foreground text-xs leading-relaxed">
              {servers.length === 0 ? (
                <T>
                  Its chats get none of your MCP servers. There are none on this computer yet; ask
                  any chat to add one.
                </T>
              ) : (
                <T>Its chats get none of your MCP servers until you add one here.</T>
              )}
            </p>
          </div>
        </div>
      ) : null}
      {state !== null && !perTool && connections.length > 0 ? (
        <p className="mbc-note flex items-start gap-2 px-3 py-2.5 sm:px-4">
          <InfoIcon className="mt-0.5 size-3.5 shrink-0" />
          <T>
            This bot's model can't set rules for single tools. A connected server's tools follow the
            bot's own approval mode, and a server with any tool set to Off is left out of its chats.
          </T>
        </p>
      ) : null}
      {connections.map((connection) => (
        <ConnectionRow
          key={connection.server}
          connection={connection}
          server={servers.find((server) => server.name === connection.server)}
          perTool={perTool}
          open={open.has(connection.server)}
          pending={pending.get(connection.server)}
          onToggle={() => toggle(connection.server)}
          onRefresh={() => void refresh(connection.server)}
          onRemove={() => void remove(connection.server)}
          onMode={(tool, mode) => setMode(connection, tool, mode)}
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
    </SettingsSection>
  );
}

function ConnectionRow({
  connection,
  server,
  perTool,
  open,
  pending,
  onToggle,
  onRefresh,
  onRemove,
  onMode,
}: {
  connection: MatterBotConnection;
  server: MatterBotConnectionServer | undefined;
  perTool: boolean;
  open: boolean;
  pending: Pending | undefined;
  onToggle: () => void;
  onRefresh: () => void;
  onRemove: () => void;
  onMode: (tool: string, mode: MatterBotToolMode) => void;
}) {
  const gt = useGT();
  const counts = MODES.map(
    (mode) => connection.tools.filter((tool) => tool.mode === mode).length,
  ) as [number, number, number];
  const panelId = `mbc-tools-${connection.server}`;
  const usable = server !== undefined && server.enabled;
  const warning =
    server === undefined
      ? gt`No longer in your MCP servers, so its chats don't get it.`
      : !server.enabled
        ? gt`Off in your MCP settings, so its chats don't get it.`
        : connection.listError === null
          ? null
          : connection.tools.length > 0
            ? gt`Couldn't refresh its tools: ${{ error: connection.listError }} Showing the last list.`
            : gt`Couldn't list its tools: ${{ error: connection.listError }} Refresh to try again.`;
  const summary = !perTool ? (
    counts[2] > 0 ? (
      <T>Left out of its chats: a tool is Off</T>
    ) : (
      <T>In its chats</T>
    )
  ) : connection.tools.length === 0 ? (
    <T>No tools listed</T>
  ) : (
    <>
      <T>Allow</T> {counts[0]} · <T>Ask</T> {counts[1]} · <T>Off</T> {counts[2]}
    </>
  );
  return (
    <div
      data-slot="settings-row"
      className="mbc-row px-3 py-3 sm:px-4"
      data-open={open || undefined}
    >
      <div className="flex items-center gap-3">
        <button
          type="button"
          className="mbc-head flex min-w-0 flex-1 items-center gap-3 text-left"
          aria-expanded={open}
          aria-controls={panelId}
          onClick={onToggle}
        >
          <span className="mbc-tile" aria-hidden>
            <PlugIcon />
          </span>
          <span className="min-w-0 flex-1">
            <span className="block truncate text-sm font-medium">{connection.server}</span>
            <span className="mbc-counts block">{summary}</span>
          </span>
          <ChevronRightIcon
            aria-hidden
            className={cn(
              "text-muted-foreground size-4 shrink-0 transition-transform duration-150",
              open && "rotate-90",
            )}
          />
        </button>
        <SharedTooltipTrigger
          label={gt`Refresh tools`}
          render={
            <Button
              size="icon-xs"
              variant="ghost"
              aria-label={gt`Refresh tools for ${{ server: connection.server }}`}
              disabled={pending !== undefined || !usable}
              onClick={onRefresh}
            >
              <RotateCwIcon className={cn(pending === "refresh" && "animate-spin")} />
            </Button>
          }
        />
        <SharedTooltipTrigger
          label={gt`Remove`}
          render={
            <Button
              size="icon-xs"
              variant="ghost"
              aria-label={gt`Remove ${{ server: connection.server }}`}
              disabled={pending !== undefined}
              onClick={onRemove}
            >
              <XIcon />
            </Button>
          }
        />
      </div>
      {warning ? (
        <p className="mbc-warning mt-2 flex items-start gap-2 text-xs">
          <TriangleAlertIcon className="mt-0.5 size-3.5 shrink-0" />
          <span>{warning}</span>
        </p>
      ) : null}
      {open ? (
        <ul
          id={panelId}
          className="mbc-tools mt-3"
          aria-label={gt`Tools`}
          aria-busy={pending !== undefined || undefined}
        >
          {connection.tools.length === 0 ? (
            <li className="mbc-note px-3 py-2.5">
              <T>No tools listed yet.</T>
            </li>
          ) : (
            connection.tools.map((tool) => (
              <ToolRow
                key={tool.name}
                tool={tool}
                disabled={pending !== undefined}
                onMode={(mode) => onMode(tool.name, mode)}
              />
            ))
          )}
        </ul>
      ) : null}
    </div>
  );
}

function ToolRow({
  tool,
  disabled,
  onMode,
}: {
  tool: MatterBotConnectionTool;
  disabled: boolean;
  onMode: (mode: MatterBotToolMode) => void;
}) {
  const gt = useGT();
  const label = tool.title ?? tool.name;
  return (
    <li className="mbc-tool flex flex-wrap items-center gap-x-3 gap-y-2 px-3 py-2">
      <div className="min-w-40 flex-1">
        <p className="text-sm break-words">{label}</p>
        {tool.description || tool.readOnly ? (
          <p className="text-muted-foreground line-clamp-2 text-xs">
            {tool.readOnly ? <span className="mbc-readonly">{gt`Read-only`}</span> : null}
            {tool.readOnly && tool.description ? " · " : null}
            {tool.description}
          </p>
        ) : null}
      </div>
      <ToggleGroup
        aria-label={gt`${{ tool: label }} permission`}
        value={[tool.mode]}
        disabled={disabled}
        onValueChange={(next) => {
          const mode = next[0];
          if (mode === "allow" || mode === "ask" || mode === "off") onMode(mode);
        }}
        data-mbc-mode={tool.mode}
      >
        <Toggle value="allow">
          <T>Allow</T>
        </Toggle>
        <Toggle value="ask">
          <T>Ask</T>
        </Toggle>
        <Toggle value="off">
          <T>Off</T>
        </Toggle>
      </ToggleGroup>
    </li>
  );
}
