import { isGmailSearch } from "@t3tools/client-runtime/matter/bot-app-search";
import {
  AuthProvidersManageScope,
  AuthSettingsWriteScope,
  isHostManagedBotConnection,
  parseGoogleBotConnection,
  parseBotPresetServer,
  type EnvironmentId,
  type MatterBotApiInstall,
  type MatterBotConnection,
  type MatterBotConnectionPreview,
  type MatterBotConnectionServer,
  type MatterBotGoogleCallback,
  type MatterBotGoogleGrant,
} from "@t3tools/contracts";
import {
  parseGoogleCallbackInput,
  validateApiConnectorDraft,
  type ApiConnectorValidationError,
} from "@t3tools/shared/matterBotConnections";
import type { botMcpProviderInfo } from "@t3tools/shared/matterBotGrantsCopy";
import { Link } from "@tanstack/react-router";
import { T, useGT } from "gt-react";
import { ExternalLinkIcon, PlusIcon, SearchIcon } from "lucide-react";
import {
  createContext,
  useContext,
  useEffect,
  useEffectEvent,
  useId,
  useRef,
  useState,
  type ReactNode,
  type RefObject,
} from "react";

import type { MatterApiConfig } from "../../../addons/matterApi";
import { PresetApps } from "./MatterBotPresetApps";
import { ensureLocalApi } from "../../../localApi";
import { SettingsRow } from "../../settings/settingsLayout";
import type { EnvironmentPresentation } from "../../../state/environments";
import { useEnvironmentScope } from "../../../state/session";
import { MatterSegmented } from "../../matter/kit/MatterSegmented";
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
import { Input } from "../../ui/input";
import { InputGroup, InputGroupAddon, InputGroupInput } from "../../ui/input-group";
import { Label } from "../../ui/label";
import { Select, SelectItem, SelectPopup, SelectTrigger, SelectValue } from "../../ui/select";
import { Textarea } from "../../ui/textarea";
import {
  hostToolsLink,
  type ConnectionIntent,
  type ConnectionSetup,
} from "./matterBotConnectionNavigation";
import { connectionChoices } from "./matterBotConnections.logic";
import { matterBotErrorMessage } from "./matterBotsApi";

export type PickerSection = "apps" | "mcp" | "google" | "api";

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
      return gt`Use a valid non-reserved header or parameter name (letters, numbers, hyphens, underscores).`;
    case "credential_required":
      return gt`Enter the authentication credential.`;
    case "credential_invalid":
      return gt`Credentials can’t contain line breaks.`;
  }
}

interface PickerProps {
  presetConfig: MatterApiConfig | null;
  label: string;
  variant: "outline" | "default";
  buttonRef: RefObject<HTMLButtonElement | null>;
  disabled: boolean;
  writing: boolean;
  paused: boolean;
  intent: ConnectionIntent | null;
  onPreview:
    | ((server: string, signal: AbortSignal) => Promise<MatterBotConnectionPreview | null>)
    | undefined;
  onReload: () => void;
  setup: ConnectionSetup;
  onOpenChange: (open: boolean) => void;
  host: Pick<EnvironmentPresentation, "environmentId" | "label">;
  servers: readonly MatterBotConnectionServer[];
  connections: readonly MatterBotConnection[];
  provider: ReturnType<typeof botMcpProviderInfo>;
  perTool: boolean;
  unlistedAsk: boolean;
  onAdd: (server: string) => void;
  onInstallApi: (input: MatterBotApiInstall) => Promise<boolean>;
}

export function CustomServerSetup({
  initialTab = "mcp",
  disabled,
  writing,
  paused,
  onPreview,
  setup,
  host,
  servers,
  connections,
  provider,
  perTool,
  unlistedAsk,
  onAdd,
  onInstallApi,
  onDone,
}: {
  readonly initialTab?: "mcp" | "api";
  readonly disabled: boolean;
  readonly writing: boolean;
  readonly paused: boolean;
  readonly onPreview?:
    | ((server: string, signal: AbortSignal) => Promise<MatterBotConnectionPreview | null>)
    | undefined;
  readonly setup: ConnectionSetup;
  readonly host: Pick<EnvironmentPresentation, "environmentId" | "label">;
  readonly servers: readonly MatterBotConnectionServer[];
  readonly connections: readonly MatterBotConnection[];
  readonly provider: ReturnType<typeof botMcpProviderInfo>;
  readonly perTool: boolean;
  readonly unlistedAsk: boolean;
  readonly onAdd: (server: string) => void;
  readonly onInstallApi: (input: MatterBotApiInstall) => Promise<boolean>;
  readonly onDone?: () => void;
}) {
  const gt = useGT();
  const ids = useId();
  const { name } = setup;
  const [tab, setTab] = useState<"mcp" | "api">(initialTab);
  const [query, setQuery] = useState("");
  const mcpServers = servers.filter((server) => !isHostManagedBotConnection(server.name));
  const choices = connectionChoices(mcpServers, connections, query);
  const [check, setCheck] = useState<{
    server: string;
    servers: typeof servers;
    result: MatterBotConnectionPreview | "loading" | null;
  } | null>(null);
  const request = useRef<AbortController | null>(null);
  const preview = onPreview && check?.servers === servers ? check : null;

  const [apiFormat, setApiFormat] = useState<MatterBotApiInstall["format"]>("rest");
  const [apiUrl, setApiUrl] = useState("");
  const [apiDocument, setApiDocument] = useState("");
  const [apiAuth, setApiAuth] = useState<MatterBotApiInstall["auth"]>("bearer");
  const [apiAuthName, setApiAuthName] = useState("x-api-key");
  const [apiCredential, setApiCredential] = useState("");
  const [apiBusy, setApiBusy] = useState(false);
  const [apiError, setApiError] = useState<string | null>(null);

  const cancel = () => {
    request.current?.abort();
    request.current = null;
    setCheck(null);
  };
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- cancel the host request if this setup view unmounts.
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

  const submitApi = async () => {
    if (disabled || writing || paused || apiBusy) return;
    const validated = validateApiConnectorDraft({
      url: apiUrl,
      format: apiFormat,
      document: apiDocument,
      auth: apiAuth,
      name: apiAuthName,
      credential: apiCredential,
    });
    if (!validated.ok) {
      setApiError(apiValidationMessage(gt, validated.error));
      return;
    }
    setApiBusy(true);
    setApiError(null);
    try {
      const ok = await onInstallApi(validated.value);
      if (ok) {
        setApiUrl("");
        setApiDocument("");
        setApiCredential("");
        onDone?.();
      }
    } catch (error) {
      setApiError(matterBotErrorMessage(error));
    }
    setApiBusy(false);
  };

  const authLabels: Record<MatterBotApiInstall["auth"], string> = {
    none: gt`No authentication`,
    bearer: gt`Bearer token`,
    header: gt`API key header`,
    query: gt`Query parameter`,
  };

  return (
    <div className="space-y-4">
      <div className="max-w-full overflow-x-auto">
        <MatterSegmented<"mcp" | "api">
          label={gt`Custom server type`}
          value={tab}
          onChange={(next) => {
            cancel();
            setTab(next);
          }}
          options={[
            { value: "mcp", label: gt`MCP servers` },
            { value: "api", label: gt`OpenAPI / GraphQL / REST` },
          ]}
        />
      </div>

      {tab === "mcp" ? (
        <div className="space-y-3">
          {mcpServers.length > 0 ? (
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
              {choices.length ? (
                <ul className="max-h-72 divide-y divide-border/60 overflow-y-auto overscroll-contain rounded-xl border border-border/60">
                  {choices.map(({ server, granted, match }) => (
                    <li key={server.name} className="px-3 py-2.5">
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
                        </div>
                        {!server.enabled || granted ? (
                          <span className="shrink-0 text-xs text-muted-foreground">
                            {!server.enabled ? gt`Turned off` : gt`Already added`}
                          </span>
                        ) : (
                          <div className="flex min-w-0 flex-wrap justify-end gap-1.5">
                            {onPreview ? (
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
                            ) : null}
                            <Button
                              size="xs"
                              variant="outline"
                              disabled={disabled || writing || checking || paused}
                              aria-label={gt`Grant server access to ${{ name }} on ${{ server: server.name }}`}
                              onClick={() => {
                                onAdd(server.name);
                                onDone?.();
                              }}
                            >
                              <T>Grant server access</T>
                            </Button>
                          </div>
                        )}
                      </div>
                      {preview?.server === server.name ? (
                        <PreviewTools key={server.name} result={preview.result} />
                      ) : null}
                    </li>
                  ))}
                </ul>
              ) : (
                <p role="status" className="text-sm text-muted-foreground">
                  <T>No matching servers or listed tools</T>
                </p>
              )}
            </>
          ) : (
            <p className="text-sm text-muted-foreground">{gt`No MCP servers available to add.`}</p>
          )}
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-border/60 bg-muted/30 px-3 py-2.5 text-xs text-muted-foreground">
            <p className="min-w-0 flex-1">
              {canWrite
                ? gt`Open Tools on ${{ host: host.label }} to add a custom MCP server URL or command, then return here to grant access.`
                : gt`To add a server or sign in, open Settings → MCP servers on ${{ host: host.label }} with permission to manage providers and settings.`}
            </p>
            <HostToolsLink environmentId={host.environmentId} setup={setup} />
          </div>
        </div>
      ) : (
        <form
          className="space-y-3"
          onSubmit={(event) => {
            event.preventDefault();
            void submitApi();
          }}
        >
          <div className="space-y-1.5">
            <Label>{gt`API format`}</Label>
            <MatterSegmented<MatterBotApiInstall["format"]>
              label={gt`API format`}
              value={apiFormat}
              onChange={(next) => {
                setApiError(null);
                setApiFormat(next);
              }}
              options={[
                { value: "rest", label: gt`REST` },
                { value: "openapi", label: gt`OpenAPI` },
                { value: "graphql", label: gt`GraphQL` },
              ]}
            />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor={`${ids}-custom-api-url`}>{gt`Endpoint URL`}</Label>
            <Input
              id={`${ids}-custom-api-url`}
              value={apiUrl}
              placeholder={
                apiFormat === "graphql"
                  ? "https://api.example.com/graphql"
                  : "https://api.example.com"
              }
              onChange={(event) => {
                setApiError(null);
                setApiUrl(event.target.value);
              }}
            />
          </div>
          {apiFormat !== "rest" ? (
            <div className="space-y-1.5">
              <Label htmlFor={`${ids}-custom-api-doc`}>
                {apiFormat === "graphql"
                  ? gt`GraphQL schema (SDL or introspection JSON)`
                  : gt`OpenAPI spec (YAML or JSON)`}
              </Label>
              <Textarea
                id={`${ids}-custom-api-doc`}
                rows={5}
                placeholder={
                  apiFormat === "graphql"
                    ? gt`Paste the GraphQL schema as SDL or introspection JSON.`
                    : gt`Paste the OpenAPI YAML or JSON specification.`
                }
                value={apiDocument}
                onChange={(event) => {
                  setApiError(null);
                  setApiDocument(event.target.value);
                }}
              />
            </div>
          ) : null}
          <div className="space-y-1.5">
            <Label htmlFor={`${ids}-custom-api-auth`}>{gt`Authentication`}</Label>
            <Select
              value={apiAuth}
              onValueChange={(next) => {
                if (next === "none" || next === "bearer" || next === "header" || next === "query") {
                  setApiError(null);
                  setApiAuth(next);
                }
              }}
            >
              <SelectTrigger id={`${ids}-custom-api-auth`} size="sm">
                <SelectValue>{authLabels[apiAuth]}</SelectValue>
              </SelectTrigger>
              <SelectPopup>
                <SelectItem value="none">{authLabels.none}</SelectItem>
                <SelectItem value="bearer">{authLabels.bearer}</SelectItem>
                <SelectItem value="header">{authLabels.header}</SelectItem>
                <SelectItem value="query">{authLabels.query}</SelectItem>
              </SelectPopup>
            </Select>
          </div>
          {apiAuth === "header" || apiAuth === "query" ? (
            <div className="space-y-1.5">
              <Label htmlFor={`${ids}-custom-api-auth-name`}>
                {apiAuth === "header" ? gt`Header name` : gt`Query parameter name`}
              </Label>
              <Input
                id={`${ids}-custom-api-auth-name`}
                value={apiAuthName}
                placeholder={apiAuth === "header" ? "x-api-key" : "api_key"}
                onChange={(event) => {
                  setApiError(null);
                  setApiAuthName(event.target.value);
                }}
              />
            </div>
          ) : null}
          {apiAuth !== "none" ? (
            <div className="space-y-1.5">
              <Label htmlFor={`${ids}-custom-api-cred`}>
                {apiAuth === "bearer" ? gt`Bearer token` : gt`Credential`}
              </Label>
              <Input
                id={`${ids}-custom-api-cred`}
                type="password"
                autoComplete="new-password"
                value={apiCredential}
                onChange={(event) => {
                  setApiError(null);
                  setApiCredential(event.target.value);
                }}
              />
              <p className="text-xs text-muted-foreground">
                {gt`Credentials are encrypted on ${{ host: host.label }} and never sent to the model.`}
              </p>
            </div>
          ) : null}
          {apiError ? (
            <p role="alert" className="text-xs text-destructive">
              {apiError}
            </p>
          ) : null}
          <Button type="submit" size="sm" disabled={disabled || writing || paused || apiBusy}>
            {apiBusy ? gt`Installing…` : gt`Install API connector`}
          </Button>
        </form>
      )}
    </div>
  );
}

export function ConnectionPicker(props: PickerProps) {
  const { label, variant, buttonRef, disabled, intent, onOpenChange } = props;
  return (
    <Dialog open={intent !== null} onOpenChange={onOpenChange}>
      <DialogTrigger
        disabled={disabled}
        render={<Button ref={buttonRef} size="xs" variant={variant} data-mbc-add="" />}
      >
        <PlusIcon />
        {label}
      </DialogTrigger>
      <DialogPopup className="max-w-xl">
        {intent && <ConnectionForm key={JSON.stringify(intent)} {...props} intent={intent} />}
      </DialogPopup>
    </Dialog>
  );
}

function ConnectionForm({
  presetConfig,
  disabled,
  writing,
  paused,
  intent,
  onPreview,
  onReload,
  setup,
  onOpenChange,
  host,
  servers,
  connections,
  provider,
  perTool,
  unlistedAsk,
  onAdd,
  onInstallApi,
}: PickerProps & { intent: ConnectionIntent }) {
  const gt = useGT();
  const ids = useId();
  const { name } = setup;
  const [section, setSection] = useState<PickerSection>(intent.kind);
  const [query, setQuery] = useState("");
  const mcpServers = servers.filter((server) => !isHostManagedBotConnection(server.name));
  const choices = connectionChoices(mcpServers, connections, query);
  const [check, setCheck] = useState<{
    server: string;
    servers: typeof servers;
    result: MatterBotConnectionPreview | "loading" | null;
  } | null>(null);
  const request = useRef<AbortController | null>(null);
  const preview = onPreview && check?.servers === servers ? check : null;

  // HTTP / API connector state
  const [apiFormat, setApiFormat] = useState<MatterBotApiInstall["format"]>("rest");
  const [apiUrl, setApiUrl] = useState("");
  const [apiDocument, setApiDocument] = useState("");
  const [apiAuth, setApiAuth] = useState<MatterBotApiInstall["auth"]>("bearer");
  const [apiAuthName, setApiAuthName] = useState("x-api-key");
  const [apiCredential, setApiCredential] = useState("");
  const [apiBusy, setApiBusy] = useState(false);
  const [apiError, setApiError] = useState<string | null>(null);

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

  const submitApi = async () => {
    if (disabled || writing || paused || apiBusy) return;
    const validated = validateApiConnectorDraft({
      url: apiUrl,
      format: apiFormat,
      document: apiDocument,
      auth: apiAuth,
      name: apiAuthName,
      credential: apiCredential,
    });
    if (!validated.ok) {
      setApiError(apiValidationMessage(gt, validated.error));
      return;
    }
    setApiBusy(true);
    setApiError(null);
    try {
      const ok = await onInstallApi(validated.value);
      if (ok) {
        setApiUrl("");
        setApiDocument("");
        setApiCredential("");
        onOpenChange(false);
      }
    } catch (error) {
      setApiError(matterBotErrorMessage(error));
    }
    setApiBusy(false);
  };

  const authLabels: Record<MatterBotApiInstall["auth"], string> = {
    none: gt`No authentication`,
    bearer: gt`Bearer token`,
    header: gt`API key header`,
    query: gt`Query parameter`,
  };

  return (
    <>
      <DialogHeader>
        <DialogTitle>{gt`Connect an app to ${{ name }}`}</DialogTitle>
        <DialogDescription>
          {gt`Attach an MCP server, sign in with Google, or install an HTTPS API connector on ${{ host: host.label }}.`}
        </DialogDescription>
      </DialogHeader>
      <DialogPanel>
        <div className="max-w-full overflow-x-auto">
          <MatterSegmented<PickerSection>
            label={gt`Connection type`}
            value={section}
            onChange={(next) => {
              cancel();
              setSection(next);
            }}
            options={[
              ...(presetConfig ? [{ value: "apps" as const, label: gt`1-Click Apps` }] : []),
              { value: "mcp", label: gt`MCP servers` },
              { value: "google", label: gt`Google` },
              { value: "api", label: gt`HTTP / API` },
            ]}
          />
        </div>

        {section === "apps" && presetConfig ? (
          <PresetApps
            config={presetConfig}
            initialQuery={parseBotPresetServer(intent.server ?? "")?.id ?? ""}
            botId={setup.botId}
            connections={connections}
            disabled={disabled || writing || paused}
            onConnected={() => {
              onOpenChange(false);
              onReload();
            }}
          />
        ) : null}
        {section === "mcp" ? (
          <>
            {mcpServers.length > 0 ? (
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
                  >{gt`For Gmail OAuth, switch to the Google tab above, or use Gmail in this bot’s settings.`}</p>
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
                  : gt`To add a server or sign in, open Settings → MCP servers on ${{ host: host.label }} with permission to manage providers and settings.`}
              </p>
            </details>
          </>
        ) : null}

        {section === "google" ? (
          <GoogleSignIn
            initialService={intent.googleService}
            onComplete={() => onOpenChange(false)}
          />
        ) : null}

        {section === "api" ? (
          <form
            className="space-y-3"
            onSubmit={(event) => {
              event.preventDefault();
              void submitApi();
            }}
          >
            <div className="space-y-1.5">
              <Label>{gt`API format`}</Label>
              <MatterSegmented<MatterBotApiInstall["format"]>
                label={gt`API format`}
                value={apiFormat}
                onChange={(next) => {
                  setApiError(null);
                  setApiFormat(next);
                }}
                options={[
                  { value: "rest", label: gt`REST` },
                  { value: "openapi", label: gt`OpenAPI` },
                  { value: "graphql", label: gt`GraphQL` },
                ]}
              />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor={`${ids}-api-url`}>{gt`Endpoint URL`}</Label>
              <Input
                id={`${ids}-api-url`}
                value={apiUrl}
                placeholder={
                  apiFormat === "graphql"
                    ? "https://api.example.com/graphql"
                    : "https://api.example.com"
                }
                onChange={(event) => {
                  setApiError(null);
                  setApiUrl(event.target.value);
                }}
              />
            </div>
            {apiFormat !== "rest" ? (
              <div className="space-y-1.5">
                <Label htmlFor={`${ids}-api-doc`}>
                  {apiFormat === "graphql"
                    ? gt`GraphQL schema (SDL or introspection JSON)`
                    : gt`OpenAPI spec (YAML or JSON)`}
                </Label>
                <Textarea
                  id={`${ids}-api-doc`}
                  rows={5}
                  placeholder={
                    apiFormat === "graphql"
                      ? gt`Paste the GraphQL schema as SDL or introspection JSON.`
                      : gt`Paste the OpenAPI YAML or JSON specification.`
                  }
                  value={apiDocument}
                  onChange={(event) => {
                    setApiError(null);
                    setApiDocument(event.target.value);
                  }}
                />
              </div>
            ) : null}
            <div className="space-y-1.5">
              <Label htmlFor={`${ids}-api-auth`}>{gt`Authentication`}</Label>
              <Select
                value={apiAuth}
                onValueChange={(next) => {
                  if (
                    next === "none" ||
                    next === "bearer" ||
                    next === "header" ||
                    next === "query"
                  ) {
                    setApiError(null);
                    setApiAuth(next);
                  }
                }}
              >
                <SelectTrigger id={`${ids}-api-auth`} size="sm">
                  <SelectValue>{authLabels[apiAuth]}</SelectValue>
                </SelectTrigger>
                <SelectPopup>
                  <SelectItem value="none">{authLabels.none}</SelectItem>
                  <SelectItem value="bearer">{authLabels.bearer}</SelectItem>
                  <SelectItem value="header">{authLabels.header}</SelectItem>
                  <SelectItem value="query">{authLabels.query}</SelectItem>
                </SelectPopup>
              </Select>
            </div>
            {apiAuth === "header" || apiAuth === "query" ? (
              <div className="space-y-1.5">
                <Label htmlFor={`${ids}-api-auth-name`}>
                  {apiAuth === "header" ? gt`Header name` : gt`Query parameter name`}
                </Label>
                <Input
                  id={`${ids}-api-auth-name`}
                  value={apiAuthName}
                  placeholder={apiAuth === "header" ? "x-api-key" : "api_key"}
                  onChange={(event) => {
                    setApiError(null);
                    setApiAuthName(event.target.value);
                  }}
                />
              </div>
            ) : null}
            {apiAuth !== "none" ? (
              <div className="space-y-1.5">
                <Label htmlFor={`${ids}-api-cred`}>
                  {apiAuth === "bearer" ? gt`Bearer token` : gt`Credential`}
                </Label>
                <Input
                  id={`${ids}-api-cred`}
                  type="password"
                  autoComplete="new-password"
                  value={apiCredential}
                  onChange={(event) => {
                    setApiError(null);
                    setApiCredential(event.target.value);
                  }}
                />
                <p className="text-xs text-muted-foreground">
                  {gt`Credentials are encrypted on ${{ host: host.label }} and never sent to the model.`}
                </p>
              </div>
            ) : null}
            {apiError ? (
              <p role="alert" className="text-xs text-destructive">
                {apiError}
              </p>
            ) : null}
            <Button type="submit" size="sm" disabled={disabled || writing || paused || apiBusy}>
              {apiBusy ? gt`Installing…` : gt`Install API connector`}
            </Button>
          </form>
        ) : null}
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
        {section === "mcp" || section === "apps" ? (
          <HostToolsLink environmentId={host.environmentId} setup={setup} />
        ) : null}
      </DialogFooter>
    </>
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
          ? gt`Sign in under Settings → MCP servers, then check again.`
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

type GoogleService = MatterBotGoogleGrant["service"];
export const GoogleConnections = createContext<{
  configured: boolean | undefined;
  disabled: boolean;
  writing: boolean;
  paused: boolean;
  connections: readonly MatterBotConnection[];
  onGoogleStart: (grant: MatterBotGoogleGrant) => Promise<string>;
  onGoogleFinish: (callback: MatterBotGoogleCallback) => Promise<boolean>;
  onReload: () => void;
  onRemove: (server: string) => void;
} | null>(null);

export function GoogleAccounts({
  service,
  children,
}: {
  service: GoogleService;
  children?: ReactNode;
}) {
  const gt = useGT();
  const google = useContext(GoogleConnections);
  return (
    <>
      {google?.connections.map(({ server, tools, listError }) => {
        const account = parseGoogleBotConnection(server);
        if (account?.service !== service) return null;
        const access = tools.some((tool) => tool.readOnly === false)
          ? gt`Read and write`
          : gt`Read only`;
        return (
          <SettingsRow
            key={server}
            title={<span className="wrap-anywhere">{account.email}</span>}
            description={
              listError
                ? gt`Google sign-in expired or needs attention for ${{ label: account.email }}. Reconnect or refresh to check again.`
                : gt`Google · ${{ access }}`
            }
            control={
              <Button
                size="xs"
                variant="outline"
                disabled={google.disabled || google.writing}
                aria-label={gt`Disconnect ${{ email: account.email }}`}
                onClick={() => google.onRemove(server)}
              >{gt`Disconnect`}</Button>
            }
          />
        );
      })}
      <div className="space-y-2 px-3 py-3 sm:px-4">
        <GoogleSignIn service={service}>{children}</GoogleSignIn>
      </div>
    </>
  );
}

function GoogleSignIn({
  service,
  initialService,
  children,
  onComplete,
}: {
  service?: GoogleService;
  initialService?: GoogleService | undefined;
  children?: ReactNode;
  onComplete?: () => void;
}) {
  const gt = useGT();
  const google = useContext(GoogleConnections);
  const [googleService, setGoogleService] = useState<"gmail" | "calendar">(
    service ?? initialService ?? "gmail",
  );
  const [googleAccess, setGoogleAccess] = useState<"read" | "write">("read");
  const [authorization, setAuthorization] = useState<
    { url: string; before: readonly MatterBotConnection[] } | "complete" | null
  >(null);
  const pending = authorization === "complete" ? null : authorization;
  const googleAuthUrl = pending?.url ?? null;
  const [googleCallbackInput, setGoogleCallbackInput] = useState("");
  const [googleBusy, setGoogleBusy] = useState<"start" | "finish" | null>(null);
  const [googleError, setGoogleError] = useState<string | null>(null);

  const [blocked, setBlocked] = useState(false);
  const popup = useRef<Window | null>(null);
  const reload = useEffectEvent(() => google?.onReload());
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Google returns in a popup or the system browser on desktop.
  useEffect(() => {
    if (!googleAuthUrl) return;
    const callback = new URL(window.location.href);
    if (callback.hostname === "localhost") callback.hostname = "127.0.0.1";
    const message = (event: MessageEvent) => {
      if (
        (event.origin === window.location.origin || event.origin === callback.origin) &&
        event.source === popup.current &&
        event.data === "matter-google-connected"
      )
        reload();
    };
    const focus = () => reload();
    window.addEventListener("message", message);
    window.addEventListener("focus", focus);
    return () => {
      window.removeEventListener("message", message);
      window.removeEventListener("focus", focus);
    };
  }, [googleAuthUrl]);

  const complete = useEffectEvent(() => onComplete?.());
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Notify the enclosing picker once the host confirms the browser sign-in.
  useEffect(() => {
    if (authorization === "complete") complete();
  }, [authorization]);

  if (
    pending &&
    google?.connections.some(
      (item) =>
        !item.listError &&
        parseGoogleBotConnection(item.server)?.service === googleService &&
        !pending.before.some(
          (old) => old.server === item.server && old.updatedAt === item.updatedAt,
        ),
    )
  ) {
    setAuthorization("complete");
    setGoogleCallbackInput("");
    setGoogleError(null);
  }

  if (!google?.configured)
    return (
      <>
        {google?.configured === false || !service ? (
          <p
            role="status"
            className="text-xs text-muted-foreground"
          >{gt`Add Google OAuth credentials on this host to enable one-click sign-in.`}</p>
        ) : null}
        <div className="flex flex-wrap items-center gap-2">{children}</div>
      </>
    );
  const { disabled, writing, paused } = google;
  const startGoogle = async () => {
    if (disabled || writing || paused || googleBusy !== null) return;
    setGoogleBusy("start");
    setGoogleError(null);
    setGoogleCallbackInput("");
    setAuthorization(null);
    const tab = window.desktopBridge
      ? null
      : window.open("about:blank", "_blank", "popup,width=520,height=720");
    popup.current = tab;
    setBlocked(!tab && !window.desktopBridge);
    try {
      const url = await google.onGoogleStart({ service: googleService, access: googleAccess });
      if (new URL(url).origin !== "https://accounts.google.com") {
        tab?.close();
        setGoogleError(gt`Unable to open link.`);
      } else {
        setAuthorization({ url, before: google.connections });
        if (tab) tab.location.replace(url);
        else if (window.desktopBridge) await ensureLocalApi().shell.openExternal(url);
      }
    } catch (error) {
      tab?.close();
      setGoogleError(matterBotErrorMessage(error));
    }
    setGoogleBusy(null);
  };

  const finishGoogle = async () => {
    if (disabled || writing || paused || googleBusy !== null) return;
    const parsed = parseGoogleCallbackInput(googleCallbackInput, googleAuthUrl);
    if (!parsed) {
      setGoogleError(gt`Paste the full redirect URL (or state and code parameters) from Google.`);
      return;
    }
    setGoogleBusy("finish");
    setGoogleError(null);
    try {
      const ok = await google.onGoogleFinish(parsed);
      if (ok) {
        setAuthorization(null);
        setGoogleCallbackInput("");
        onComplete?.();
      }
    } catch (error) {
      setGoogleError(matterBotErrorMessage(error));
    }
    setGoogleBusy(null);
  };

  return (
    <div className="space-y-3">
      {!service ? (
        <fieldset className="space-y-4" disabled={googleBusy !== null || googleAuthUrl !== null}>
          <div className="space-y-1.5">
            <Label>{gt`Google service`}</Label>
            <MatterSegmented<"gmail" | "calendar">
              label={gt`Google service`}
              value={googleService}
              onChange={setGoogleService}
              options={[
                { value: "gmail", label: gt`Gmail` },
                { value: "calendar", label: gt`Google Calendar` },
              ]}
            />
          </div>
          <div className="space-y-1.5">
            <Label>{gt`Access level`}</Label>
            <MatterSegmented<"read" | "write">
              label={gt`Access level`}
              value={googleAccess}
              onChange={setGoogleAccess}
              options={[
                { value: "read", label: gt`Read only` },
                { value: "write", label: gt`Read and write` },
              ]}
            />
            <p className="text-xs text-muted-foreground">
              {googleAccess === "read"
                ? gt`Read-only tools run freely by default. Write tools won’t be attached.`
                : gt`Read tools run freely by default. Sending mail or creating calendar events asks for approval first.`}
            </p>
          </div>
        </fieldset>
      ) : null}
      <div className="flex flex-wrap items-center gap-2">
        {service ? (
          <Select
            value={googleAccess}
            disabled={
              disabled || paused || writing || googleBusy !== null || googleAuthUrl !== null
            }
            onValueChange={(next) => {
              if (next) setGoogleAccess(next);
            }}
          >
            <SelectTrigger size="sm" aria-label={gt`Access level`}>
              <SelectValue>
                {googleAccess === "read" ? gt`Read only` : gt`Read and write`}
              </SelectValue>
            </SelectTrigger>
            <SelectPopup>
              <SelectItem value="read">{gt`Read only`}</SelectItem>
              <SelectItem value="write">{gt`Read and write`}</SelectItem>
            </SelectPopup>
          </Select>
        ) : null}
        <Button
          size="sm"
          disabled={disabled || writing || paused || googleBusy !== null}
          onClick={() => void startGoogle()}
        >
          <ExternalLinkIcon />
          {googleBusy === "start"
            ? gt`Opening Google…`
            : service === "calendar"
              ? gt`Connect Google Calendar`
              : gt`Sign in with Google`}
        </Button>
        {!googleAuthUrl ? children : null}
        {googleAuthUrl ? (
          <Button
            size="sm"
            variant="outline"
            disabled={disabled || writing || googleBusy !== null}
            onClick={google.onReload}
          >
            {gt`I finished signing in`}
          </Button>
        ) : null}
        {service && googleAuthUrl ? (
          <Button
            size="xs"
            variant="ghost"
            disabled={!!googleBusy}
            onClick={() => {
              popup.current?.close();
              setAuthorization(null);
              setGoogleError(null);
              setGoogleCallbackInput("");
            }}
          >{gt`Cancel`}</Button>
        ) : null}
      </div>
      {googleAuthUrl && blocked ? (
        <a
          className="text-sm underline"
          target="_blank"
          rel="noopener noreferrer"
          href={googleAuthUrl}
        >{gt`Open Google`}</a>
      ) : null}
      {googleAuthUrl ? (
        <details className="space-y-2 text-xs text-muted-foreground">
          <summary className="cursor-pointer">
            {gt`Finish manually with callback URL (optional)`}
          </summary>
          <p className="text-xs text-muted-foreground">
            {gt`If Google redirected to a page this device couldn’t reach, paste the full callback URL below to complete setup.`}
          </p>
          <div className="flex items-center gap-2">
            <Input
              aria-label={gt`Finish manually with callback URL (optional)`}
              value={googleCallbackInput}
              placeholder="https://…/callback?state=…&code=…"
              onChange={(event) => {
                setGoogleError(null);
                setGoogleCallbackInput(event.target.value);
              }}
            />
            <Button
              size="sm"
              variant="outline"
              disabled={
                disabled || writing || paused || googleBusy !== null || !googleCallbackInput.trim()
              }
              onClick={() => void finishGoogle()}
            >
              {googleBusy === "finish" ? gt`Finishing…` : gt`Complete`}
            </Button>
          </div>
        </details>
      ) : null}
      {googleError ? (
        <p role="alert" className="text-xs text-destructive">
          {googleError}
        </p>
      ) : null}
    </div>
  );
}
