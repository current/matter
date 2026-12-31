import { transferComputer } from "@t3tools/client-runtime/matter/bot-transfer";
import * as Schema from "effect/Schema";
import { newBotProjects } from "@t3tools/client-runtime/matter/bot-presets";
import { isScratchProject } from "@t3tools/client-runtime/state/projects";
import { AuthOrchestrationOperateScope, AuthOrchestrationReadScope } from "@t3tools/contracts/auth";
import type { EnvironmentId, ProjectId } from "@t3tools/contracts/baseSchemas";
import type { MatterBotWithActivity } from "@t3tools/contracts/matterNativeBots";
import type { ModelSelection } from "@t3tools/contracts/modelSelection";
import type { ScheduledTask } from "@t3tools/contracts/scheduledTask";
import { resolveProjectSettings } from "@t3tools/shared/projectSettings";
import { useNavigate } from "@tanstack/react-router";
import { T, useGT, useMessages, part, plural } from "gt-react";
import { useLayoutEffect, useRef, useState } from "react";

import { useMatterApiConfig, type MatterApiConfig } from "../../../addons/matterApi";
import { readLocalStorageValue, writeLocalStorageValue } from "../../../hooks/useLocalStorage";
import { appAtomRegistry } from "../../../rpc/atomRegistry";
import { useProjects } from "../../../state/entities";
import { ChevronRightIcon } from "lucide-react";
import { useEnvironments, usePrimaryEnvironmentId } from "../../../state/environments";
import { projectEnvironment } from "../../../state/projects";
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
import { Switch } from "../../ui/switch";
import { Label } from "../../ui/label";
import { Select, SelectItem, SelectPopup, SelectTrigger, SelectValue } from "../../ui/select";
import { MatterBotAddComputer } from "./MatterBotAddComputer";
import { useMatterBotHostIds } from "./matterBotHosts";
import { MatterBotModelField, useMatterBotModelChoices } from "./MatterBotModelField";
import { MatterBotTransferDocuments, useMoveDocuments } from "./MatterBotTransferDocuments";
import { MatterBotTransferReconnect, useMoveReconnect } from "./MatterBotTransferReconnect";
import { DocumentMoveError } from "./matterBotTransferDocuments.logic";
import { bumpMatterBots, isMatterBotConflict, useMatterBotsQuery } from "./matterBotsApi";
import {
  canMoveBot,
  ComputerMoveError,
  moveMatterBot,
  routineOmission,
  transferAppReview,
  transferInventory,
  TransferCheckpoint,
  type TransferStep,
} from "./matterBotTransfer.logic";

const isComputerMoveError = Schema.is(ComputerMoveError);
const isDocumentMoveError = Schema.is(DocumentMoveError);

interface Source {
  environmentId: EnvironmentId;
  config: MatterApiConfig;
  bot: MatterBotWithActivity;
}

export function MatterBotTransfer({ disabled, ...source }: Source & { disabled: boolean }) {
  return (
    <TransferDialog
      key={JSON.stringify([source.environmentId, source.bot.id])}
      {...source}
      disabled={disabled}
    />
  );
}

function TransferDialog({ disabled, ...source }: Source & { disabled: boolean }) {
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const storageKey = `mattr:bot-move:${source.environmentId}:${source.bot.id}`;
  const [partial, setPartial] = useState(() =>
    readLocalStorageValue(storageKey, null, TransferCheckpoint),
  );
  function remember(checkpoint: TransferCheckpoint | null) {
    setPartial(checkpoint);
    writeLocalStorageValue(storageKey, checkpoint, null, TransferCheckpoint);
  }
  const allowed = useEnvironmentScope(source.environmentId, AuthOrchestrationOperateScope);
  return (
    <>
      <Button
        variant="outline"
        size="sm"
        disabled={disabled || !allowed}
        onClick={() => setOpen(true)}
      >
        {partial ? <T>Continue move…</T> : <T>Move to another machine…</T>}
      </Button>
      <Dialog
        open={open}
        onOpenChange={(next) => {
          if (!busy) setOpen(next);
        }}
      >
        <DialogPopup className="max-w-lg" data-matter-new-bot="">
          {open && (
            <MoveForm
              {...source}
              partial={partial}
              remember={remember}
              busy={busy}
              setBusy={setBusy}
              close={() => setOpen(false)}
            />
          )}
        </DialogPopup>
      </Dialog>
    </>
  );
}

function documentMoveFailure(
  gt: ReturnType<typeof useGT>,
  error: DocumentMoveError,
  step: TransferStep,
) {
  const name = error.file;
  const reasons = {
    source: name
      ? gt`Couldn’t verify the original file “${{ name }}”. Check for edits or a lost connection.`
      : gt`Couldn’t read Documents on the original machine. Check its connection and permissions.`,
    destination: gt`Couldn’t verify Documents on the destination. Check its connection and Desktop apps setup. Keep any copy paused with permissions off.`,
    conflict: gt`“${{ name }}” conflicts with the destination. No file was replaced. Check the paused copy before retrying.`,
    limit: gt`The destination folder is full or the transfer exceeds the limit. Check space on the destination.`,
  };
  return step === "pause"
    ? gt`The original may already be paused. ${{ reason: reasons[error.reason] }}`
    : reasons[error.reason];
}

function MoveForm({
  environmentId,
  config,
  bot,
  partial,
  remember,
  busy,
  setBusy,
  close,
}: Source & {
  partial: TransferCheckpoint | null;
  remember: (checkpoint: TransferCheckpoint | null) => void;
  busy: boolean;
  setBusy: (busy: boolean) => void;
  close: () => void;
}) {
  const gt = useGT();
  const navigate = useNavigate();
  const ids = useMatterBotHostIds();
  const { environments } = useEnvironments();
  const primary = usePrimaryEnvironmentId();
  const hostLabel = (item: (typeof environments)[number]) =>
    transferComputer(item, environments, item.environmentId === primary ? gt`Local` : undefined)
      .label;
  const hosts = environments.filter(
    (host) => host.environmentId !== environmentId && ids.includes(host.environmentId),
  );
  const [selected, setSelected] = useState<EnvironmentId | null>(
    partial?.destinationId ?? hosts[0]?.environmentId ?? null,
  );
  const host = hosts.find((entry) => entry.environmentId === selected);
  const remote = useMatterApiConfig(selected);
  const allowed = useEnvironmentScope(selected, AuthOrchestrationOperateScope);
  const [projectId, setProject] = useState<ProjectId | null>(partial?.projectId ?? null);
  const [model, setModel] = useState<ModelSelection | null>(partial?.selection ?? null);
  const projects = useProjects();
  const scratch = host?.serverConfig?.scratchWorkspaceRoot;
  const needsProject = !!bot.projectId || !scratch || projectId !== null;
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
  const sourceTasks = serverEnvironment.scheduledTasksLive({ environmentId, input: {} });
  const targetTasks =
    selected && host
      ? serverEnvironment.scheduledTasksLive({ environmentId: selected, input: {} })
      : null;
  const query = useEnvironmentQuery(sourceTasks, useMessages());
  const targetQuery = useEnvironmentQuery(targetTasks, useMessages());
  const all = query.data?.tasks.filter((task) => task.botId === bot.id) ?? [];
  const [revision, refresh] = useState(0);
  const inventory = useMatterBotsQuery(`${bot.id}:${revision}`, (signal) =>
    transferInventory(config, bot.id, signal),
  );
  const earlierVersions =
    inventory.data?.artifacts.reduce((count, item) => count + item.version - 1, 0) ?? 0;
  const [includeHistory, setIncludeHistory] = useState(!!partial?.history);
  const [progress, setProgress] = useState<string | null>(null);
  const documents = useMoveDocuments(
    config,
    bot,
    environmentId,
    host ? remote : null,
    selected,
    partial ? (partial.documents ?? []) : null,
  );
  const reconnect = useMoveReconnect(environmentId, config, bot, revision);
  const canReadDestination = useEnvironmentScope(selected, AuthOrchestrationReadScope);
  const destinationServers =
    allowed &&
    canReadDestination &&
    host?.connection.phase === "connected" &&
    host.serverConfig?.settings
      ? resolveProjectSettings(host.serverConfig.settings, projectId).settings.mcpServers
      : undefined;
  const appReview = transferAppReview(reconnect.apps, destinationServers);
  const plan = all.map<RoutineReviewItem>((task) => ({
    title: task.title,
    id: task.id,
    enabled: task.enabled,
    omitted: routineOmission(task, bot, !!(projectId || scratch), inventory.data?.artifacts),
  }));
  const [result, setResult] = useState<{
    id: string;
    computer: string;
    plan: typeof plan;
    files: number;
    artifacts: number;
    versions: number;
    documents: number;
  } | null>(null);
  const upsert = useAtomCommand(serverEnvironment.upsertScheduledTask, {
    label: "move bot routine",
  });
  const openScratch = useAtomCommand(projectEnvironment.openScratch, { reportFailure: false });
  const [handle, setHandle] = useState(partial?.handle ?? bot.handle);
  const [forgetting, setForgetting] = useState(false);
  const [conflict, setConflict] = useState<string | null>(null);
  const handleInput = useRef<HTMLInputElement>(null);
  const handleTaken = conflict === handle;
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- select the conflicting handle once the modal re-enables its input.
  useLayoutEffect(() => {
    if (!busy && conflict !== null && handleInput.current?.value === conflict) {
      handleInput.current.focus();
      handleInput.current.select();
    }
  }, [busy, conflict]);
  const [failure, setFailure] = useState<string | null>(null);

  const locked = useRef(false);
  let issue: string | null = null;
  if (!canMoveBot(bot) || all.some((task) => task.lastRunStatus === "running"))
    issue = gt`Wait for this bot to finish its work before moving it.`;
  else if (!host || !remote)
    issue = partial
      ? gt`Reconnect the destination machine to retry this move.`
      : gt`Connect another machine with Matter Bots enabled.`;
  else if (!allowed) issue = gt`Read-only`;
  else if (needsProject && !project)
    issue =
      available.length === 0
        ? gt`Add a project on this machine before creating a bot.`
        : bot.projectId
          ? gt`Choose the matching project on the other machine.`
          : gt`Choose a project on this machine for the new bot.`;
  else if (!hasModel) issue = gt`Choose an available model or connect a provider in Settings.`;
  else if (!/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(handle))
    issue = gt`Use lowercase letters, numbers and single hyphens.`;
  else if (inventory.error && !inventory.loading)
    issue = gt`Could not check memory and artifacts. Reconnect or update Matter on the original machine.`;
  else if (query.error || targetQuery.error) issue = gt`Could not load routines`;
  else if (inventory.loading || !inventory.data || !query.data || !targetQuery.data)
    issue = gt`Loading…`;
  function show(id: string) {
    if (!selected) return;
    close();
    void navigate({
      to: "/bots/matter/$botId",
      params: { botId: id },
      search: { environmentId: selected, tab: "settings" },
    });
  }
  // A computer that has never had a chat without a project has no Scratch project yet.
  async function routineProject(destinationId: EnvironmentId) {
    const known = projectId ?? scratchId;
    if (known || plan.every((item) => item.omitted)) return known;
    const opened = await openScratch({ environmentId: destinationId, input: {} });
    if (opened._tag === "Failure") throw new Error("Scratch project unavailable");
    return opened.value.id;
  }
  async function move() {
    if (
      !selected ||
      !host ||
      !remote ||
      !selection ||
      locked.current ||
      handleTaken ||
      documents.blocked ||
      issue ||
      !inventory.data ||
      !targetTasks
    )
      return;
    if (
      ![environmentId, selected].every((id) =>
        readEnvironmentScope(id, AuthOrchestrationOperateScope),
      )
    )
      return;
    locked.current = true;
    setBusy(true);
    setProgress(null);
    setFailure(null);
    let staged = !!partial;
    let step: TransferStep = "profile";
    try {
      const id = await moveMatterBot({
        source: { id: environmentId, config },
        destination: { id: selected, config: remote },
        bot,
        handle,
        selection,
        projectId,
        routines: all,
        scratchId: await routineProject(selected),
        reviewed: inventory.data,
        includeHistory,
        documents: documents.files,
        onDocument(copied, total) {
          setProgress(
            step === "pause"
              ? gt`${plural({ total }, { one: part`Original paused. Rechecked ${{ copied }} of ${{ total }} file.`, other: part`Original paused. Rechecked ${{ copied }} of ${{ total }} files.` })}`
              : step === "verify"
                ? gt`${plural({ total }, { one: part`Rechecked ${{ copied }} of ${{ total }} file before finishing.`, other: part`Rechecked ${{ copied }} of ${{ total }} files before finishing.` })}`
                : gt`${plural({ total }, { one: part`Verified ${{ copied }} of ${{ total }} file in Documents.`, other: part`Verified ${{ copied }} of ${{ total }} files in Documents.` })}`,
          );
        },
        onRevision(copied, total) {
          setProgress(
            gt`${plural({ total }, { one: part`Verified ${{ copied }} of ${{ total }} artifact version.`, other: part`Verified ${{ copied }} of ${{ total }} artifact versions.` })}`,
          );
        },
        ...(partial ? { resume: partial } : {}),
        onStaged() {
          staged = true;
        },
        onCheckpoint: remember,
        readRoutines() {
          const current = appAtomRegistry.get(sourceTasks);
          if (current._tag !== "Success") throw new Error("Routines unavailable");
          return current.value.tasks.filter((task) => task.botId === bot.id);
        },
        readDestinationRoutines() {
          const current = appAtomRegistry.get(targetTasks);
          if (current._tag !== "Success") throw new Error("Routines unavailable");
          return current.value.tasks;
        },
        onStep(next) {
          step = next;
          if (next !== "artifacts") setProgress(null);
        },
        async saveRoutine(input) {
          const saved = await upsert({ environmentId: selected, input });
          if (saved._tag === "Failure") throw new Error("Routine save failed");
          return saved.value.task;
        },
      });
      remember(null);
      setResult({
        id,
        computer: hostLabel(host),
        plan,
        files: inventory.data.files.length,
        artifacts: inventory.data.artifacts.length,
        versions: inventory.data.artifacts.length + earlierVersions,
        documents: documents.files.length,
      });
    } catch (error) {
      if (isComputerMoveError(error)) {
        const failures = {
          apps: gt`Moving would close open apps. In the original bot’s Computer, save your work in Documents. Choose Give back if you’re in control, then Sleep computer before retrying.`,
          control: gt`The original bot’s Computer is in use. On the device in control, finish any sign-in and save your work. Choose Give back, then Sleep computer before retrying.`,
          unavailable: gt`Couldn’t check the original bot’s Computer. Reconnect or update Matter on the original host and try again.`,
        };
        setFailure(failures[error.reason]);
      } else if (isDocumentMoveError(error)) {
        setFailure(documentMoveFailure(gt, error, step));
      } else if (staged) {
        const failures: Record<TransferStep, string> = {
          profile: gt`Check that the original is idle and the copy is still paused with its original settings.`,
          memory: gt`Memory could not be copied. Check both bots for changed files before retrying.`,
          artifacts: gt`Could not verify the artifact library. Check for edits and make sure both machines support artifacts.`,
          documents: gt`Couldn’t verify Documents. Check both machines before retrying.`,
          routines: gt`Check for changed routines on both machines. Keep the copy and its routines off.`,
          verify: gt`The copy could not be verified. Check for changes on both machines before retrying.`,
          pause: gt`The original may already be paused. Check both bots and retry to verify the latest files.`,
        };
        setFailure(failures[step]);
      } else if (isMatterBotConflict(error)) {
        setConflict(handle);
      } else {
        setFailure(gt`Could not confirm the move. Check both machines before trying again.`);
      }
      refresh((value) => value + 1);
    }
    locked.current = false;
    setBusy(false);
    bumpMatterBots();
  }
  if (result) {
    return (
      <>
        <DialogHeader>
          <DialogTitle>
            <span className="[overflow-wrap:anywhere]">{gt`Moved to ${{ computer: result.computer }}`}</span>
          </DialogTitle>
          <DialogDescription>
            <span className="[overflow-wrap:anywhere]">{gt`Both bots are paused. Open Settings for @${{ handle }} and review permissions first. Turn on Active under Limits when ready. Keep the original paused.`}</span>
          </DialogDescription>
        </DialogHeader>
        <DialogPanel>
          <div data-mns-form="" className="flex flex-col gap-3 text-sm">
            <div>
              <Label>
                <T>Verified</T>
              </Label>
              <span className="py-1.5 sm:ps-3">
                {includeHistory
                  ? gt`Profile, memory files (${{ files: result.files }}), artifact versions (${{ count: result.versions }})`
                  : gt`Profile, memory files (${{ files: result.files }}), latest artifacts (${{ artifacts: result.artifacts }})`}
              </span>
            </div>
            {result.documents > 0 && (
              <div>
                <Label>
                  <T>Documents</T>
                </Label>
                <span className="py-1.5 sm:ps-3">
                  {gt`Verified files (${{ count: result.documents }}). Review Browser and Desktop apps permissions before using them on the new machine.`}
                </span>
              </div>
            )}
            {result.plan.length > 0 && (
              <div>
                <Label>
                  <T>Routines</T>
                </Label>
                <div className="py-1.5 sm:ps-3">
                  <T>
                    Review local times in Routines. Recreate skipped schedules as needed and enable
                    only the ones you want.
                  </T>
                  <RoutineReview plan={result.plan} complete />
                </div>
              </div>
            )}
          </div>
          <section className="mt-4 space-y-2 text-sm">
            <h3 className="font-medium">
              <T>What to reconnect</T>
            </h3>
            <MatterBotTransferReconnect review={reconnect} appReview={appReview} />
          </section>
        </DialogPanel>
        <DialogFooter>
          <DialogClose render={<Button variant="outline" />}>
            <T>Done</T>
          </DialogClose>
          <Button onClick={() => show(result.id)}>
            <T>Open bot Settings</T>
          </Button>
        </DialogFooter>
      </>
    );
  }
  return (
    <>
      <DialogHeader>
        <DialogTitle>{gt`Move ${{ name: bot.name }}`}</DialogTitle>
        <DialogDescription>
          {busy && progress
            ? progress
            : busy
              ? gt`Checking the copy on ${{ computer: host ? hostLabel(host) : selected }}. Neither bot will start automatically.`
              : partial
                ? gt`Keep @${{ handle }} paused. Retry checks the existing copy before pausing the original.`
                : gt`Matter copies the profile, voice choice, daily limit, memory and artifacts. It verifies the paused copy before pausing the original.`}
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
              disabled={!hosts.length || busy || !!partial || !!documents.checking}
              onValueChange={(id) => {
                if (!id || id === selected) return;
                documents.reset();
                setSelected(id);
                setConflict(null);
                setHandle(bot.handle);
                setProject(null);
                setModel(null);
                setFailure(null);
              }}
            >
              <SelectTrigger size="sm" aria-label={gt`Runs on`}>
                <SelectValue>{host ? hostLabel(host) : gt`Disconnected`}</SelectValue>
              </SelectTrigger>
              <SelectPopup alignItemWithTrigger={false}>
                {hosts.map((h) => (
                  <SelectItem key={h.environmentId} value={h.environmentId}>
                    {hostLabel(h)}
                  </SelectItem>
                ))}
              </SelectPopup>
            </Select>
          </div>
          {!host && <MatterBotAddComputer />}
          {host && conflict !== null && (
            <div className="grid gap-1.5">
              <Label htmlFor="matter-bot-move-handle">
                <T>Handle</T>
              </Label>
              <div className="min-w-0 space-y-1.5 sm:ps-3">
                <Input
                  ref={handleInput}
                  id="matter-bot-move-handle"
                  aria-invalid={handleTaken}
                  aria-describedby={handleTaken ? "move-handle-error" : undefined}
                  autoCapitalize="none"
                  spellCheck={false}
                  maxLength={64}
                  value={handle}
                  onChange={(event) => {
                    setHandle(event.target.value);
                    setFailure(null);
                  }}
                />
                {handleTaken && (
                  <p id="move-handle-error" role="alert" className="text-destructive text-xs">
                    <T>
                      This handle is in use. Check for a previous copy before choosing another
                      handle.
                    </T>
                  </p>
                )}
              </div>
            </div>
          )}
          {host && needsProject && (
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
          {host && inventory.data && !inventory.loading && !inventory.error && (
            <div className="grid gap-1.5">
              <Label>
                <T>Content</T>
              </Label>
              <span className="sm:ps-3 text-sm text-muted-foreground">{gt`Memory files (${{ files: inventory.data.files.length }}), artifacts (${{ artifacts: inventory.data.artifacts.length }})`}</span>
            </div>
          )}
          {host && earlierVersions > 0 && (
            <div className="grid gap-1.5">
              <Label htmlFor="matter-move-history">
                <T>Version history</T>
              </Label>
              <div className="flex items-center justify-between gap-3 sm:ps-3">
                <span id="matter-history-summary" className="text-sm text-muted-foreground">
                  {gt`Include earlier artifact versions (${{ count: earlierVersions }}). Copies get new dates.`}
                </span>
                <Switch
                  id="matter-move-history"
                  aria-describedby="matter-history-summary"
                  checked={includeHistory}
                  onCheckedChange={setIncludeHistory}
                  disabled={busy || !!partial}
                />
              </div>
            </div>
          )}
          {(host || partial) && <MatterBotTransferDocuments review={documents} busy={busy} />}
          {host && all.length > 0 && (
            <div className="grid gap-1.5">
              <Label>
                <T>Routines</T>
              </Label>
              <div className="sm:ps-3 text-sm">
                <RoutineReview plan={plan} complete={false} />
              </div>
            </div>
          )}
        </fieldset>
        <div className="mt-3 space-y-2 text-sm text-muted-foreground">
          <p>
            <T>
              Chats, rooms, project files, attachments, share links and run history stay here, along
              with sign-ins, sessions, channels and permissions. Check selected files and text for
              secrets before moving.
            </T>
          </p>
          {bot.avatar.kind === "image" && (
            <p>
              <T>The copy uses a mascot instead of your custom image.</T>
            </p>
          )}
          <details
            className="group/reconnect"
            open={appReview.missing.length > 0 || (!reconnect.checkingApps && !reconnect.apps)}
          >
            <summary className="flex cursor-pointer list-none items-center gap-1 font-medium text-foreground [&::-webkit-details-marker]:hidden">
              <ChevronRightIcon
                aria-hidden="true"
                className="size-3.5 shrink-0 text-muted-foreground group-open/reconnect:rotate-90"
              />
              <T>What to reconnect after moving</T>
            </summary>
            <div className="mt-2">
              <MatterBotTransferReconnect review={reconnect} appReview={appReview} />
            </div>
          </details>
          {partial && !busy && forgetting && (
            <p role="alert">
              <T>
                Forgetting the link ends recovery on this device. Both bots and their files will
                stay where they are.
              </T>
            </p>
          )}
          {partial && !busy && (
            <div className="flex flex-wrap gap-2">
              <Button
                variant="outline"
                size="sm"
                disabled={!forgetting && !host}
                onClick={() => (forgetting ? setForgetting(false) : show(partial.targetId))}
              >
                {forgetting ? gt`Keep link` : gt`Review copy`}
              </Button>
              <Button
                variant="ghost"
                size="sm"
                onClick={() => {
                  if (!forgetting) return setForgetting(true);
                  remember(null);
                  close();
                }}
              >
                {forgetting ? gt`Forget link` : gt`Forget recovery link…`}
              </Button>
            </div>
          )}
          {failure && (
            <p role="alert" className="text-destructive">
              {failure}
            </p>
          )}
          {issue ? <p role="status">{issue}</p> : null}
        </div>
      </DialogPanel>
      <DialogFooter>
        <DialogClose render={<Button variant="outline" disabled={busy} />}>
          {partial ? gt`Close` : gt`Cancel`}
        </DialogClose>
        {inventory.error || query.error || targetQuery.error ? (
          <Button
            disabled={busy || inventory.loading}
            onClick={() => {
              refresh((value) => value + 1);
              query.refresh();
              targetQuery.refresh();
            }}
          >
            <T>Check again</T>
          </Button>
        ) : (
          <Button
            disabled={busy || handleTaken || !!issue || forgetting || documents.blocked}
            onClick={() => void move()}
          >
            {busy ? gt`Moving…` : partial ? gt`Retry move` : gt`Move bot`}
          </Button>
        )}
      </DialogFooter>
    </>
  );
}

type RoutineReviewItem = Pick<ScheduledTask, "id" | "enabled" | "title"> & {
  omitted: ReturnType<typeof routineOmission>;
};

function RoutineReview({
  plan,
  complete,
}: {
  plan: readonly RoutineReviewItem[];
  complete: boolean;
}) {
  const gt = useGT();
  const reasons: Record<NonNullable<RoutineReviewItem["omitted"]>, string> = {
    inputs: gt`Saved inputs are tied to specific file versions on the original bot`,
    chat: gt`Different chat`,
    project: gt`Different project`,
    policy: gt`Blocked by policy`,
    gmail: gt`Gmail trigger`,
    watch: gt`Website watch`,
    event: gt`Event trigger`,
    webhook: gt`Webhook`,
    once: gt`One-time schedule`,
    interval: gt`Interval under one minute`,
    workspace: gt`No destination workspace`,
    artifact: gt`Missing artifact`,
  };
  const count = plan.filter((task) => !task.omitted).length;
  return (
    <details open={count < plan.length} className="py-1 [overflow-wrap:anywhere]">
      <summary className="cursor-pointer">
        {complete
          ? gt`${{ count }} of ${{ total: plan.length }} copied paused`
          : gt`${{ count }} of ${{ total: plan.length }} will move paused`}
      </summary>
      <ul className="mt-1 space-y-1 text-muted-foreground">
        {plan.map((task) => (
          <li key={task.id}>
            {task.omitted
              ? gt`${{ title: task.title }} · Skipped · ${{ reason: reasons[task.omitted] }}`
              : task.enabled
                ? gt`${{ title: task.title }} · Previously on`
                : gt`${{ title: task.title }} · Previously off`}
          </li>
        ))}
      </ul>
    </details>
  );
}
