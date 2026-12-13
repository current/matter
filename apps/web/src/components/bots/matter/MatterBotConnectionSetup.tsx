import { isGmailSearch } from "@t3tools/client-runtime/matter/bot-app-search";
import {
  AuthProvidersManageScope,
  AuthSettingsWriteScope,
  type EnvironmentId,
  type MatterBotConnection,
  type MatterBotConnectionPreview,
  type MatterBotConnectionServer,
} from "@t3tools/contracts";
import type { botMcpProviderInfo } from "@t3tools/shared/matterBotGrantsCopy";
import { Link } from "@tanstack/react-router";
import { T, useGT } from "gt-react";
import { PlusIcon, SearchIcon } from "lucide-react";
import { useEffect, useRef, useState, type RefObject } from "react";

import type { EnvironmentPresentation } from "../../../state/environments";
import { useEnvironmentScope } from "../../../state/session";
import { Button } from "../../ui/button";
import {
  Dialog,
  DialogClose,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogPanel,
  DialogPopup,
  DialogTitle,
  DialogTrigger,
} from "../../ui/dialog";
import { InputGroup, InputGroupAddon, InputGroupInput } from "../../ui/input-group";
import { hostToolsLink, type ConnectionSetup } from "./matterBotConnectionNavigation";
import { connectionChoices } from "./matterBotConnections.logic";

function useCanSetUpTools(environmentId: EnvironmentId) {
  const canWrite = useEnvironmentScope(environmentId, AuthSettingsWriteScope);
  const canManage = useEnvironmentScope(environmentId, AuthProvidersManageScope);
  return canWrite && canManage;
}

export function HostToolsLink({
  environmentId,
  setup,
}: {
  environmentId: EnvironmentId;
  setup?: ConnectionSetup;
}) {
  if (!useCanSetUpTools(environmentId)) return null;
  return (
    <Button size="xs" variant="outline" render={<Link {...hostToolsLink(environmentId, setup)} />}>
      <T>Open Tools</T>
    </Button>
  );
}

export function ConnectionPicker({
  label,
  variant,
  buttonRef,
  disabled,
  writing,
  paused,
  onPreview,
  onReload,
  setup,
  open,
  onOpenChange,
  host,
  servers,
  connections,
  provider,
  perTool,
  unlistedAsk,
  onAdd,
}: {
  label: string;
  variant: "outline" | "default";
  buttonRef: RefObject<HTMLButtonElement | null>;
  disabled: boolean;
  writing: boolean;
  paused: boolean;
  onPreview:
    | ((server: string, signal: AbortSignal) => Promise<MatterBotConnectionPreview | null>)
    | undefined;
  onReload: () => void;
  setup: ConnectionSetup;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  host: EnvironmentPresentation;
  servers: readonly MatterBotConnectionServer[];
  connections: readonly MatterBotConnection[];
  provider: ReturnType<typeof botMcpProviderInfo>;
  perTool: boolean;
  unlistedAsk: boolean;
  onAdd: (server: string) => void;
}) {
  const gt = useGT();
  const { name } = setup;
  const [query, setQuery] = useState("");
  const choices = connectionChoices(servers, connections, query);
  const [check, setCheck] = useState<{
    server: string;
    servers: typeof servers;
    result: MatterBotConnectionPreview | "loading" | null;
  } | null>(null);
  const request = useRef<AbortController | null>(null);
  const preview = onPreview && check?.servers === servers ? check : null;
  const cancel = () => {
    request.current?.abort();
    request.current = null;
    setCheck(null);
  };
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- cancel the host request if this bot, project, session or picker is closed.
  useEffect(() => () => request.current?.abort(), []);
  const inspect = async (server: string) => {
    if (!onPreview || disabled || writing || paused || request.current) return;
    const controller = new AbortController();
    request.current = controller;
    setCheck({ server, servers, result: "loading" });
    const result = await onPreview(server, controller.signal).catch(() => null);
    if (controller.signal.aborted) return;
    request.current = null;
    setCheck({ server, servers, result });
  };
  const checking = preview?.result === "loading";
  const canWrite = useCanSetUpTools(host.environmentId);
  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (next) setQuery("");
        else cancel();
        onOpenChange(next);
      }}
    >
      <DialogTrigger
        disabled={disabled}
        render={<Button ref={buttonRef} size="xs" variant={variant} data-mbc-add="" />}
      >
        <PlusIcon />
        {label}
      </DialogTrigger>
      <DialogPopup>
        <DialogHeader>
          <DialogTitle>{gt`Connect an app to ${{ name }}`}</DialogTitle>
          <DialogDescription>
            {gt`MCP servers configured on ${{ host: host.label }}. Grants stay saved even if the tool list fails to load.`}
          </DialogDescription>
        </DialogHeader>
        <DialogPanel>
          {servers.length > 0 ? (
            <>
              <InputGroup>
                <InputGroupAddon>
                  <SearchIcon aria-hidden />
                </InputGroupAddon>
                <InputGroupInput
                  type="search"
                  value={query}
                  aria-label={gt`Search connections`}
                  placeholder={gt`Search apps, servers and tools`}
                  onChange={(event) => {
                    cancel();
                    setQuery(event.currentTarget.value);
                  }}
                  onKeyDown={(event) => {
                    if (event.key !== "Escape" || query === "") return;
                    event.stopPropagation();
                    cancel();
                    setQuery("");
                  }}
                />
              </InputGroup>
              <p className="text-xs text-muted-foreground">
                {provider.savedOnly
                  ? provider.note
                  : perTool
                    ? unlistedAsk
                      ? gt`By default, tools marked read-only run freely. All others ask first, including unlisted tools.`
                      : gt`By default, tools marked read-only run freely. Other listed tools ask first. Unlisted tools follow the bot's approval mode.`
                    : gt`This provider can use only whole servers. Turning one tool Off blocks the server. Allow and Ask don’t apply.`}
              </p>
              {!provider.savedOnly && provider.note ? (
                <p className="text-xs text-muted-foreground">{provider.note}</p>
              ) : null}
              {isGmailSearch(query) ? (
                <p
                  role="status"
                  className="text-sm"
                >{gt`For Gmail inbox permissions, use Gmail in this bot’s settings. MCP servers have separate access.`}</p>
              ) : null}
              {onPreview && choices.some(({ server, granted }) => server.enabled && !granted) ? (
                <p className="text-xs text-muted-foreground">{gt`Checking tools may start or contact the server. It won’t grant access.`}</p>
              ) : null}
              {choices.length ? (
                <ul className="max-h-80 divide-y overflow-y-auto overscroll-contain">
                  {choices.map(({ server, granted, match }) => (
                    <li key={server.name} className="py-2">
                      <div className="flex flex-wrap items-center justify-between gap-3">
                        <div className="min-w-0 flex-[1_1_11rem] wrap-anywhere">
                          <p className="text-sm font-medium">{server.name}</p>
                          <p className="text-xs text-muted-foreground">{server.summary}</p>
                          {preview?.server === server.name ? null : match.kind === "tool" ? (
                            <p className="text-xs">{gt`Last listed · ${{ tool: match.name }}`}</p>
                          ) : match.kind === "workspace" ? (
                            <p className="text-xs">{gt`Possible Google Workspace match. App support is unconfirmed.`}</p>
                          ) : match.kind === "name" ? (
                            <p className="text-xs">{gt`Matched the server name or address`}</p>
                          ) : null}
                          {/executor/i.test(server.name) ? (
                            <p className="text-xs text-muted-foreground">
                              <T>
                                Each Executor tool can reach multiple apps. Gmail access limits
                                apply only to Matter's Gmail tools.
                              </T>
                            </p>
                          ) : null}
                        </div>
                        {!server.enabled || granted ? (
                          <span className="shrink-0 text-xs text-muted-foreground">
                            {!server.enabled ? gt`Turned off` : gt`Already added`}
                          </span>
                        ) : (
                          <div className="flex min-w-0 flex-wrap justify-end gap-1.5">
                            {onPreview && (
                              <Button
                                variant="ghost"
                                size="xs"
                                aria-expanded={preview?.server === server.name}
                                disabled={
                                  disabled ||
                                  writing ||
                                  (checking && preview?.server !== server.name)
                                }
                                onClick={() =>
                                  preview?.server === server.name
                                    ? cancel()
                                    : void inspect(server.name)
                                }
                              >
                                {preview?.server === server.name
                                  ? checking
                                    ? gt`Cancel`
                                    : gt`Hide tools`
                                  : gt`Check tools`}
                              </Button>
                            )}
                            <DialogClose
                              disabled={disabled || writing || checking || paused}
                              render={<Button size="xs" variant="outline" />}
                              aria-label={gt`Grant server access to ${{ name }} on ${{ server: server.name }}`}
                              onClick={() => onAdd(server.name)}
                            >
                              <T>Grant server access</T>
                            </DialogClose>
                          </div>
                        )}
                      </div>
                      {preview?.server === server.name && (
                        <PreviewTools key={server.name} result={preview.result} />
                      )}
                    </li>
                  ))}
                </ul>
              ) : (
                <p role="status" className="text-sm">
                  <T>No matching servers or listed tools</T>
                </p>
              )}
            </>
          ) : (
            <p className="text-sm">{gt`No MCP servers available to add.`}</p>
          )}
          <details open={choices.length === 0} className="text-xs text-muted-foreground">
            <summary className="cursor-pointer text-foreground">{gt`Missing an app?`}</summary>
            <p className="mt-1">
              {canWrite
                ? gt`Open Tools on ${{ host: host.label }}. Import a server from an agent or add its URL or command. Enable it, sign in if needed, then return here to grant access.`
                : gt`To add a server or sign in, open Settings → Tools on ${{ host: host.label }} with permission to manage providers and settings.`}
            </p>
          </details>
        </DialogPanel>
        <DialogFooter variant="bare">
          <DialogClose render={<Button size="xs" variant="ghost" />}>
            <T>Cancel</T>
          </DialogClose>
          <Button
            size="xs"
            variant="outline"
            disabled={disabled || writing || checking}
            onClick={() => {
              cancel();
              onReload();
            }}
          >
            <T>Check again</T>
          </Button>
          <HostToolsLink environmentId={host.environmentId} setup={setup} />
        </DialogFooter>
      </DialogPopup>
    </Dialog>
  );
}

function PreviewTools({ result }: { result: MatterBotConnectionPreview | "loading" | null }) {
  const gt = useGT();
  const [query, setQuery] = useState("");
  if (result === "loading")
    return (
      <p role="status" className="py-1 text-xs text-muted-foreground">{gt`Checking tools…`}</p>
    );
  if (!result || result.listErrorKind)
    return (
      <p role="status" className="py-1 text-xs">
        {result?.listErrorKind === "sign_in"
          ? gt`Sign in under Settings → Tools, then check again.`
          : gt`Couldn’t list tools. No access was granted.`}
      </p>
    );
  if (!result.total)
    return <p role="status" className="py-1 text-xs">{gt`The server listed no tools.`}</p>;
  const term = query.toLowerCase().trim();
  const shown = result.tools.filter((tool) => tool.name.toLowerCase().includes(term));
  return (
    <div className="mt-2 flex flex-col gap-2 border-l pl-3 text-xs">
      <p role="status" className="text-muted-foreground">
        {term
          ? gt`${{ count: shown.length }} of ${{ total: result.tools.length }} tools. Filtering the list won’t limit server access.`
          : gt`Tools listed · ${{ count: result.total }}`}
        {result.total > result.tools.length ? (
          <span className="block">{gt`Only the first ${{ count: result.tools.length }} of ${{ total: result.total }} tools are shown and searchable.`}</span>
        ) : null}
      </p>
      {result.tools.length >= 8 ? (
        <InputGroup>
          <InputGroupInput
            type="search"
            placeholder={gt`Search tools`}
            aria-label={gt`Search tools`}
            value={query}
            onChange={(event) => setQuery(event.currentTarget.value)}
            onKeyDown={(event) => {
              if (event.key !== "Escape" || !query) return;
              event.stopPropagation();
              setQuery("");
            }}
          />
        </InputGroup>
      ) : null}
      {shown.length === 0 ? <p>{gt`No matching tools`}</p> : null}
      <ul className="flex flex-col gap-1.5">
        {shown.map((tool) => (
          <li key={tool.name} className="flex items-center justify-between gap-3">
            <span className="min-w-0 wrap-anywhere">{tool.name}</span>
            {tool.readOnly ? (
              <span className="shrink-0 text-muted-foreground">{gt`Marked read-only`}</span>
            ) : null}
          </li>
        ))}
      </ul>
    </div>
  );
}
