import { defaultMatterBotAvatar } from "@t3tools/client-runtime/matter/bot-avatar";
import { transferComputer } from "@t3tools/client-runtime/matter/bot-transfer";
import { botTemplateExtras } from "@t3tools/client-runtime/matter/bot-templates";
import {
  botRoleGroups,
  defaultBotInstructions,
  newBotProjects,
  newBotScope,
  type BotRole,
} from "@t3tools/client-runtime/matter/bot-presets";
import { AuthOrchestrationOperateScope, AuthOrchestrationReadScope } from "@t3tools/contracts/auth";
import type { EnvironmentId, ProjectId } from "@t3tools/contracts/baseSchemas";
import type { MatterBotTemplate } from "@t3tools/contracts/matterBotTemplates";
import { MatterBot } from "@t3tools/contracts/matterNativeBots";
import type { ModelSelection } from "@t3tools/contracts/modelSelection";
import { useNavigate } from "@tanstack/react-router";
import * as Schema from "effect/Schema";
import { T, useGT, useMessages } from "gt-react";
import { ChevronRightIcon } from "lucide-react";
import { useRef, useState } from "react";

import { useOpenAfterMount } from "../../../lib/matterOnDemand";

import {
  MatterApiError,
  matterApiConfigFor,
  type MatterApiConfig,
  useMatterApiConfig,
} from "../../../addons/matterApi";
import { useIsAddonEnabled } from "../../../addons/useAddonRegistry";
import { useStableCallback } from "../../../hooks/useStableCallback";
import { getCustomModelOptionsByInstance } from "../../../modelSelection";
import { appAtomRegistry } from "../../../rpc/atomRegistry";
import { randomUUID } from "../../../lib/utils";
import {
  readEnvironment,
  useConnectedEnvironmentIds,
  useEnvironments,
  usePrimaryEnvironmentId,
} from "../../../state/environments";
import { useProjects } from "../../../state/entities";
import {
  environmentSession,
  readEnvironmentScope,
  readPreparedConnection,
  sessionHasScope,
  useEnvironmentScope,
  useEnvironmentSessionId,
} from "../../../state/session";
import { refreshBotsSnapshot } from "../botsStore";
import { MatterBotRestore } from "./MatterBotBackup";
import { MatterBotAddComputer } from "./MatterBotAddComputer";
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
} from "../../ui/dialog";
import { Collapsible, CollapsiblePanel, CollapsibleTrigger } from "../../ui/collapsible";
import { Input } from "../../ui/input";
import { Label } from "../../ui/label";
import {
  Select,
  SelectGroup,
  SelectGroupLabel,
  SelectItem,
  SelectPopup,
  SelectTrigger,
  SelectValue,
} from "../../ui/select";
import { Switch } from "../../ui/switch";
import { Textarea } from "../../ui/textarea";
import { toastManager } from "../../ui/toast";
import { MatterBotAvatarPicker } from "./MatterBotAvatarPicker";
import { MatterBotDefinitionImport } from "./MatterBotDefinitionImport.tsx";
import { MatterBotTemplateImport } from "./MatterBotTemplateReview";
import { BotFirstAttachments, MatterBotStarters } from "./MatterBotFirstMessage";
import { MatterBotModelField, useMatterBotModelChoices } from "./MatterBotModelField";
import {
  useMatterBotsQuery,
  isMatterBotRouteMissing,
  isMatterBotConflict,
  bumpMatterBots,
  matterBotErrorMessage,
  matterBotsApi,
} from "./matterBotsApi";
import { MatterNewBotModelField } from "./MatterNewBotModelField";
import {
  matchesDefaultCreation,
  matchesNewBot,
  matchesNewBotPreference,
  matchesNewBotReview,
} from "@t3tools/client-runtime/matter/new-bot-models";
import { newBotModelAvailability, newBotModelPick } from "./matterNewBotModel";
import { prepareBotFirstDraft, type BotFirstFile } from "./matterNewBot";
import { setMatterNewBotOpen, useMatterNewBotOpen } from "./matterNewBotStore";
import { useDefaultBotHost } from "./useDefaultBotHost";

const isApiError = Schema.is(MatterApiError);

const isNewBot = Schema.is(MatterBot);

function hasModelAccess(id: EnvironmentId, sessionId: string | null, config: MatterApiConfig) {
  const session = appAtomRegistry.get(environmentSession.sessionStateAtom(id));
  const prepared = readPreparedConnection(id);
  return (
    session._tag === "Success" &&
    session.value.sessionId === sessionId &&
    !!sessionId &&
    (!session.value.expiresAt || session.value.expiresAt.epochMilliseconds > Date.now()) &&
    sessionHasScope(session, AuthOrchestrationReadScope) &&
    sessionHasScope(session, AuthOrchestrationOperateScope) &&
    readEnvironment(id)?.connection.phase === "connected" &&
    prepared?.environmentId === id &&
    matterApiConfigFor(prepared) === config
  );
}

/** Mounted once in the chat layout, the first time the sheet opens; nothing while the add-on is off. */
export function MatterNewBotHost() {
  const enabled = useIsAddonEnabled("matter-bots");
  const isOpen = useMatterNewBotOpen();
  const open = useOpenAfterMount(isOpen !== null);
  const connected = useConnectedEnvironmentIds();
  const primary = usePrimaryEnvironmentId();
  const others = connected.filter((id) => id !== primary);
  const fallbackHost = useDefaultBotHost(enabled && primary ? [primary, ...others] : others);
  if (!enabled && others.length === 0) return null;
  return (
    <Dialog open={open} onOpenChange={(next) => setMatterNewBotOpen(next)}>
      <DialogPopup className="max-w-2xl" data-matter-new-bot="">
        {isOpen ? (
          <NewBotForm
            initialHost={isOpen.hostId ?? fallbackHost}
            onDone={() => setMatterNewBotOpen(false)}
          />
        ) : null}
      </DialogPopup>
    </Dialog>
  );
}

function NewBotForm({
  onDone,
  initialHost,
}: {
  onDone: () => void;
  initialHost: EnvironmentId | null;
}) {
  const gt = useGT();
  const m = useMessages();
  const groups = botRoleGroups.map((group) => ({
    label: group.label && m(group.label),
    roles: group.roles.map(({ value, label }) => ({ value, label: m(label) })),
  }));
  const navigate = useNavigate();
  const primaryId = usePrimaryEnvironmentId();
  const connected = useConnectedEnvironmentIds();
  const { environments } = useEnvironments();
  const hostLabel = (item: (typeof environments)[number]) =>
    transferComputer(item, environments, item.environmentId === primaryId ? gt`Local` : undefined)
      .label;
  const hosts = environments.filter((env) => connected.includes(env.environmentId));
  const [hostId, setHostId] = useState<EnvironmentId | null>(
    initialHost ?? hosts[0]?.environmentId ?? null,
  );
  const [name, setName] = useState("");
  const [role, setRole] = useState<BotRole>("assistant");
  const [instructions, setInstructions] = useState(defaultBotInstructions);
  const [starters, setStarters] = useState<Partial<Record<BotRole, string>>>({});
  const starter = starters[role] ?? "";
  const [files, setFiles] = useState<BotFirstFile[]>([]);
  const [delegate, setDelegate] = useState(false);
  const [identity] = useState(() => randomUUID());
  const [avatar, setAvatar] = useState(() => defaultMatterBotAvatar(identity));
  // The draft a template replaced, so Remove template puts it back.
  const [applied, setApplied] = useState<{
    template: MatterBotTemplate;
    before: {
      name: string;
      avatar: typeof avatar;
      role: BotRole;
      instructions: typeof instructions;
    };
  } | null>(null);
  const template = applied?.template ?? null;
  const extras = template ? botTemplateExtras(template) : null;
  const [projectId, setProjectId] = useState<ProjectId | null>(null);
  const [manual, setManual] = useState<{
    selection: ModelSelection;
    sessionId: string | null;
  } | null>(null);
  const [pending, setPending] = useState<"create" | "default" | null>(null);
  const saving = pending !== null;
  const submitted = useRef(false);
  const form = useRef<HTMLFormElement>(null);
  const sessionId = useEnvironmentSessionId(hostId);
  const model = manual && manual.sessionId === sessionId ? manual.selection : null;

  const config = useMatterApiConfig(hostId);
  const canRead = useEnvironmentScope(hostId, AuthOrchestrationReadScope);
  const canOperate = useEnvironmentScope(hostId, AuthOrchestrationOperateScope);
  const host = hosts.find((env) => env.environmentId === hostId);

  const [retry, setRetry] = useState(0);
  const [browser, setBrowser] = useState(false);
  const [showOptions, setShowOptions] = useState(false);
  // Null until the user picks, so the computer's own default applies.
  const [dailyCheckIns, setDailyCheckIns] = useState<boolean | null>(null);
  // A reconnect can reuse both the environment and session IDs. Never reuse the previous review.
  const connectedConfig = host && canOperate ? config : null;
  const [source, setSource] = useState({
    config: connectedConfig,
    sessionId,
    canRead,
    generation: 0,
  });
  if (
    source.config !== connectedConfig ||
    source.sessionId !== sessionId ||
    source.canRead !== canRead
  ) {
    setSource({ config: connectedConfig, sessionId, canRead, generation: source.generation + 1 });
  }
  const status = useMatterBotsQuery(
    connectedConfig && host ? JSON.stringify([host.environmentId, source.generation, retry]) : null,
    (signal) => (config ? matterBotsApi.hostStatus(config, signal) : Promise.resolve(null)),
  );
  const info =
    host && config && canOperate && !status.loading && !status.error ? status.data : null;
  const platform = host?.serverConfig?.environment;
  const hostNote =
    platform?.alwaysOn === true
      ? gt`Usually online. Routines run here even when you close Matter.`
      : platform?.capabilities.serverSelfUpdate === "boot-service"
        ? gt`Matter starts at boot. Routines run while this machine is online.`
        : gt`Routines pause when this machine sleeps. Choose a server for overnight work.`;
  const scratchWorkspaceRoot = host?.serverConfig?.scratchWorkspaceRoot;
  const requiresProject = role === "lead" || !scratchWorkspaceRoot;
  const projects = newBotProjects(useProjects(), hostId, scratchWorkspaceRoot);
  const scope = newBotScope(role, projectId, projects, {
    scratchWorkspaceRoot,
    delegate,
    browser: browser && (info?.desktop === "installed" || info?.browserOnly === true),
  });
  const supported = info?.newBotModelSupported === true;
  const project = projects.find((item) => item.id === projectId);
  const workspaceCwd = projectId
    ? (project?.workspaceRoot ?? null)
    : (scratchWorkspaceRoot ?? null);
  const choices = useMatterBotModelChoices(
    hostId ?? ("" as EnvironmentId),
    projectId,
    supported ? workspaceCwd : null,
  );
  const models = getCustomModelOptionsByInstance(
    choices.settings,
    supported ? choices.providers : [],
  );
  const isAvailable = newBotModelAvailability(supported ? choices.entries : [], models);
  const [refresh, setRefresh] = useState(0);
  const reloadDefault = () => setRefresh((n) => n + 1);
  const reviewKey =
    supported && config && hostId && sessionId && canRead && canOperate
      ? JSON.stringify([hostId, source.generation, projectId, workspaceCwd, retry, refresh])
      : null;
  const preference = useMatterBotsQuery(reviewKey, async (signal) => {
    if (!hostId || !config || !hasModelAccess(hostId, sessionId, config)) return null;
    const request = { environmentId: hostId, projectId };
    const result = await matterBotsApi.reviewNewBotModel(config, request, signal);
    return matchesNewBotReview(request, result) && hasModelAccess(hostId, sessionId, config)
      ? result
      : null;
  });
  const review = reviewKey && !preference.loading && !preference.error ? preference.data : null;
  const { selection, revision } = supported
    ? newBotModelPick(model, review, choices.fallback)
    : { selection: model ?? choices.fallback, revision: null };
  const available = supported
    ? !!selection && (revision === null || review?.available === true) && isAvailable(selection)
    : choices.entries.some(
        (entry) =>
          entry.instanceId === selection?.instanceId &&
          entry.enabled &&
          entry.installed &&
          entry.isAvailable &&
          entry.snapshot.auth.status !== "unauthenticated",
      );
  const rolePrompt = instructions[role].trim();
  let issue: string | null = null;
  // What is missing sits under More options, which stays closed until asked for.
  let fixInOptions = false;
  if (!host || !config) issue = gt`Connect to a machine to create a bot.`;
  else if (!canOperate) issue = gt`Read-only`;
  else if (status.loading) issue = gt`Checking machine…`;
  else if (info?.writable === false)
    issue = gt`Matter can’t save bots on this machine. Check its storage permissions.`;
  else if (
    status.error &&
    (!isMatterBotRouteMissing(status.error) ||
      (isApiError(status.error) && status.error.code === "disabled"))
  )
    issue = gt`This machine is unavailable.`;
  else if (supported && (!canRead || !sessionId)) issue = gt`Read-only`;
  else if (supported && !review && !model) {
    issue = preference.loading ? gt`Checking default…` : gt`Retry or choose a model for this bot.`;
    fixInOptions = !preference.loading;
  } else if (revision !== null && !available) {
    issue = gt`Choose another model for this bot or clear the default.`;
    fixInOptions = true;
  } else if (!available) {
    issue = gt`Choose an available model or connect a provider in Settings.`;
    fixInOptions = true;
  } else if (role !== "custom" && rolePrompt === "") {
    issue = gt`Write instructions for this bot.`;
    fixInOptions = true;
  }
  const canSave =
    !saving && scope !== null && issue === null && name.trim() !== "" && rolePrompt !== "";

  const current = useStableCallback(() => ({
    hostId,
    projectId,
    source,
    reviewKey,
    review,
    selection,
    available,
  }));
  const stillOpen = () => {
    const latest = current();
    return (
      !!form.current &&
      latest.hostId === hostId &&
      latest.projectId === projectId &&
      latest.source === source &&
      latest.reviewKey === reviewKey
    );
  };
  const changeModel = (selection: ModelSelection | null) => {
    if (!submitted.current && stillOpen()) setManual(selection ? { selection, sessionId } : null);
  };
  const changeProject = (value: string | null) => {
    const next = value ? (value as ProjectId) : null;
    if (next === projectId || submitted.current || !stillOpen()) return;
    if (supported && model) {
      const cwd = next
        ? projects.find((item) => item.id === next)?.workspaceRoot
        : scratchWorkspaceRoot;
      const target = choices.forProject(next, cwd);
      const options = getCustomModelOptionsByInstance(choices.settings, target.providers);
      if (!newBotModelAvailability(target.entries, options)(model)) setManual(null);
    }
    setProjectId(next);
    reloadDefault();
    setDelegate(false);
  };
  const finish = () => {
    submitted.current = false;
    setPending(null);
  };
  const savePreference = async (next: ModelSelection | null) => {
    if (
      !config ||
      !hostId ||
      !review ||
      !info?.writable ||
      (projectId !== null && !project) ||
      !stillOpen() ||
      submitted.current ||
      saving ||
      current().review !== review ||
      (next && (next !== current().selection || !current().available))
    )
      return;
    if (!hasModelAccess(hostId, sessionId, config)) return reloadDefault();
    submitted.current = true;
    setPending("default");
    const request = {
      environmentId: hostId,
      projectId,
      expectedRevision: review.revision,
      selection: next,
    };
    const result = await matterBotsApi.setNewBotModel(config, request).catch(() => null);
    finish();
    if (!stillOpen()) return;
    if (
      !result ||
      !matchesNewBotPreference(request, result) ||
      !hasModelAccess(hostId, sessionId, config)
    ) {
      toastManager.add({
        type: "error",
        title: gt`Couldn’t confirm the change. Check the default before trying again.`,
      });
      reloadDefault();
      return;
    }
    preference.setData(result);
    if (next) setManual(null);
  };

  const save = async () => {
    if (!canSave || !config || !selection || !hostId || !scope || submitted.current || !stillOpen())
      return;
    const latest = current();
    if (latest.selection !== selection || latest.review !== review || !latest.available) return;
    if (!readEnvironmentScope(hostId, AuthOrchestrationOperateScope)) return;
    if (supported && !hasModelAccess(hostId, sessionId, config)) return reloadDefault();
    submitted.current = true;
    setPending("create");
    try {
      const input = {
        name: name.trim(),
        rolePrompt,
        avatar,
        providerInstanceId: selection.instanceId,
        model: selection.model,
        ...(selection.options ? { options: selection.options } : {}),
        ...(dailyCheckIns === null ? {} : { dailyCheckIns }),
        ...scope,
      };
      const request =
        revision === null
          ? null
          : { environmentId: hostId, expectedRevision: revision, bot: input };
      const bot = request
        ? await matterBotsApi
            .createWithDefault(config, request)
            .then((response) => (matchesDefaultCreation(request, response) ? response.bot : null))
        : await matterBotsApi
            .create(config, input)
            .then((created) =>
              isNewBot(created) && matchesNewBot(input, created) ? created : null,
            );
      if (!stillOpen() || !bot || (supported && !hasModelAccess(hostId, sessionId, config))) {
        finish();
        bumpMatterBots();
        if (stillOpen()) {
          toastManager.add({
            type: "error",
            title: gt`Couldn’t confirm creation. Check your bots before trying again.`,
          });
          reloadDefault();
        }
        return;
      }
      prepareBotFirstDraft(hostId, bot, starter, files);
      // The primary computer's Crew follows the Bots stream, which otherwise polls.
      if (hostId === primaryId) refreshBotsSnapshot(config);
      if (extras) {
        // The bot exists either way; say so rather than offering a create that would duplicate it.
        await matterBotsApi.applyTemplate(config, bot.id, extras).catch((error: unknown) =>
          toastManager.add({
            type: "error",
            title: gt`Created ${{ name: bot.name }}, but couldn’t add its routines and playbooks`,
            description: matterBotErrorMessage(error),
          }),
        );
      }
      bumpMatterBots();
      onDone();
      void navigate({
        to: "/bots/matter/$botId",
        params: { botId: bot.id },
        search: hostId === primaryId ? {} : { environmentId: hostId },
      });
    } catch (error) {
      finish();
      if (!stillOpen()) return;
      if (revision !== null) {
        reloadDefault();
        bumpMatterBots();
        toastManager.add({
          type: "error",
          title: isMatterBotConflict(error)
            ? gt`Check the latest default before creating this bot.`
            : gt`Couldn’t confirm creation. Check your bots before trying again.`,
        });
      } else {
        toastManager.add({
          type: "error",
          title: gt`Could not create the bot`,
          description: matterBotErrorMessage(error),
        });
      }
    }
  };

  const projectLabel =
    project?.title ?? (requiresProject || projectId ? gt`Choose a project` : gt`No project`);
  const instructionsField = (
    <div className="grid gap-1.5" data-mns-form-stacked="">
      <Label htmlFor="matter-bot-role">{gt`Instructions`}</Label>
      {/* The bezelled field ends on the row's hairline, not the group's edge. */}
      <div className="pe-2">
        <Textarea
          id="matter-bot-role"
          value={instructions[role]}
          required
          maxLength={8000}
          rows={2}
          onChange={(event) => setInstructions({ ...instructions, [role]: event.target.value })}
        />
      </div>
      {applied ? (
        <div className="flex items-center justify-between gap-2 pe-2">
          <p className="min-w-0 text-sm text-muted-foreground">
            {[
              gt`From the ${{ name: applied.template.name }} template.`,
              extras?.routines.length === 1
                ? gt`Adds 1 routine, paused.`
                : extras && extras.routines.length > 1
                  ? gt`Adds ${{ count: extras.routines.length }} routines, paused.`
                  : null,
              extras?.playbooks.length === 1
                ? gt`Adds 1 playbook.`
                : extras && extras.playbooks.length > 1
                  ? gt`Adds ${{ count: extras.playbooks.length }} playbooks.`
                  : null,
            ]
              .filter(Boolean)
              .join(" ")}
          </p>
          <Button
            type="button"
            size="xs"
            variant="outline"
            onClick={() => {
              const { before } = applied;
              setName(before.name);
              setAvatar(before.avatar);
              setInstructions(before.instructions);
              setRole(before.role);
              setApplied(null);
            }}
          >
            {gt`Remove template`}
          </Button>
        </div>
      ) : null}
    </div>
  );
  const projectField =
    projects.length > 0 || (host && requiresProject) || projectId !== null ? (
      <div className="grid gap-1.5">
        <Label>
          <T>Project</T>
        </Label>
        {projects.length === 0 && requiresProject ? (
          <p role="status" className="pe-2 text-sm text-muted-foreground">
            {scratchWorkspaceRoot
              ? gt`Add a project on this machine or choose another job.`
              : gt`Add a project on this machine before creating a bot.`}
          </p>
        ) : (
          <Select value={projectId ?? ""} onValueChange={changeProject}>
            <SelectTrigger size="sm" aria-label={gt`Project`}>
              <SelectValue>{projectLabel}</SelectValue>
            </SelectTrigger>
            <SelectPopup alignItemWithTrigger={false}>
              {!requiresProject ? <SelectItem value="">{gt`No project`}</SelectItem> : null}
              {projects.map((project) => (
                <SelectItem key={project.id} value={project.id}>
                  {project.title}
                </SelectItem>
              ))}
            </SelectPopup>
          </Select>
        )}
        <p className="text-sm text-muted-foreground">{gt`You can’t change it later.`}</p>
      </div>
    ) : null;
  return (
    <form
      ref={form}
      className="flex min-h-0 flex-col"
      onSubmit={(event) => {
        event.preventDefault();
        void save();
      }}
    >
      <DialogHeader>
        <DialogTitle>
          <T>New bot</T>
        </DialogTitle>
        <DialogDescription>
          <T>Give it a name, a job and a machine to run on.</T>
        </DialogDescription>
      </DialogHeader>
      <DialogPanel>
        <fieldset className="flex min-w-0 flex-col gap-4" disabled={saving}>
          <div data-mns-form="" className="flex flex-col gap-3">
            <div className="grid gap-1.5">
              <Label htmlFor="matter-bot-name">
                <T>Name</T>
              </Label>
              <Input
                id="matter-bot-name"
                value={name}
                autoFocus
                required
                maxLength={128}
                placeholder={gt`Scout`}
                onChange={(event) => setName(event.target.value)}
              />
            </div>
            <div className="grid gap-1.5">
              <Label>
                <T>Job</T>
              </Label>
              <Select<BotRole>
                value={role}
                items={groups.flatMap((group) => group.roles)}
                onValueChange={(next) => {
                  if (!next || next === role) return;
                  setRole(next);
                  setDelegate(false);
                }}
              >
                <SelectTrigger size="sm" aria-label={gt`Job`}>
                  <SelectValue />
                </SelectTrigger>
                <SelectPopup alignItemWithTrigger={false}>
                  {groups.map((group) => (
                    <SelectGroup key={group.roles[0]!.value}>
                      {group.label ? <SelectGroupLabel>{group.label}</SelectGroupLabel> : null}
                      {group.roles.map(({ value, label }) => (
                        <SelectItem key={value} value={value}>
                          {label}
                        </SelectItem>
                      ))}
                    </SelectGroup>
                  ))}
                </SelectPopup>
              </Select>
            </div>
            {role === "custom" ? instructionsField : null}
            <div className="grid gap-1.5">
              <Label>
                <T>Runs on</T>
              </Label>
              <Select
                value={host?.environmentId ?? null}
                disabled={hosts.length === 0}
                onValueChange={(value) => {
                  if (!value || value === hostId || submitted.current || !stillOpen()) return;
                  setHostId(value);
                  setRetry((n) => n + 1);
                  setFiles([]);
                  setBrowser(false);
                  setProjectId(null);
                  setManual(null);
                  setDelegate(false);
                }}
              >
                <SelectTrigger size="sm" aria-label={gt`Runs on`}>
                  <SelectValue>{host ? hostLabel(host) : gt`Disconnected`}</SelectValue>
                </SelectTrigger>
                <SelectPopup alignItemWithTrigger={false}>
                  {hosts.map((env) => (
                    <SelectItem key={env.environmentId} value={env.environmentId}>
                      {hostLabel(env)}
                    </SelectItem>
                  ))}
                </SelectPopup>
              </Select>
              {host ? <p className="text-sm text-muted-foreground">{hostNote}</p> : null}
              <div className="flex">
                <MatterBotAddComputer />
              </div>
              {status.error && !status.loading && canOperate && config ? (
                <div className="flex items-center justify-between gap-2">
                  <p className="text-sm text-muted-foreground">{gt`Check that Matter Bots is enabled and up to date on this machine.`}</p>
                  <Button
                    type="button"
                    size="xs"
                    variant="outline"
                    onClick={() => setRetry((n) => n + 1)}
                  >{gt`Retry`}</Button>
                </div>
              ) : null}
            </div>
            {requiresProject ? projectField : null}
          </div>
          <div role="status" className="flex items-center justify-between gap-2 empty:hidden">
            {issue ? <p className="min-w-0 text-sm text-muted-foreground">{issue}</p> : null}
            {fixInOptions && !showOptions ? (
              <Button
                type="button"
                size="xs"
                variant="outline"
                onClick={() => setShowOptions(true)}
              >
                {gt`Show options`}
              </Button>
            ) : null}
          </div>
          <Collapsible open={showOptions} onOpenChange={setShowOptions}>
            <CollapsibleTrigger render={<Button type="button" size="sm" variant="ghost" />}>
              <ChevronRightIcon aria-hidden className="[[aria-expanded=true]_&]:rotate-90" />
              <T>More options</T>
              <span className="font-normal text-muted-foreground">
                <T>Face, model, project, files</T>
              </span>
            </CollapsibleTrigger>
            <CollapsiblePanel>
              <div className="flex flex-col gap-4 pt-3">
                <MatterBotAvatarPicker value={avatar} identity={identity} onChange={setAvatar} />
                <div data-mns-form="" className="flex flex-col gap-3">
                  {role === "custom" ? null : instructionsField}
                  <div className="grid gap-1.5">
                    <Label>
                      <T>Start from a file</T>
                    </Label>
                    <div className="flex flex-wrap items-center gap-1">
                      {host && config && canRead && canOperate && !saving && (
                        <>
                          <MatterBotTemplateImport
                            name={name}
                            onApply={(next) => {
                              setApplied({
                                template: next,
                                before: applied?.before ?? { name, avatar, role, instructions },
                              });
                              setName(next.name);
                              if (next.avatar) setAvatar(next.avatar);
                              setInstructions({ ...instructions, custom: next.rolePrompt });
                              setStarters({ ...starters, custom: "" });
                              setRole("custom");
                              setDelegate(false);
                            }}
                          />
                          <MatterBotDefinitionImport
                            key={host.environmentId}
                            name={name}
                            customInstructions={instructions.custom}
                            delegate={delegate}
                            onApply={(draft) => {
                              setName(draft.name);
                              setInstructions({ ...instructions, custom: draft.instructions });
                              setRole("custom");
                              setDelegate(false);
                            }}
                          />
                        </>
                      )}
                      <MatterBotRestore initialHost={hostId} disabled={saving} onDone={onDone} />
                    </div>
                  </div>
                  {requiresProject ? null : projectField}
                  {supported && host && canRead && canOperate && sessionId ? (
                    <div className="grid gap-1.5">
                      <Label>
                        <T>Model</T>
                      </Label>
                      <MatterNewBotModelField
                        key={reviewKey}
                        environmentId={host.environmentId}
                        host={hostLabel(host)}
                        workspaceCwd={workspaceCwd}
                        entries={choices.entries}
                        models={models}
                        selection={selection}
                        manual={model !== null}
                        review={review}
                        loading={preference.loading}
                        available={available}
                        isAvailable={isAvailable}
                        disabled={saving || !info?.writable || (!!projectId && !project)}
                        onChange={changeModel}
                        onRetry={reloadDefault}
                        onSave={(next) => void savePreference(next)}
                      />
                    </div>
                  ) : !supported && !status.loading && hostId && choices.entries.length > 0 ? (
                    <div className="grid gap-1.5">
                      <Label>
                        <T>Model</T>
                      </Label>
                      <MatterBotModelField
                        environmentId={hostId}
                        projectId={projectId}
                        value={selection}
                        disabled={saving}
                        onChange={changeModel}
                      />
                    </div>
                  ) : null}
                  {info?.desktop === "installed" || info?.browserOnly ? (
                    <div data-mns-form-check="" className="flex items-center justify-between gap-4">
                      <div className="min-w-0 space-y-1">
                        <Label htmlFor="matter-bot-browser">{gt({
                          context: "bot permission",
                        })`Use the browser`}</Label>
                        <p
                          className="text-sm text-muted-foreground"
                          id="matter-browser-note"
                        >{gt`Give this bot a browser on the selected machine. You can watch or take control.`}</p>
                      </div>
                      <Switch
                        id="matter-bot-browser"
                        aria-describedby="matter-browser-note"
                        disabled={saving}
                        checked={browser}
                        onCheckedChange={setBrowser}
                      />
                    </div>
                  ) : info?.desktop === "incomplete" ? (
                    <div className="grid gap-1.5">
                      <Label>
                        <T>Browser</T>
                      </Label>
                      <p className="ps-3 py-1 text-sm">
                        <T>Needs setup</T>
                      </p>
                      <p className="text-sm text-muted-foreground">
                        <T>Other bot tools still work.</T>
                      </p>
                    </div>
                  ) : null}
                  {role === "lead" ? (
                    <div data-mns-form-check="" className="flex items-center justify-between gap-4">
                      <div className="min-w-0 space-y-1">
                        <Label htmlFor="matter-bot-delegate">
                          {gt({ context: "bot permission" })`Delegate work`}
                        </Label>
                        <p id="matter-bot-delegate-note" className="text-sm text-muted-foreground">
                          {gt`Start subagents and delegated tasks on other accounts.`}
                        </p>
                      </div>
                      <Switch
                        id="matter-bot-delegate"
                        aria-describedby="matter-bot-delegate-note"
                        disabled={!scope || !canOperate || saving}
                        checked={scope?.grants.delegate ?? false}
                        onCheckedChange={setDelegate}
                      />
                    </div>
                  ) : null}
                  {info ? (
                    <div data-mns-form-check="" className="flex items-center justify-between gap-4">
                      <div className="min-w-0 space-y-1">
                        <Label htmlFor="matter-bot-check-ins">{gt`Daily check-ins`}</Label>
                        <p id="matter-bot-check-ins-note" className="text-sm text-muted-foreground">
                          {gt`Check in once a day on unfinished work in this bot’s scratchpad.`}
                        </p>
                      </div>
                      <Switch
                        id="matter-bot-check-ins"
                        aria-describedby="matter-bot-check-ins-note"
                        disabled={saving}
                        checked={dailyCheckIns ?? info.newBotsCheckInDaily ?? true}
                        onCheckedChange={setDailyCheckIns}
                      />
                    </div>
                  ) : null}
                  <div className="grid gap-1.5">
                    <Label>
                      <T>First message (optional)</T>
                    </Label>
                    <div className="flex min-w-0 flex-wrap items-center gap-2">
                      <MatterBotStarters
                        role={role}
                        {...(role === "custom" && template?.starters.length
                          ? { options: template.starters }
                          : {})}
                        value={starter}
                        onChange={(prompt) => setStarters({ ...starters, [role]: prompt })}
                      />
                      {hostId && canOperate ? (
                        <BotFirstAttachments
                          key={hostId}
                          files={files}
                          onChange={setFiles}
                          showLabel
                        />
                      ) : null}
                    </div>
                  </div>
                  <p data-mns-form-note="" className="text-sm text-muted-foreground">
                    {files.length
                      ? gt`Review your attachments in chat before sending.`
                      : gt`Pick a draft to edit in chat, or write your own.`}
                  </p>
                </div>
              </div>
            </CollapsiblePanel>
          </Collapsible>
        </fieldset>
      </DialogPanel>
      <DialogFooter>
        <DialogClose render={<Button type="button" variant="outline" disabled={saving} />}>
          <T>Cancel</T>
        </DialogClose>
        <Button type="submit" disabled={!canSave}>
          {pending === "create" ? gt`Creating…` : gt`Create bot`}
        </Button>
      </DialogFooter>
    </form>
  );
}
