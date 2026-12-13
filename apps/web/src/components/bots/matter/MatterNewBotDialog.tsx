import {
  botRoleGroups,
  defaultBotInstructions,
  newBotProjects,
  newBotScope,
  type BotRole,
} from "@t3tools/client-runtime/matter/bot-presets";
import {
  AuthOrchestrationOperateScope,
  AuthOrchestrationReadScope,
  type EnvironmentId,
  type ModelSelection,
  type ProjectId,
} from "@t3tools/contracts";
import { useNavigate } from "@tanstack/react-router";
import * as Schema from "effect/Schema";
import { T, useGT, useMessages } from "gt-react";
import { useState } from "react";

import { MatterApiError, useMatterApiConfig } from "../../../addons/matterApi";
import { useIsAddonEnabled } from "../../../addons/useAddonRegistry";
import { randomUUID } from "../../../lib/utils";
import {
  useConnectedEnvironmentIds,
  useEnvironments,
  usePrimaryEnvironmentId,
} from "../../../state/environments";
import { useProjects } from "../../../state/entities";
import { readEnvironmentScope, useEnvironmentScope } from "../../../state/session";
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
import { MatterBotAvatarPicker, randomMatterBotAvatar } from "./MatterBotAvatarPicker";
import { MatterBotDefinitionImport } from "./MatterBotDefinitionImport.tsx";
import { BotFirstAttachments, MatterBotStarters } from "./MatterBotFirstMessage";
import { MatterBotModelField, useMatterBotModelChoices } from "./MatterBotModelField";
import {
  useMatterBotsQuery,
  isMatterBotRouteMissing,
  bumpMatterBots,
  matterBotErrorMessage,
  matterBotsApi,
} from "./matterBotsApi";
import { prepareBotFirstDraft, type BotFirstFile } from "./matterNewBot";
import { setMatterNewBotOpen, useMatterNewBotOpen } from "./matterNewBotStore";

const isApiError = Schema.is(MatterApiError);

/** Mounted once in the chat layout; renders nothing while the add-on is off or the sheet is shut. */
export function MatterNewBotHost() {
  const enabled = useIsAddonEnabled("matter-bots");
  const isOpen = useMatterNewBotOpen();
  const connected = useConnectedEnvironmentIds();
  const primary = usePrimaryEnvironmentId();
  if (!enabled && !connected.some((id) => id !== primary)) return null;
  return (
    <Dialog open={!!isOpen} onOpenChange={(next) => setMatterNewBotOpen(next)}>
      <DialogPopup className="max-w-2xl" data-matter-new-bot="">
        {isOpen ? (
          <NewBotForm
            initialHost={
              isOpen.hostId ??
              (enabled ? primary : (connected.find((id) => id !== primary) ?? null))
            }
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
  const [avatar, setAvatar] = useState(randomMatterBotAvatar);
  const [projectId, setProjectId] = useState<ProjectId | null>(null);
  const [model, setModel] = useState<ModelSelection | null>(null);
  const [saving, setSaving] = useState(false);
  const [identity] = useState(() => randomUUID());
  const config = useMatterApiConfig(hostId);
  const canRead = useEnvironmentScope(hostId, AuthOrchestrationReadScope);
  const canOperate = useEnvironmentScope(hostId, AuthOrchestrationOperateScope);
  const host = hosts.find((env) => env.environmentId === hostId);

  const [retry, setRetry] = useState(0);
  const [browser, setBrowser] = useState(false);
  const status = useMatterBotsQuery(
    config && host && canOperate ? JSON.stringify([host.environmentId, retry]) : null,
    (signal) => (config ? matterBotsApi.hostStatus(config, signal) : Promise.resolve(null)),
  );
  const info =
    host && config && canOperate && !status.loading && !status.error ? status.data : null;
  const platform = host?.serverConfig?.environment;
  const hostNote =
    platform?.alwaysOn === true
      ? gt`Usually online. Routines run here even when you close Matter.`
      : platform?.capabilities.serverSelfUpdate === "boot-service"
        ? gt`Matter starts at boot. Routines run while this computer is online.`
        : gt`Routines pause when this computer sleeps. Choose a server for overnight work.`;
  const scratchWorkspaceRoot = host?.serverConfig?.scratchWorkspaceRoot;
  const requiresProject = role === "lead" || !scratchWorkspaceRoot;
  const projects = newBotProjects(useProjects(), hostId, scratchWorkspaceRoot);
  const scope = newBotScope(role, projectId, projects, {
    scratchWorkspaceRoot,
    delegate,
    browser: browser && (info?.desktop === "installed" || info?.browserOnly === true),
  });
  const choices = useMatterBotModelChoices(hostId ?? ("" as EnvironmentId), projectId);
  const selection = model ?? choices.fallback;
  const available = choices.entries.some(
    (entry) =>
      entry.instanceId === selection?.instanceId &&
      entry.enabled &&
      entry.installed &&
      entry.isAvailable &&
      entry.snapshot.auth.status !== "unauthenticated",
  );
  const rolePrompt = instructions[role].trim();
  let issue: string | null = null;
  if (!host || !config) issue = gt`Connect to a computer to create a bot.`;
  else if (!canOperate) issue = gt`Read-only`;
  else if (status.loading) issue = gt`Checking computer…`;
  else if (info?.writable === false)
    issue = gt`Matter can’t save bots on this computer. Check its storage permissions.`;
  else if (
    status.error &&
    (!isMatterBotRouteMissing(status.error) ||
      (isApiError(status.error) && status.error.code === "disabled"))
  )
    issue = gt`This computer is unavailable.`;
  else if (!available) {
    issue = gt`Choose an available model or connect a provider in Settings.`;
  }
  const canSave =
    !saving && scope !== null && issue === null && name.trim() !== "" && rolePrompt !== "";

  const save = async () => {
    if (!canSave || !config || !selection || !hostId || !scope) return;
    if (!readEnvironmentScope(hostId, AuthOrchestrationOperateScope)) return;
    setSaving(true);
    try {
      const bot = await matterBotsApi.create(config, {
        name: name.trim(),
        rolePrompt,
        avatar,
        providerInstanceId: selection.instanceId,
        model: selection.model,
        ...(selection.options ? { options: selection.options } : {}),
        ...scope,
      });
      prepareBotFirstDraft(hostId, bot, starter, files);
      bumpMatterBots();
      onDone();
      void navigate({
        to: "/bots/matter/$botId",
        params: { botId: bot.id },
        search: hostId === primaryId ? {} : { environmentId: hostId },
      });
    } catch (error) {
      toastManager.add({
        type: "error",
        title: gt`Could not create the bot`,
        description: matterBotErrorMessage(error),
      });
      setSaving(false);
    }
  };

  const projectLabel =
    projects.find((p) => p.id === projectId)?.title ??
    (requiresProject || projectId ? gt`Choose a project` : gt`No project`);
  return (
    <form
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
          <T>Give your bot a name and a role. Its project is fixed once you create it.</T>
        </DialogDescription>
      </DialogHeader>
      <DialogPanel>
        <fieldset className="flex min-w-0 flex-col gap-4" disabled={saving}>
          <MatterBotAvatarPicker value={avatar} identity={identity} onChange={setAvatar} />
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
                <T>Role</T>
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
                <SelectTrigger size="sm" aria-label={gt`Role`}>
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
            <div className="grid gap-1.5" data-mns-form-stacked="">
              <div className="flex flex-wrap items-center justify-between gap-2 pe-2">
                <Label htmlFor="matter-bot-role">{gt`Instructions`}</Label>
                {host && config && canRead && canOperate && !saving && (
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
                )}
              </div>
              {/* The bezelled field ends on the row's hairline, not the group's edge. */}
              <div className="pe-2">
                <Textarea
                  id="matter-bot-role"
                  value={instructions[role]}
                  required
                  maxLength={8000}
                  rows={2}
                  onChange={(event) =>
                    setInstructions({ ...instructions, [role]: event.target.value })
                  }
                />
              </div>
            </div>
            <div className="grid gap-1.5">
              <Label>
                <T>Runs on</T>
              </Label>
              <Select
                value={host?.environmentId ?? null}
                disabled={hosts.length === 0}
                onValueChange={(value) => {
                  if (!value || value === hostId) return;
                  setHostId(value);
                  setFiles([]);
                  setBrowser(false);
                  setProjectId(null);
                  setModel(null);
                  setDelegate(false);
                }}
              >
                <SelectTrigger size="sm" aria-label={gt`Runs on`}>
                  <SelectValue>{host?.label ?? gt`Disconnected`}</SelectValue>
                </SelectTrigger>
                <SelectPopup alignItemWithTrigger={false}>
                  {hosts.map((env) => (
                    <SelectItem key={env.environmentId} value={env.environmentId}>
                      {env.label}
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
                  <p className="text-sm text-muted-foreground">{gt`Check that Matter Bots is enabled and up to date on this computer.`}</p>
                  <Button
                    type="button"
                    size="xs"
                    variant="outline"
                    onClick={() => setRetry((n) => n + 1)}
                  >{gt`Retry`}</Button>
                </div>
              ) : null}
            </div>
            {projects.length > 0 || (host && requiresProject) || projectId !== null ? (
              <div className="grid gap-1.5">
                <Label>
                  <T>Project</T>
                </Label>
                {projects.length === 0 && requiresProject ? (
                  <p role="status" className="pe-2 text-sm text-muted-foreground">
                    {scratchWorkspaceRoot
                      ? gt`Add a project on this computer or choose another role.`
                      : gt`Add a project on this computer before creating a bot.`}
                  </p>
                ) : (
                  <Select
                    value={projectId ?? ""}
                    onValueChange={(value) => {
                      setProjectId(value ? (value as ProjectId) : null);
                      setDelegate(false);
                    }}
                  >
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
              </div>
            ) : null}
            {hostId && choices.entries.length > 0 ? (
              <div className="grid gap-1.5">
                <Label>
                  <T>Model</T>
                </Label>
                <MatterBotModelField
                  environmentId={hostId}
                  projectId={projectId}
                  value={selection}
                  disabled={saving}
                  onChange={setModel}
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
                  >{gt`Give this bot a browser on the selected computer. You can watch or take control.`}</p>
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
              <p className="text-sm text-muted-foreground">{gt`Browser setup is incomplete on this server. Other bot tools are still available.`}</p>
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
            <div className="grid gap-1.5">
              <Label>
                <T>First message (optional)</T>
              </Label>
              <div className="flex min-w-0 flex-wrap items-center gap-2">
                <MatterBotStarters
                  role={role}
                  value={starter}
                  onChange={(prompt) => setStarters({ ...starters, [role]: prompt })}
                />
                {hostId && canOperate ? (
                  <BotFirstAttachments key={hostId} files={files} onChange={setFiles} showLabel />
                ) : null}
              </div>
            </div>
            <p data-mns-form-note="" role="status" className="text-sm text-muted-foreground">
              {issue ??
                (files.length
                  ? gt`Review your attachments in chat before sending.`
                  : gt`Pick a draft to edit in chat, or write your own.`)}
            </p>
          </div>
        </fieldset>
      </DialogPanel>
      <DialogFooter>
        <div className="sm:me-auto">
          <MatterBotRestore initialHost={hostId} disabled={saving} onDone={onDone} />
        </div>
        <DialogClose
          data-mns-cancel=""
          render={<Button type="button" variant="outline" disabled={saving} />}
        >
          <T>Cancel</T>
        </DialogClose>
        <Button type="submit" disabled={!canSave}>
          {saving ? gt`Creating…` : gt`Create bot`}
        </Button>
      </DialogFooter>
    </form>
  );
}
