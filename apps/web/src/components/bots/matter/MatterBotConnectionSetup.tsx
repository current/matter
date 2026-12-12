import {
  AuthProvidersManageScope,
  AuthSettingsWriteScope,
  type EnvironmentId,
  type MatterBotConnection,
  type MatterBotConnectionServer,
} from "@t3tools/contracts";
import type { botMcpProviderInfo } from "@t3tools/shared/matterBotGrantsCopy";
import { Link } from "@tanstack/react-router";
import { T, useGT } from "gt-react";
import { PlusIcon, SearchIcon } from "lucide-react";
import { useState, type RefObject } from "react";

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
  const canWrite = useCanSetUpTools(host.environmentId);
  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (next) setQuery("");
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
                  placeholder={gt`Search servers and listed tools`}
                  onChange={(event) => setQuery(event.currentTarget.value)}
                  onKeyDown={(event) => {
                    if (event.key !== "Escape" || query === "") return;
                    event.stopPropagation();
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
              {choices.length ? (
                <ul className="max-h-64 divide-y overflow-y-auto overscroll-contain">
                  {choices.map(({ server, granted }) => (
                    <li key={server.name} className="flex items-center justify-between gap-3 py-2">
                      <div className="min-w-0 wrap-anywhere">
                        <p className="text-sm font-medium">{server.name}</p>
                        <p className="text-xs text-muted-foreground">{server.summary}</p>
                        {/executor/i.test(server.name) ? (
                          <p className="text-xs text-muted-foreground">
                            <T>
                              Each Executor tool can reach multiple apps. Gmail access limits apply
                              only to Matter's Gmail tools.
                            </T>
                          </p>
                        ) : null}
                      </div>
                      {!server.enabled || granted ? (
                        <span className="shrink-0 text-xs text-muted-foreground">
                          {!server.enabled ? gt`Turned off` : gt`Already added`}
                        </span>
                      ) : (
                        <DialogClose
                          disabled={disabled || writing}
                          render={<Button size="xs" variant="outline" />}
                          aria-label={gt`Grant ${{ name }} access to ${{ server: server.name }}`}
                          onClick={() => onAdd(server.name)}
                        >
                          <T>Grant access</T>
                        </DialogClose>
                      )}
                    </li>
                  ))}
                </ul>
              ) : (
                <p role="status" className="text-sm">
                  <T>No matching connections</T>
                </p>
              )}
            </>
          ) : (
            <p className="text-sm">{gt`No MCP servers available to add.`}</p>
          )}
          <p className="text-xs text-muted-foreground">
            {canWrite
              ? gt`Missing an app? Open Tools on ${{ host: host.label }}. Import a server from an agent or add its URL or command. Enable it, sign in if needed, then return here to grant access.`
              : gt`To add a server or sign in, open Settings → Tools on ${{ host: host.label }} with permission to manage providers and settings.`}
          </p>
        </DialogPanel>
        <DialogFooter variant="bare">
          <DialogClose render={<Button size="xs" variant="ghost" />}>
            <T>Cancel</T>
          </DialogClose>
          <Button size="xs" variant="outline" disabled={disabled || writing} onClick={onReload}>
            <T>Check again</T>
          </Button>
          <HostToolsLink environmentId={host.environmentId} setup={setup} />
        </DialogFooter>
      </DialogPopup>
    </Dialog>
  );
}
