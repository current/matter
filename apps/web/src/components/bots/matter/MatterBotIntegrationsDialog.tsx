import { useAtomValue } from "@effect/atom-react";
import {
  botGoogleServiceAccounts,
  botIntegrationStatus,
  botPresetSetup,
  buildIntegrationGalleryOverview,
  filterIntegrationPresets,
  INTEGRATION_GALLERY_CATEGORIES,
  integrationPresetGoogleService,
  type IntegrationGalleryCategory,
  type IntegrationSectionCategory,
} from "@t3tools/client-runtime/matter/bot-app-search";
import {
  AuthOrchestrationOperateScope,
  AuthProvidersManageScope,
  AuthSettingsWriteScope,
} from "@t3tools/contracts/auth";
import type {
  MatterBotApiInstall,
  MatterBotConnection,
  MatterBotGoogleGrant,
} from "@t3tools/contracts/matterBotConnections";
import {
  type MatterBotMcpPreset,
  matterBotMcpPreset,
  parseBotPresetServer,
} from "@t3tools/contracts/matterBotMcpPresets";
import type { MatterBotWithActivity } from "@t3tools/contracts/matterNativeBots";
import { MATTER_GOOGLE_GUIDE_URL } from "@t3tools/shared/matterLinks";
import { parseGoogleCallbackInput } from "@t3tools/shared/matterBotConnections";
import { botMcpProviderInfo } from "@t3tools/shared/matterBotGrantsCopy";
import { useGT, useMessages } from "gt-react";
import {
  ArrowLeftIcon,
  CheckIcon,
  ExternalLinkIcon,
  InfoIcon,
  LoaderCircleIcon,
  PlusIcon,
  SearchIcon,
  SettingsIcon,
  XIcon,
} from "lucide-react";
import { useEffect, useEffectEvent, useRef, useState, type RefObject } from "react";

import type { MatterApiConfig } from "../../../addons/matterApi";
import { ensureLocalApi } from "../../../localApi";
import { cn } from "../../../lib/utils";
import type { EnvironmentPresentation } from "../../../state/environments";
import { serverEnvironment } from "../../../state/server";
import { useEnvironmentScope } from "../../../state/session";
import { MatterSegmented } from "../../matter/kit/MatterSegmented";
import { Button } from "../../ui/button";
import { Dialog, DialogClose, DialogPopup, DialogTitle } from "../../ui/dialog";
import { Input } from "../../ui/input";
import { InputGroup, InputGroupAddon, InputGroupInput } from "../../ui/input-group";
import { Label } from "../../ui/label";
import { ScrollArea } from "../../ui/scroll-area";
import { toastManager } from "../../ui/toast";
import { Tooltip, TooltipPopup, TooltipTrigger } from "../../ui/tooltip";
import { BotAppBrandIcon } from "./BotAppBrandIcon";
import { CustomServerSetup } from "./MatterBotConnectionSetup";
import { usePresetConnect } from "./MatterBotPresetApps";
import type { ConnectionIntent } from "./matterBotConnectionNavigation";
import { matterBotConnectionsApi } from "./matterBotConnectionsApi";
import { matterBotErrorMessage, useMatterBotsQuery } from "./matterBotsApi";

type IntegrationsSubview =
  | { readonly kind: "gallery" }
  | { readonly kind: "custom"; readonly tab: "mcp" | "api" }
  | { readonly kind: "google"; readonly service: "gmail" | "calendar" };

export interface MatterBotIntegrationsDialogProps {
  readonly open: boolean;
  readonly onOpenChange: (open: boolean) => void;
  /** Where to start: the app list, or one way to connect. Read when the dialog opens. */
  readonly intent?: ConnectionIntent | null | undefined;
  readonly config: MatterApiConfig;
  readonly bot: MatterBotWithActivity;
  readonly host: Pick<EnvironmentPresentation, "environmentId" | "label">;
  readonly topic?: string | undefined;
  readonly canEdit?: boolean | undefined;
  readonly canManageProviders?: boolean | undefined;
  /** Something changed; names a server or API just added. */
  readonly onChanged?: ((added?: string) => void) | undefined;
  readonly onOpenSettings?: () => void;
}

/** Until the host answers. Its buttons are off meanwhile. */
const LOADING_HOST = { connections: [], googleConfigured: true };

const viewFor = (intent: ConnectionIntent | null | undefined): IntegrationsSubview =>
  intent?.kind === "google"
    ? { kind: "google", service: intent.googleService ?? "gmail" }
    : intent?.kind === "mcp" || intent?.kind === "api"
      ? { kind: "custom", tab: intent.kind }
      : { kind: "gallery" };

export function MatterBotIntegrationsDialog(props: MatterBotIntegrationsDialogProps) {
  const searchInputRef = useRef<HTMLInputElement>(null);
  return (
    <Dialog open={props.open} onOpenChange={props.onOpenChange}>
      <DialogPopup
        className="max-w-[740px]"
        showCloseButton={false}
        initialFocus={searchInputRef}
        data-matter-integrations=""
      >
        {props.open ? <IntegrationsModalBody {...props} searchInputRef={searchInputRef} /> : null}
      </DialogPopup>
    </Dialog>
  );
}

function IntegrationsModalBody({
  onOpenChange,
  intent,
  config,
  bot,
  host,
  topic,
  canEdit: canEditOverride,
  canManageProviders: canManageProvidersOverride,
  onChanged,
  onOpenSettings,
  searchInputRef,
}: MatterBotIntegrationsDialogProps & {
  readonly searchInputRef: RefObject<HTMLInputElement | null>;
}) {
  const gt = useGT();
  const messages = useMessages();
  const scrollRef = useRef<HTMLDivElement>(null);
  const operateScope = useEnvironmentScope(host.environmentId, AuthOrchestrationOperateScope);
  const settingsScope = useEnvironmentScope(host.environmentId, AuthSettingsWriteScope);
  const manageScope = useEnvironmentScope(host.environmentId, AuthProvidersManageScope);
  const canEdit = canEditOverride ?? (operateScope && settingsScope);
  const manage = canManageProvidersOverride ?? manageScope;
  const driver = useAtomValue(
    serverEnvironment.configValueAtom(host.environmentId),
    (cfg) =>
      cfg?.providers.find((entry) => entry.instanceId === bot.providerInstanceId)?.driver ??
      cfg?.settings?.providerInstances[bot.providerInstanceId]?.driver,
  );

  const [reloads, setReloads] = useState(0);
  const [query, setQuery] = useState(() => parseBotPresetServer(intent?.server ?? "")?.name ?? "");
  const [category, setCategory] = useState<IntegrationGalleryCategory>("all");
  const [view, setView] = useState<IntegrationsSubview>(() => viewFor(intent));
  const [notice, setNotice] = useState<string | null>(null);
  const [customBusy, setCustomBusy] = useState(false);

  // Google sign-in for Gmail and Google Calendar.
  const [googlePendingService, setGooglePendingService] = useState<"gmail" | "calendar" | null>(
    null,
  );
  const [googleAccess, setGoogleAccess] = useState<"read" | "write">("read");
  const [googleAuth, setGoogleAuth] = useState<{
    readonly service: "gmail" | "calendar";
    readonly url: string;
    readonly before: readonly MatterBotConnection[];
  } | null>(null);
  const [googleBlocked, setGoogleBlocked] = useState(false);
  const [googleCallbackInput, setGoogleCallbackInput] = useState("");
  const [googleFinishing, setGoogleFinishing] = useState(false);
  const [googleError, setGoogleError] = useState<string | null>(null);
  const googlePopupRef = useRef<Window | null>(null);

  const loaded = useMatterBotsQuery(
    `integrations:${bot.id}:${bot.providerInstanceId}:${reloads}`,
    () => matterBotConnectionsApi.state(config, bot.id),
  );
  const state = loaded.data;
  const connections = state?.connections ?? [];
  const servers = state?.servers ?? [];
  const presetHost = state ?? LOADING_HOST;
  const provider = botMcpProviderInfo(driver, messages, state);
  const writable = canEdit && bot.enabled && !loaded.loading && !loaded.error && state !== null;
  const presetsEnabled = manage && state?.presetInstall === true;

  const refreshState = (added?: string) => {
    setReloads((count) => count + 1);
    onChanged?.(added);
  };

  const presetConnect = usePresetConnect(config, bot.id, () => {
    refreshState();
  });

  const activePresetAuth =
    presetConnect.activePreset &&
    (presetConnect.activeStep?.kind === "token" || presetConnect.activeStep?.kind === "authorize")
      ? presetConnect.activePreset
      : null;

  // Detect Google OAuth completion when the connection list refreshes after popup return.
  if (
    googleAuth &&
    connections.some(
      (item) =>
        !item.listError &&
        botGoogleServiceAccounts(googleAuth.service, [item]).length > 0 &&
        !googleAuth.before.some(
          (old) => old.server === item.server && old.updatedAt === item.updatedAt,
        ),
    )
  ) {
    setGoogleAuth(null);
    setGoogleCallbackInput("");
    setGoogleError(null);
    setGoogleBlocked(false);
    setView({ kind: "gallery" });
  }

  const reloadOnGoogleReturn = useEffectEvent(() => {
    setReloads((count) => count + 1);
    onChanged?.();
  });

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- listen for Google OAuth popup postMessage or window focus return.
  useEffect(() => {
    if (!googleAuth) return;
    const callback = new URL(window.location.href);
    if (callback.hostname === "localhost") callback.hostname = "127.0.0.1";
    const onMessage = (event: MessageEvent) => {
      if (
        (event.origin === window.location.origin || event.origin === callback.origin) &&
        event.source === googlePopupRef.current &&
        event.data === "matter-google-connected"
      ) {
        reloadOnGoogleReturn();
      }
    };
    const onFocus = () => reloadOnGoogleReturn();
    window.addEventListener("message", onMessage);
    window.addEventListener("focus", onFocus);
    return () => {
      window.removeEventListener("message", onMessage);
      window.removeEventListener("focus", onFocus);
    };
  }, [googleAuth]);

  const categoryLabels: Record<IntegrationGalleryCategory, string> = {
    all: gt({ context: "integrations gallery category filter" })`All`,
    productivity: gt({ context: "integrations gallery category filter" })`Productivity`,
    communication: gt({ context: "integrations gallery category filter" })`Communication`,
    developer: gt({ context: "integrations gallery category filter" })`Developer`,
    design: gt({ context: "integrations gallery category filter" })`Design`,
    data: gt({ context: "integrations gallery category filter" })`Data`,
    docs: gt({ context: "integrations gallery category filter" })`Documentation`,
  };

  const startGoogleOAuth = async (
    service: "gmail" | "calendar",
    access: MatterBotGoogleGrant["access"] = googleAccess,
  ) => {
    if (!writable || googlePendingService !== null) return;
    setNotice(null);
    setGoogleError(null);
    setGooglePendingService(service);
    setGoogleCallbackInput("");
    const tab = window.desktopBridge
      ? null
      : window.open("about:blank", "_blank", "popup,width=520,height=720");
    googlePopupRef.current = tab;
    setGoogleBlocked(!tab && !window.desktopBridge);
    try {
      const { url } = await matterBotConnectionsApi.googleStart(config, bot.id, {
        service,
        access,
      });
      if (new URL(url).origin !== "https://accounts.google.com") {
        tab?.close();
        setGoogleError(gt`Unable to open Google sign-in link.`);
      } else {
        setGoogleAuth({ service, url, before: connections });
        setView({ kind: "google", service });
        if (tab) tab.location.replace(url);
        else if (window.desktopBridge) await ensureLocalApi().shell.openExternal(url);
      }
    } catch (error) {
      tab?.close();
      setGoogleError(matterBotErrorMessage(error));
    }
    setGooglePendingService(null);
  };

  const finishGoogleOAuth = async () => {
    if (!googleAuth || !writable || googleFinishing) return;
    const parsed = parseGoogleCallbackInput(googleCallbackInput, googleAuth.url);
    if (!parsed) {
      setGoogleError(gt`Paste the full redirect URL (or state and code parameters) from Google.`);
      return;
    }
    setGoogleFinishing(true);
    setGoogleError(null);
    try {
      await matterBotConnectionsApi.googleFinish(config, bot.id, parsed);
      setGoogleAuth(null);
      setGoogleCallbackInput("");
      setView({ kind: "gallery" });
      refreshState();
    } catch (error) {
      setGoogleError(matterBotErrorMessage(error));
    }
    setGoogleFinishing(false);
  };

  const removeGoogleAccount = async (server: string) => {
    if (!writable) return;
    try {
      await matterBotConnectionsApi.remove(config, bot.id, server);
      refreshState();
    } catch (error) {
      setGoogleError(matterBotErrorMessage(error));
    }
  };

  const addCustomMcpServer = async (server: string) => {
    if (!writable || customBusy) return;
    setCustomBusy(true);
    try {
      await matterBotConnectionsApi.add(config, bot.id, server);
      refreshState(server);
      setView({ kind: "gallery" });
    } catch (error) {
      toastManager.add({
        type: "error",
        title: gt`Could not connect ${{ server }}`,
        description: matterBotErrorMessage(error),
      });
    }
    setCustomBusy(false);
  };

  const installCustomApi = async (input: MatterBotApiInstall) => {
    if (!writable || customBusy) return false;
    setCustomBusy(true);
    let ok = false;
    try {
      const { connection } = await matterBotConnectionsApi.installApi(config, bot.id, input);
      refreshState(connection.server);
      setView({ kind: "gallery" });
      ok = true;
    } catch (error) {
      setCustomBusy(false);
      toastManager.add({
        type: "error",
        title: gt`Could not install API connector`,
        description: matterBotErrorMessage(error),
      });
      return false;
    }
    setCustomBusy(false);
    return ok;
  };

  const handleAddPreset = (preset: MatterBotMcpPreset) => {
    setNotice(null);
    presetConnect.clearError();
    const googleService = integrationPresetGoogleService(preset.id);
    const setup = botPresetSetup(preset, presetHost);
    if (googleService && setup === "google_key") {
      setGoogleError(null);
      setView({ kind: "google", service: googleService });
      return;
    }
    if (googleService && state?.googleConfigured) {
      void startGoogleOAuth(googleService, "read");
      return;
    }
    if (!presetsEnabled) {
      setNotice(
        !manage
          ? gt`You need permission to manage providers on ${{ host: host.label }} to add apps.`
          : gt`Matter on ${{ host: host.label }} is too old to add apps here. Click + to attach an MCP server instead.`,
      );
      return;
    }
    void presetConnect.connect(preset);
  };

  const handleConnectedClick = (preset: MatterBotMcpPreset) => {
    const googleService = integrationPresetGoogleService(preset.id);
    if (googleService) {
      setGoogleError(null);
      setView({ kind: "google", service: googleService });
      return;
    }
    if (onOpenSettings) {
      onOpenChange(false);
      onOpenSettings();
    } else {
      onOpenChange(false);
    }
  };

  const selectCategory = (next: IntegrationGalleryCategory) => {
    setCategory(next);
    scrollRef.current
      ?.querySelector<HTMLElement>('[data-slot="scroll-area-viewport"]')
      ?.scrollTo({ top: 0 });
  };

  const goBack = () => {
    if (activePresetAuth) {
      presetConnect.cancel();
      return;
    }
    googlePopupRef.current?.close();
    setGoogleAuth(null);
    setGoogleError(null);
    setGoogleCallbackInput("");
    setView({ kind: "gallery" });
  };

  const inSubview = activePresetAuth !== null || view.kind !== "gallery";
  const subviewTitle = activePresetAuth
    ? gt`Connect ${{ name: activePresetAuth.name }}`
    : view.kind === "custom"
      ? gt`Add custom server`
      : view.kind === "google"
        ? view.service === "gmail"
          ? "Gmail"
          : "Google Calendar"
        : gt`Connections`;

  const trimmedQuery = query.trim();
  const filtered =
    trimmedQuery !== "" || category !== "all"
      ? filterIntegrationPresets(query, category, presetHost)
      : null;
  const overview = buildIntegrationGalleryOverview(presetHost);
  const connectedCount = connections.filter((connection) => connection.listError === null).length;

  const googlePreset =
    view.kind === "google"
      ? matterBotMcpPreset(view.service === "gmail" ? "gmail" : "google-calendar")
      : undefined;

  const renderPresetRow = (preset: MatterBotMcpPreset) => {
    const status = botIntegrationStatus(preset, connections);
    const googleService = integrationPresetGoogleService(preset.id);
    const isPending =
      presetConnect.pending === preset.id ||
      (googleService !== null && googlePendingService === googleService);
    const needsKey = botPresetSetup(preset, presetHost) === "google_key";
    const activeAccounts = status.accounts.filter((account) => account.listError === null);
    const subtitle =
      activeAccounts.length === 1
        ? activeAccounts[0]!.email
        : activeAccounts.length > 1
          ? gt`${{ email: activeAccounts[0]!.email }} + ${{ count: activeAccounts.length - 1 }} more`
          : needsKey
            ? gt`Uses your own Google key`
            : preset.description;

    return (
      <div
        key={preset.id}
        data-integration-id={preset.id}
        className="group flex min-w-0 items-center gap-3 rounded-xl border border-border/60 bg-card/70 px-3 py-2.5 transition-[background-color,border-color] duration-150 ease-out hover:border-border hover:bg-accent/35"
      >
        <BotAppBrandIcon id={preset.id} name={preset.name} />
        <div className="min-w-0 flex-1">
          <div className="truncate text-sm font-medium leading-snug text-foreground">
            {preset.name}
          </div>
          <p className="mt-0.5 truncate text-xs leading-snug text-muted-foreground">{subtitle}</p>
        </div>
        {status.connected ? (
          <button
            type="button"
            aria-label={gt`Manage ${{ name: preset.name }}`}
            onClick={() => handleConnectedClick(preset)}
            className="inline-flex shrink-0 cursor-pointer items-center gap-1 whitespace-nowrap rounded-full border border-success/25 bg-success/10 px-2.5 py-1 text-xs font-medium tabular-nums text-success-foreground transition-[background-color,transform] duration-150 ease-out hover:bg-success/18 active:scale-[0.97] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
          >
            <CheckIcon className="size-3 shrink-0" aria-hidden="true" />
            <span>
              {status.count > 1 ? gt`Connected · ${{ count: status.count }}` : gt`Connected`}
            </span>
          </button>
        ) : (
          <div className="shrink-0">
            <Button
              type="button"
              size="xs"
              variant="outline"
              disabled={
                needsKey
                  ? state === null
                  : !writable || isPending || !!presetConnect.pending || !!googlePendingService
              }
              aria-label={
                needsKey ? gt`Set up ${{ name: preset.name }}` : gt`Add ${{ name: preset.name }}`
              }
              onClick={() => handleAddPreset(preset)}
            >
              {isPending ? (
                <>
                  <LoaderCircleIcon className="size-3 animate-spin" aria-hidden="true" />
                  {gt`Adding…`}
                </>
              ) : needsKey ? (
                gt({ context: "button that opens an app's setup steps" })`Set up`
              ) : (
                gt({ context: "button to add an integration app" })`Add`
              )}
            </Button>
          </div>
        )}
      </div>
    );
  };

  const renderSectionHeader = (
    title: string,
    sectionCategory?: IntegrationSectionCategory,
    count?: number,
  ) => (
    <div className="mb-2.5 flex items-center justify-between gap-2">
      <h3 className="text-xs font-medium text-muted-foreground">
        {title}
        {count !== undefined ? (
          <span className="ms-1.5 font-normal tabular-nums text-muted-foreground/75">{count}</span>
        ) : null}
      </h3>
      {sectionCategory ? (
        <button
          type="button"
          onClick={() => selectCategory(sectionCategory)}
          aria-label={gt`View all ${{ category: title }}`}
          className="shrink-0 cursor-pointer whitespace-nowrap rounded-md px-1.5 py-0.5 text-xs font-medium text-muted-foreground transition-[background-color,color,transform] duration-150 ease-out hover:bg-muted/60 hover:text-foreground active:scale-[0.97] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
        >
          {gt`View all`}
        </button>
      ) : null}
    </div>
  );

  const setup = {
    environmentId: host.environmentId,
    botId: bot.id,
    name: bot.name,
    topic,
  };

  return (
    <div className="flex max-h-[min(86vh,760px)] min-h-0 flex-col overflow-hidden">
      {/* Header bar — unified chrome above a single subtle divider */}
      <div
        className={cn(
          "flex shrink-0 items-center justify-between gap-3 px-5 pt-4",
          inSubview ? "border-b border-border/60 pb-3.5" : "pb-3",
        )}
      >
        <div className="flex min-w-0 items-center gap-2">
          {inSubview ? (
            <Button
              type="button"
              size="xs"
              variant="ghost"
              onClick={goBack}
              aria-label={gt`Back to connections`}
            >
              <ArrowLeftIcon className="size-3.5" aria-hidden="true" />
              {gt`Back`}
            </Button>
          ) : null}
          <DialogTitle>{subviewTitle}</DialogTitle>
          {!inSubview && connectedCount > 0 ? (
            <button
              type="button"
              onClick={() => {
                if (onOpenSettings) {
                  onOpenChange(false);
                  onOpenSettings();
                } else {
                  onOpenChange(false);
                }
              }}
              className="inline-flex shrink-0 cursor-pointer items-center gap-1 whitespace-nowrap rounded-full border border-success/25 bg-success/10 px-2 py-0.5 text-2xs font-medium tabular-nums text-success-foreground transition-[background-color,transform] duration-150 ease-out hover:bg-success/18 active:scale-[0.97] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
            >
              <CheckIcon className="size-2.5 shrink-0" aria-hidden="true" />
              {gt`${{ count: connectedCount }} connected`}
            </button>
          ) : null}
        </div>
        <div className="flex shrink-0 items-center gap-1">
          {!inSubview && canEdit ? (
            <Tooltip>
              <TooltipTrigger
                render={
                  <Button
                    type="button"
                    size="icon-sm"
                    variant="ghost"
                    aria-label={gt`Add custom server`}
                    disabled={!writable}
                    onClick={() => {
                      setNotice(null);
                      setView({ kind: "custom", tab: "mcp" });
                    }}
                  />
                }
              >
                <PlusIcon className="size-4" aria-hidden="true" />
              </TooltipTrigger>
              <TooltipPopup side="bottom">{gt`Add custom server`}</TooltipPopup>
            </Tooltip>
          ) : null}
          <DialogClose
            aria-label={gt({ context: "button, closes the dialog" })`Close`}
            data-matter-dialog-close=""
            render={<Button size="icon-sm" variant="ghost" />}
          >
            <XIcon className="size-4" aria-hidden="true" />
          </DialogClose>
        </div>
      </div>

      {/* Search + category pill bar (gallery view only) */}
      {!inSubview ? (
        <div className="shrink-0 space-y-2.5 border-b border-border/55 px-5 pb-3.5">
          <InputGroup>
            <InputGroupAddon>
              <SearchIcon aria-hidden="true" />
            </InputGroupAddon>
            <InputGroupInput
              ref={searchInputRef}
              type="search"
              value={query}
              aria-label={gt`Search apps`}
              placeholder={gt`Search apps`}
              onChange={(event) => setQuery(event.currentTarget.value)}
              onKeyDown={(event) => {
                if (event.key !== "Escape" || query === "") return;
                event.stopPropagation();
                setQuery("");
              }}
            />
          </InputGroup>
          <div
            role="group"
            aria-label={gt`App categories`}
            className="flex flex-wrap items-center gap-1.5"
          >
            {INTEGRATION_GALLERY_CATEGORIES.map((cat) => {
              const active = category === cat;
              return (
                <button
                  key={cat}
                  type="button"
                  aria-pressed={active}
                  onClick={() => selectCategory(cat)}
                  className={cn(
                    "shrink-0 cursor-pointer whitespace-nowrap rounded-full px-3 py-1 text-xs transition-[background-color,color,border-color,transform] duration-150 ease-out active:scale-[0.97] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring",
                    active
                      ? "bg-foreground font-medium text-background shadow-2xs"
                      : "border border-border/70 bg-muted/45 text-muted-foreground hover:bg-muted hover:text-foreground",
                  )}
                >
                  {categoryLabels[cat]}
                </button>
              );
            })}
          </div>
        </div>
      ) : null}

      {/* Scrollable body with smooth scroll-edge fade */}
      <ScrollArea scrollFade focusRing={false} className="min-h-0 flex-1" ref={scrollRef}>
        <div className="px-5 py-4">
          {activePresetAuth ? (
            <div className="space-y-3">
              <div className="flex items-center gap-3">
                <BotAppBrandIcon id={activePresetAuth.id} name={activePresetAuth.name} />
                <div className="min-w-0 flex-1">
                  <p className="text-sm font-medium text-foreground">{activePresetAuth.name}</p>
                  <p className="text-xs text-muted-foreground">{activePresetAuth.description}</p>
                </div>
              </div>
              {presetConnect.error ? (
                <p role="alert" className="text-xs text-destructive">
                  {presetConnect.error}
                </p>
              ) : null}
              {presetConnect.panel}
            </div>
          ) : view.kind === "custom" ? (
            <CustomServerSetup
              initialTab={view.tab}
              disabled={!writable}
              writing={customBusy}
              paused={!bot.enabled}
              onPreview={
                state?.canPreviewTools && bot.enabled
                  ? (server, signal) =>
                      matterBotConnectionsApi.preview(config, bot.id, server, signal)
                  : undefined
              }
              setup={setup}
              host={host}
              servers={servers}
              connections={connections}
              provider={provider}
              perTool={state?.perTool === true}
              unlistedAsk={state?.unlistedToolsAsk === true}
              onAdd={(server) => void addCustomMcpServer(server)}
              onInstallApi={installCustomApi}
            />
          ) : view.kind === "google" ? (
            <GoogleAccountPanel
              service={view.service}
              hostLabel={host.label}
              setup={
                googlePreset !== undefined && botPresetSetup(googlePreset, presetHost) !== "ready"
              }
              accounts={botGoogleServiceAccounts(view.service, connections)}
              access={googleAccess}
              onAccessChange={setGoogleAccess}
              auth={googleAuth?.service === view.service ? googleAuth : null}
              blocked={googleBlocked}
              pending={googlePendingService === view.service}
              finishing={googleFinishing}
              callbackInput={googleCallbackInput}
              onCallbackInputChange={(value) => {
                setGoogleError(null);
                setGoogleCallbackInput(value);
              }}
              error={googleError}
              writable={writable}
              onStart={() => {
                // A client saved on an MCP server signs in through that server's own flow.
                if (googlePreset && !state?.googleConfigured) {
                  setView({ kind: "gallery" });
                  void presetConnect.connect(googlePreset);
                } else void startGoogleOAuth(view.service, googleAccess);
              }}
              onCheckAgain={() => refreshState()}
              onFinish={() => void finishGoogleOAuth()}
              onDisconnect={(server) => void removeGoogleAccount(server)}
              onOpenSettings={
                onOpenSettings
                  ? () => {
                      onOpenChange(false);
                      onOpenSettings();
                    }
                  : undefined
              }
            />
          ) : (
            <div className="space-y-6">
              {!canEdit ? (
                <div
                  role="status"
                  className="flex items-start gap-2 rounded-xl border border-border/60 bg-muted/35 px-3.5 py-2.5 text-xs text-muted-foreground"
                >
                  <InfoIcon className="mt-0.5 size-3.5 shrink-0" aria-hidden="true" />
                  <span>{gt`You can browse apps on ${{ host: host.label }} but need settings permission to connect them.`}</span>
                </div>
              ) : !bot.enabled ? (
                <div
                  role="status"
                  className="flex items-start gap-2 rounded-xl border border-border/60 bg-muted/35 px-3.5 py-2.5 text-xs text-muted-foreground"
                >
                  <InfoIcon className="mt-0.5 size-3.5 shrink-0" aria-hidden="true" />
                  <span>{gt`Resume ${{ name: bot.name }} to add connections.`}</span>
                </div>
              ) : null}

              {loaded.error ? (
                <div
                  role="alert"
                  className="flex items-center justify-between gap-3 rounded-xl border border-destructive/30 bg-destructive/8 px-3.5 py-2.5 text-xs text-destructive"
                >
                  <span>{matterBotErrorMessage(loaded.error)}</span>
                  <Button
                    type="button"
                    size="xs"
                    variant="outline"
                    onClick={() => setReloads((count) => count + 1)}
                  >
                    {gt`Retry`}
                  </Button>
                </div>
              ) : null}

              {notice ? (
                <div
                  role="status"
                  className="flex items-start justify-between gap-2 rounded-xl border border-border/70 bg-muted/45 px-3.5 py-2.5 text-xs text-foreground"
                >
                  <span className="flex items-start gap-2">
                    <InfoIcon
                      className="mt-0.5 size-3.5 shrink-0 text-muted-foreground"
                      aria-hidden="true"
                    />
                    <span>{notice}</span>
                  </span>
                  <button
                    type="button"
                    aria-label={gt`Dismiss notice`}
                    onClick={() => setNotice(null)}
                    className="shrink-0 cursor-pointer text-muted-foreground hover:text-foreground"
                  >
                    <XIcon className="size-3.5" aria-hidden="true" />
                  </button>
                </div>
              ) : null}

              {presetConnect.error || googleError ? (
                <p role="alert" className="text-xs text-destructive">
                  {presetConnect.error ?? googleError}
                </p>
              ) : null}

              {filtered !== null ? (
                filtered.length > 0 ? (
                  <section>
                    {renderSectionHeader(
                      trimmedQuery ? gt`Search results` : categoryLabels[category],
                      undefined,
                      filtered.length,
                    )}
                    <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                      {filtered.map(renderPresetRow)}
                    </div>
                  </section>
                ) : (
                  <div className="flex flex-col items-center justify-center gap-3 py-12 text-center">
                    <p role="status" className="text-sm font-medium text-foreground">
                      {gt`No matching apps`}
                    </p>
                    <p className="max-w-sm text-xs text-muted-foreground">
                      {gt`Connect any custom MCP server, OpenAPI spec, or GraphQL endpoint instead.`}
                    </p>
                    {canEdit ? (
                      <Button
                        type="button"
                        size="xs"
                        variant="outline"
                        disabled={!writable}
                        onClick={() => setView({ kind: "custom", tab: "mcp" })}
                      >
                        <PlusIcon className="size-3.5" aria-hidden="true" />
                        {gt`Add custom server`}
                      </Button>
                    ) : null}
                  </div>
                )
              ) : (
                <>
                  <section>
                    {renderSectionHeader(gt`Core apps`)}
                    <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                      {overview.core.map(renderPresetRow)}
                    </div>
                  </section>

                  <section>
                    {renderSectionHeader(gt`Recommended`)}
                    <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                      {overview.recommended.map(renderPresetRow)}
                    </div>
                  </section>

                  {overview.sections.map((section) => (
                    <section key={section.category}>
                      {renderSectionHeader(categoryLabels[section.category], section.category)}
                      <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                        {section.presets.map(renderPresetRow)}
                      </div>
                    </section>
                  ))}
                </>
              )}
            </div>
          )}
        </div>
      </ScrollArea>
    </div>
  );
}

function GoogleAccountPanel({
  service,
  hostLabel,
  setup,
  accounts,
  access,
  onAccessChange,
  auth,
  blocked,
  pending,
  finishing,
  callbackInput,
  onCallbackInputChange,
  error,
  writable,
  onStart,
  onCheckAgain,
  onFinish,
  onDisconnect,
  onOpenSettings,
}: {
  readonly service: "gmail" | "calendar";
  readonly hostLabel: string;
  /** This computer has no Google key yet. */
  readonly setup: boolean;
  readonly accounts: ReturnType<typeof botGoogleServiceAccounts>;
  readonly access: "read" | "write";
  readonly onAccessChange: (access: "read" | "write") => void;
  readonly auth: { readonly url: string } | null;
  readonly blocked: boolean;
  readonly pending: boolean;
  readonly finishing: boolean;
  readonly callbackInput: string;
  readonly onCallbackInputChange: (value: string) => void;
  readonly error: string | null;
  readonly writable: boolean;
  readonly onStart: () => void;
  readonly onCheckAgain: () => void;
  readonly onFinish: () => void;
  readonly onDisconnect: (server: string) => void;
  readonly onOpenSettings?: (() => void) | undefined;
}) {
  const gt = useGT();
  const appId = service === "gmail" ? "gmail" : "google-calendar";
  const appName = service === "gmail" ? "Gmail" : "Google Calendar";
  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between gap-3">
        <div className="flex items-center gap-3">
          <BotAppBrandIcon id={appId} name={appName} />
          <div>
            <p className="text-sm font-medium text-foreground">{appName}</p>
            <p className="text-xs text-muted-foreground">{gt`Uses your own Google key`}</p>
          </div>
        </div>
        {onOpenSettings ? (
          <Button type="button" size="xs" variant="outline" onClick={onOpenSettings}>
            <SettingsIcon className="size-3.5" aria-hidden="true" />
            {gt`Manage in Settings`}
          </Button>
        ) : null}
      </div>

      {accounts.length > 0 ? (
        <div className="space-y-2">
          <h4 className="text-xs font-medium text-muted-foreground">{gt`Connected accounts`}</h4>
          <ul className="divide-y divide-border/60 rounded-xl border border-border/60">
            {accounts.map((account) => (
              <li
                key={account.server}
                className="flex items-center justify-between gap-3 px-3.5 py-2.5"
              >
                <div className="min-w-0 flex-1">
                  <p className="wrap-anywhere text-sm font-medium text-foreground">
                    {account.email}
                  </p>
                  <p className="text-xs text-muted-foreground">
                    {account.listError
                      ? gt`Sign-in expired or needs attention`
                      : account.readWrite
                        ? gt`Google · Read and write`
                        : gt`Google · Read only`}
                  </p>
                </div>
                <Button
                  type="button"
                  size="xs"
                  variant="outline"
                  disabled={!writable}
                  aria-label={gt`Disconnect ${{ email: account.email }}`}
                  onClick={() => onDisconnect(account.server)}
                >
                  {gt`Disconnect`}
                </Button>
              </li>
            ))}
          </ul>
        </div>
      ) : null}

      {setup ? (
        <div className="space-y-3 rounded-xl border border-border/60 bg-card/50 p-4 text-sm">
          <p>{gt`Matter has no Google key of its own, so ${{ app: appName }} needs yours. You make one for free in Google Cloud and save it on ${{ host: hostLabel }}. You do this once, and it works for both Gmail and Google Calendar.`}</p>
          {service === "calendar" ? (
            <p className="text-xs text-muted-foreground">
              {gt`No key is needed if the bot only has to see your events: use Add subscription under Calendar in the bot’s settings.`}
            </p>
          ) : null}
          <div className="flex flex-wrap items-center gap-2">
            <Button
              size="sm"
              render={
                <a href={MATTER_GOOGLE_GUIDE_URL} target="_blank" rel="noopener noreferrer" />
              }
            >
              <ExternalLinkIcon className="size-3.5" aria-hidden="true" />
              {gt`Step-by-step guide`}
            </Button>
            <Button type="button" size="sm" variant="outline" onClick={onCheckAgain}>
              {gt`Check again`}
            </Button>
          </div>
        </div>
      ) : (
        <div className="space-y-3 rounded-xl border border-border/60 bg-card/50 p-4">
          <div className="space-y-1.5">
            <Label>{gt`Access level`}</Label>
            <MatterSegmented<"read" | "write">
              label={gt`Access level`}
              value={access}
              onChange={onAccessChange}
              options={[
                { value: "read", label: gt`Read only` },
                { value: "write", label: gt`Read and write` },
              ]}
            />
            <p className="text-xs text-muted-foreground">
              {access === "read"
                ? gt`Read-only tools run freely by default. Write tools won’t be attached.`
                : gt`Read tools run freely by default. Sending mail or creating calendar events asks for approval first.`}
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <Button type="button" size="sm" disabled={!writable || pending} onClick={onStart}>
              <ExternalLinkIcon className="size-3.5" aria-hidden="true" />
              {pending
                ? gt`Opening Google…`
                : accounts.length > 0
                  ? gt`Add another account`
                  : service === "calendar"
                    ? gt`Connect Google Calendar`
                    : gt`Sign in with Google`}
            </Button>
            {auth ? (
              <Button
                type="button"
                size="sm"
                variant="outline"
                disabled={!writable || finishing}
                onClick={onCheckAgain}
              >
                {gt`I finished signing in`}
              </Button>
            ) : null}
          </div>
          {auth && blocked ? (
            <a
              className="inline-flex items-center gap-1 text-xs underline"
              target="_blank"
              rel="noopener noreferrer"
              href={auth.url}
            >
              {gt`Open Google sign-in page`}
              <ExternalLinkIcon className="size-3" aria-hidden="true" />
            </a>
          ) : null}
          {auth ? (
            <details className="space-y-2 text-xs text-muted-foreground">
              <summary className="cursor-pointer">
                {gt`Finish manually with callback URL (optional)`}
              </summary>
              <p>
                {gt`If Google redirected to a page this device couldn’t reach, paste the full callback URL below to complete setup.`}
              </p>
              <div className="flex items-center gap-2">
                <Input
                  aria-label={gt`Finish manually with callback URL (optional)`}
                  value={callbackInput}
                  placeholder="https://…/callback?state=…&code=…"
                  onChange={(event) => onCallbackInputChange(event.target.value)}
                />
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  disabled={!writable || finishing || !callbackInput.trim()}
                  onClick={onFinish}
                >
                  {finishing ? gt`Finishing…` : gt`Complete`}
                </Button>
              </div>
            </details>
          ) : null}
        </div>
      )}

      {error ? (
        <p role="alert" className="text-xs text-destructive">
          {error}
        </p>
      ) : null}
    </div>
  );
}
