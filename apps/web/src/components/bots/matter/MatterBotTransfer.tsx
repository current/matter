import { newBotProjects } from "@t3tools/client-runtime/matter/bot-presets";
import { isScratchProject } from "@t3tools/client-runtime/state/projects";
import {
  AuthOrchestrationOperateScope,
  type EnvironmentId,
  type MatterBotWithActivity,
  type ModelSelection,
  type ProjectId,
} from "@t3tools/contracts";
import { useNavigate } from "@tanstack/react-router";
import { T, useGT, useMessages } from "gt-react";
import { useRef, useState } from "react";

import { useMatterApiConfig, type MatterApiConfig } from "../../../addons/matterApi";
import { useProjects } from "../../../state/entities";
import { useEnvironments, usePrimaryEnvironmentId } from "../../../state/environments";
import { useEnvironmentQuery } from "../../../state/query";
import { serverEnvironment } from "../../../state/server";
import { readEnvironmentScope, useEnvironmentScope } from "../../../state/session";
import { useAtomCommand } from "../../../state/use-atom-command";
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
import { Select, SelectItem, SelectPopup, SelectTrigger, SelectValue } from "../../ui/select";
import { toastManager } from "../../ui/toast";
import { MatterBotAddComputer } from "./MatterBotAddComputer";
import { useMatterBotHostIds } from "./matterBotHosts";
import { MatterBotModelField, useMatterBotModelChoices } from "./MatterBotModelField";
import { bumpMatterBots, isMatterBotConflict } from "./matterBotsApi";
import { canMoveBot, moveMatterBot, portableRoutines } from "./matterBotTransfer.logic";

interface Source {
  environmentId: EnvironmentId;
  config: MatterApiConfig;
  bot: MatterBotWithActivity;
}

export function MatterBotTransfer({ disabled, ...source }: Source & { disabled: boolean }) {
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const allowed = useEnvironmentScope(source.environmentId, AuthOrchestrationOperateScope);
  return (
    <>
      <Button
        variant="outline"
        size="sm"
        disabled={disabled || !allowed}
        onClick={() => setOpen(true)}
      >
        <T>Move to another computer…</T>
      </Button>
      <Dialog
        open={open}
        onOpenChange={(next) => {
          if (!busy) setOpen(next);
        }}
      >
        <DialogPopup className="max-w-lg" data-matter-new-bot="">
          {open && (
            <MoveForm {...source} busy={busy} setBusy={setBusy} close={() => setOpen(false)} />
          )}
        </DialogPopup>
      </Dialog>
    </>
  );
}

function MoveForm({
  environmentId,
  config,
  bot,
  busy,
  setBusy,
  close,
}: Source & {
  busy: boolean;
  setBusy: (busy: boolean) => void;
  close: () => void;
}) {
  const gt = useGT();
  const navigate = useNavigate();
  const primary = usePrimaryEnvironmentId();
  const ids = useMatterBotHostIds();
  const { environments } = useEnvironments();
  const hosts = environments.filter(
    (host) => host.environmentId !== environmentId && ids.includes(host.environmentId),
  );
  const [selected, setSelected] = useState<EnvironmentId | null>(hosts[0]?.environmentId ?? null);
  const host = hosts.find((entry) => entry.environmentId === selected);
  const remote = useMatterApiConfig(selected);
  const allowed = useEnvironmentScope(selected, AuthOrchestrationOperateScope);
  const [projectId, setProject] = useState<ProjectId | null>(null);
  const [model, setModel] = useState<ModelSelection | null>(null);
  const projects = useProjects();
  const scratch = host?.serverConfig?.scratchWorkspaceRoot;
  const available = newBotProjects(projects, selected, scratch);
  const project = available.find((row) => row.id === projectId);
  const scratchId =
    projects.find(
      (p) => p.environmentId === selected && !p.archivedAt && isScratchProject(p, scratch),
    )?.id ?? null;
  const choices = useMatterBotModelChoices(selected ?? environmentId, projectId);
  const selection = model ?? choices.fallback;
  const hasModel = choices.entries.some(
    (p) =>
      p.instanceId === selection?.instanceId &&
      p.enabled &&
      p.installed &&
      p.isAvailable &&
      p.snapshot.auth.status !== "unauthenticated",
  );
  const query = useEnvironmentQuery(
    serverEnvironment.scheduledTasksLive({ environmentId, input: {} }),
    useMessages(),
  );
  const all = query.data?.tasks.filter((task) => task.botId === bot.id) ?? [];
  const routines = projectId || scratchId ? portableRoutines(all, bot) : [];
  const upsert = useAtomCommand(serverEnvironment.upsertScheduledTask, {
    label: "move bot routine",
  });
  const [handle, setHandle] = useState(bot.handle);
  const [changeHandle, setChangeHandle] = useState(false);
  const [failure, setFailure] = useState<string | null>(null);
  const [partial, setPartial] = useState<string | null>(null);
  const locked = useRef(false);
  let issue: string | null = null;
  if (!canMoveBot(bot) || all.some((task) => task.lastRunStatus === "running"))
    issue = gt`Wait for this bot to finish its work before moving it.`;
  else if (!host || !remote) issue = gt`Connect another computer with Matter Bots enabled.`;
  else if (!allowed) issue = gt`Read-only`;
  else if (bot.projectId && !project)
    issue = gt`Choose the matching project on the other computer.`;
  else if (!hasModel) issue = gt`Choose an available model or connect a provider in Settings.`;
  else if (!/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(handle))
    issue = gt`Use lowercase letters, numbers and single hyphens.`;
  else if (query.error) issue = gt`Could not load routines`;
  else if (!query.data) issue = gt`Loading…`;
  function show(id: string) {
    if (!selected) return;
    close();
    void navigate({
      to: "/bots/matter/$botId",
      params: { botId: id },
      search: { ...(selected === primary ? {} : { environmentId: selected }), tab: "settings" },
    });
  }
  async function move() {
    if (!selected || !host || !remote || !selection || locked.current || issue || partial) return;
    if (
      ![environmentId, selected].every((id) =>
        readEnvironmentScope(id, AuthOrchestrationOperateScope),
      )
    )
      return;
    locked.current = true;
    setBusy(true);
    setFailure(null);
    let staged = false;
    try {
      const id = await moveMatterBot({
        source: { id: environmentId, config },
        destination: { id: selected, config: remote },
        bot,
        handle,
        selection,
        projectId,
        routines,
        scratchId,
        onStaged(id) {
          staged = true;
          setPartial(id);
        },
        async saveRoutine(input) {
          const result = await upsert({ environmentId: selected, input });
          if (result._tag === "Failure") throw new Error("Routine save failed");
        },
      });
      toastManager.add({
        type: "success",
        title: gt`Moved to ${{ computer: host.label }}`,
        description: gt`Review permissions and routines before resuming the bot.`,
      });
      show(id);
    } catch (error) {
      if (!staged && isMatterBotConflict(error)) setChangeHandle(true);
      setFailure(
        staged
          ? gt`The copy may be incomplete. Check both computers before resuming either bot.`
          : isMatterBotConflict(error)
            ? gt`This handle is already in use on that computer.`
            : gt`Could not confirm the move. Check both computers before trying again.`,
      );
    }
    locked.current = false;
    setBusy(false);
    bumpMatterBots();
  }
  return (
    <>
      <DialogHeader>
        <DialogTitle>{gt`Move ${{ name: bot.name }}`}</DialogTitle>
        <DialogDescription>
          <T>
            Matter copies the profile, memory and latest artifacts, then pauses the original. Review
            the new bot before resuming it.
          </T>
        </DialogDescription>
      </DialogHeader>
      <DialogPanel>
        <fieldset
          disabled={busy || !!partial}
          data-mns-form=""
          className="flex min-w-0 flex-col gap-3"
        >
          <div className="grid gap-1.5">
            <Label>
              <T>Runs on</T>
            </Label>
            <Select
              value={host?.environmentId ?? null}
              disabled={!hosts.length || busy || !!partial}
              onValueChange={(id) => {
                if (!id || id === selected) return;
                setSelected(id);
                setChangeHandle(false);
                setHandle(bot.handle);
                setProject(null);
                setModel(null);
                setFailure(null);
              }}
            >
              <SelectTrigger size="sm" aria-label={gt`Runs on`}>
                <SelectValue>{host?.label ?? gt`Disconnected`}</SelectValue>
              </SelectTrigger>
              <SelectPopup alignItemWithTrigger={false}>
                {hosts.map((h) => (
                  <SelectItem key={h.environmentId} value={h.environmentId}>
                    {h.label}
                  </SelectItem>
                ))}
              </SelectPopup>
            </Select>
          </div>
          {!host && <MatterBotAddComputer />}
          {host && changeHandle && (
            <div className="grid gap-1.5">
              <Label htmlFor="matter-bot-move-handle">
                <T>Handle</T>
              </Label>
              <Input
                id="matter-bot-move-handle"
                maxLength={64}
                value={handle}
                onChange={(event) => {
                  setHandle(event.target.value);
                  setFailure(null);
                }}
              />
            </div>
          )}
          {host && bot.projectId && (
            <div className="grid gap-1.5">
              <Label>
                <T>Project</T>
              </Label>
              <Select
                value={project?.id ?? null}
                disabled={busy || !!partial || !available.length}
                onValueChange={(value) => {
                  setProject(value);
                  setModel(null);
                }}
              >
                <SelectTrigger size="sm" aria-label={gt`Project`}>
                  <SelectValue>{project?.title ?? gt`Choose a project`}</SelectValue>
                </SelectTrigger>
                <SelectPopup alignItemWithTrigger={false}>
                  {available.map((p) => (
                    <SelectItem key={p.id} value={p.id}>
                      {p.title}
                    </SelectItem>
                  ))}
                </SelectPopup>
              </Select>
            </div>
          )}
          {host && choices.entries.length > 0 && (
            <div className="grid gap-1.5">
              <Label>
                <T>Model</T>
              </Label>
              <MatterBotModelField
                environmentId={host.environmentId}
                projectId={projectId}
                value={selection}
                disabled={busy || !!partial}
                onChange={setModel}
              />
            </div>
          )}
          {host && all.length > 0 && (
            <div className="grid gap-1.5">
              <Label>
                <T>Routines</T>
              </Label>
              <span className="sm:ps-3 text-sm text-muted-foreground">{gt`${{ count: routines.length }} of ${{ total: all.length }} will move paused`}</span>
            </div>
          )}
        </fieldset>
        <div className="mt-3 space-y-2 text-sm text-muted-foreground">
          <p>
            <T>
              Chats, project files, accounts and permissions stay here. Only recurring schedules
              without triggers move.
            </T>
          </p>
          {failure ? (
            <p role="alert" className="text-destructive">
              {failure}
            </p>
          ) : issue ? (
            <p role="status">{issue}</p>
          ) : null}
        </div>
      </DialogPanel>
      <DialogFooter>
        <DialogClose data-mns-cancel="" render={<Button variant="outline" disabled={busy} />}>
          <T>Cancel</T>
        </DialogClose>
        {partial && !busy ? (
          <Button disabled={!host} onClick={() => show(partial)}>
            <T>Review copy</T>
          </Button>
        ) : (
          <Button disabled={busy || !!issue} onClick={() => void move()}>
            {busy ? gt`Moving…` : gt`Move bot`}
          </Button>
        )}
      </DialogFooter>
    </>
  );
}
