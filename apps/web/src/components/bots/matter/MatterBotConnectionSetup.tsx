import { AuthProvidersManageScope, AuthSettingsWriteScope } from "@t3tools/contracts/auth";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import {
  isHostManagedBotConnection,
  parseGoogleBotConnection,
  type MatterBotApiInstall,
  type MatterBotConnection,
  type MatterBotConnectionPreview,
  type MatterBotConnectionServer,
  type MatterBotGoogleGrant,
} from "@t3tools/contracts/matterBotConnections";
import {
  validateApiConnectorDraft,
  type ApiConnectorValidationError,
} from "@t3tools/shared/matterBotConnections";
import type { botMcpProviderInfo } from "@t3tools/shared/matterBotGrantsCopy";
import { Link } from "@tanstack/react-router";
import { T, useGT } from "gt-react";
import { SearchIcon } from "lucide-react";
import {
  createContext,
  useContext,
  useEffect,
  useId,
  useRef,
  useState,
  type ReactNode,
} from "react";

import { SettingsRow } from "../../settings/settingsLayout";
import type { EnvironmentPresentation } from "../../../state/environments";
import { useEnvironmentScope } from "../../../state/session";
import { MatterSegmented } from "../../matter/kit/MatterSegmented";
import { Button } from "../../ui/button";
import { Input } from "../../ui/input";
import { InputGroup, InputGroupAddon, InputGroupInput } from "../../ui/input-group";
import { Label } from "../../ui/label";
import { Select, SelectItem, SelectPopup, SelectTrigger, SelectValue } from "../../ui/select";
import { Textarea } from "../../ui/textarea";
import { hostToolsLink, type ConnectionSetup } from "./matterBotConnectionNavigation";
import { connectionChoices } from "./matterBotConnections.logic";
import { matterBotErrorMessage } from "./matterBotsApi";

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
      <T>Open MCP servers</T>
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
                ? gt`Add a server by URL or command in MCP servers on ${{ host: host.label }}, then return here to grant access.`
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
  disabled: boolean;
  writing: boolean;
  connections: readonly MatterBotConnection[];
  onConnect: (service: GoogleService) => void;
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
      <div className="flex flex-wrap items-center gap-2 px-3 py-3 sm:px-4">
        {google ? (
          <Button
            size="xs"
            variant="outline"
            disabled={google.disabled}
            onClick={() => google.onConnect(service)}
          >
            {service === "gmail" ? gt`Connect Gmail` : gt`Connect Google Calendar`}
          </Button>
        ) : null}
        {children}
      </div>
    </>
  );
}
