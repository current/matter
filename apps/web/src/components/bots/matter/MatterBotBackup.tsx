import { newBotProjects } from "@t3tools/client-runtime/matter/bot-presets";
import { isScratchProject } from "@t3tools/client-runtime/state/projects";
import { AuthOrchestrationOperateScope, AuthOrchestrationReadScope } from "@t3tools/contracts/auth";
import type { EnvironmentId, ProjectId } from "@t3tools/contracts/baseSchemas";
import type { MatterBotWithActivity } from "@t3tools/contracts/matterNativeBots";
import type { ModelSelection } from "@t3tools/contracts/modelSelection";
import { useNavigate } from "@tanstack/react-router";
import { useGT } from "gt-react";
import { useLayoutEffect, useRef, useState } from "react";

import { useMatterApiConfig, type MatterApiConfig } from "../../../addons/matterApi";
import { useProjects } from "../../../state/entities";
import { useEnvironments, usePrimaryEnvironmentId } from "../../../state/environments";
import { projectEnvironment } from "../../../state/projects";
import { serverEnvironment } from "../../../state/server";
import {
  readEnvironmentScope,
  useEnvironmentScope,
  useEnvironmentSessionId,
} from "../../../state/session";
import { useAtomCommand } from "../../../state/use-atom-command";
import { downloadBlob } from "../../matterDesign/lib/downloadBlob";
import { Button } from "../../ui/button";
import {
  Dialog,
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
import {
  BOT_ARCHIVE_MAX_BYTES,
  BOT_ARCHIVE_MIN_PASSWORD,
  openBotArchive,
  sealBotArchive,
  type BotArchive,
} from "./matterBotArchive";
import { captureBotBackup, restoreBotBackup } from "./matterBotBackup.logic";
import { useMatterBotHostIds } from "./matterBotHosts";
import { MatterBotModelField, useMatterBotModelChoices } from "./MatterBotModelField";
import { bumpMatterBots, isMatterBotConflict } from "./matterBotsApi";
import { canMoveBot } from "./matterBotTransfer.logic";

type Source = { bot: MatterBotWithActivity; config: MatterApiConfig; environmentId: EnvironmentId };
type Intent =
  | { mode: "export" | "duplicate"; source: Source }
  | { mode: "restore"; initialHost: EnvironmentId | null; onDone: () => void };

function allowed(id: EnvironmentId) {
  return (
    readEnvironmentScope(id, AuthOrchestrationOperateScope) &&
    readEnvironmentScope(id, AuthOrchestrationReadScope)
  );
}

export function MatterBotBackup({ disabled, ...source }: Source & { disabled: boolean }) {
  const gt = useGT();
  const canRead = useEnvironmentScope(source.environmentId, AuthOrchestrationReadScope);
  const canWrite = useEnvironmentScope(source.environmentId, AuthOrchestrationOperateScope);
  const [mode, setMode] = useState<"duplicate" | "export" | null>(null);
  if (!canRead || !canWrite) return null;
  const blocked = disabled || !canMoveBot(source.bot);
  return (
    <div className="flex flex-wrap gap-2">
      <Button
        size="sm"
        variant="outline"
        disabled={blocked}
        onClick={() => setMode("duplicate")}
      >{gt`Duplicate…`}</Button>
      <Button
        size="sm"
        variant="outline"
        disabled={blocked}
        onClick={() => setMode("export")}
      >{gt`Back up…`}</Button>
      {mode && <BackupDialog intent={{ mode, source }} onClose={() => setMode(null)} />}
    </div>
  );
}

export function MatterBotRestore({
  initialHost,
  disabled,
  onDone,
}: {
  initialHost: EnvironmentId | null;
  disabled: boolean;
  onDone: () => void;
}) {
  const gt = useGT();
  const [open, setOpen] = useState(false);
  return (
    <>
      <Button
        type="button"
        size="xs"
        variant="ghost"
        disabled={disabled}
        onClick={() => setOpen(true)}
      >{gt`Restore backup…`}</Button>
      {open && (
        <BackupDialog
          intent={{ mode: "restore", initialHost, onDone }}
          onClose={() => setOpen(false)}
        />
      )}
    </>
  );
}

function BackupDialog({ intent, onClose }: { intent: Intent; onClose: () => void }) {
  const [busy, setBusy] = useState(false);
  const [archive, setArchive] = useState<BotArchive | null>(null);
  const locked = useRef(false);
  function close() {
    if (!locked.current) onClose();
  }
  const work = useRef<AbortController | null>(null);
  function cancelWork() {
    work.current?.abort();
  }
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- stop the host operation if the settings surface or owning session goes away.
  useLayoutEffect(() => () => work.current?.abort(), []);
  function begin() {
    if (locked.current) return null;
    locked.current = true;
    setBusy(true);
    work.current = new AbortController();
    return work.current.signal;
  }
  function end() {
    locked.current = false;
    setBusy(false);
  }
  const actions = { busy, begin, end, close };
  return (
    <Dialog
      open
      onOpenChange={(next) => {
        if (!next) close();
      }}
    >
      <DialogPopup className="max-w-lg" data-matter-new-bot="">
        {archive ? (
          <RestoreCopy
            intent={intent}
            archive={archive}
            actions={actions}
            cancelWork={cancelWork}
          />
        ) : (
          <ReadBackup intent={intent} actions={actions} onReady={setArchive} />
        )}
      </DialogPopup>
    </Dialog>
  );
}

type Actions = {
  busy: boolean;
  begin: () => AbortSignal | null;
  end: () => void;
  close: () => void;
};

function ReadBackup({
  intent,
  actions,
  onReady,
}: {
  intent: Intent;
  actions: Actions;
  onReady: (archive: BotArchive) => void;
}) {
  const gt = useGT();
  const [file, setFile] = useState<File | null>(null);
  const [password, setPassword] = useState("");
  const [confirm, setConfirm] = useState("");
  const [error, setError] = useState<string | null>(null);
  const picker = useRef<HTMLInputElement>(null);
  const importing = intent.mode === "restore";
  const exporting = intent.mode === "export";
  const { busy, begin, end, close } = actions;
  const issue =
    intent.mode !== "duplicate" && (!globalThis.crypto?.subtle || !globalThis.isSecureContext)
      ? gt`Open Matter on a secure connection to use encrypted backups.`
      : file && file.size > BOT_ARCHIVE_MAX_BYTES
        ? gt`This backup exceeds the 32 MB limit.`
        : exporting && confirm && password !== confirm
          ? gt`The passwords don’t match.`
          : null;
  const ready =
    !busy &&
    !issue &&
    (importing
      ? !!file && password !== ""
      : canMoveBot(intent.source.bot) &&
        (!exporting ||
          (Array.from(password).length >= BOT_ARCHIVE_MIN_PASSWORD && confirm === password)));
  async function prepare() {
    if (!ready) return;
    const signal = begin();
    if (!signal) return;
    setError(null);
    async function read(signal: AbortSignal) {
      if (intent.mode === "restore") {
        if (!file) return;
        const archive = await openBotArchive(file, password);
        if (!signal.aborted) onReady(archive);
        return;
      }
      const { environmentId, bot, config } = intent.source;
      if (!allowed(environmentId)) return;
      const archive = await captureBotBackup(config, bot, signal);
      if (signal.aborted || !allowed(environmentId)) return;
      if (intent.mode === "duplicate") {
        onReady(archive);
        return;
      }
      const blob = await sealBotArchive(archive, password);
      if (signal.aborted || !allowed(environmentId)) return;
      downloadBlob(blob, "Matter-" + archive.createdAt.slice(0, 10) + ".matterbot");
      toastManager.add({ type: "success", title: gt`Encrypted backup prepared` });
      return true;
    }
    let downloaded;
    try {
      downloaded = await read(signal);
    } catch {
      if (!signal.aborted)
        setError(
          importing
            ? gt`Couldn’t open the backup. Check the file and password.`
            : gt`Couldn’t verify the bot. Check that it’s idle, its machine is connected, and the backup fits within 32 MB.`,
        );
    }
    end();
    if (downloaded) close();
  }
  return (
    <>
      <DialogHeader>
        <DialogTitle>
          {importing
            ? gt`Restore a bot`
            : exporting
              ? gt`Back up ${{ name: intent.source.bot.name }}`
              : gt`Duplicate ${{ name: intent.source.bot.name }}`}
        </DialogTitle>
        <DialogDescription>
          {importing
            ? gt`Choose a .matterbot file. It opens on this device before you choose where to restore it.`
            : gt`Includes the profile, daily limit, memory and latest version of each artifact. Chats, accounts, routines, grants and computer files stay behind.`}
        </DialogDescription>
      </DialogHeader>
      <DialogPanel>
        <fieldset disabled={busy} className="flex min-w-0 flex-col gap-3 text-sm">
          {importing && (
            <div className="flex min-w-0 items-center gap-3">
              <input
                ref={picker}
                type="file"
                hidden
                accept=".matterbot"
                onChange={(e) => {
                  setFile(e.currentTarget.files?.[0] ?? null);
                  setError(null);
                }}
              />
              <Button
                type="button"
                variant="outline"
                onClick={() => picker.current?.click()}
              >{gt`Choose file…`}</Button>
              <span className="truncate text-muted-foreground">
                {file?.name ?? gt`No file chosen`}
              </span>
            </div>
          )}
          {intent.mode !== "duplicate" ? (
            <>
              <div className="grid gap-1.5">
                <Label htmlFor="bot-archive-pass">{gt`Backup password`}</Label>
                <Input
                  id="bot-archive-pass"
                  type="password"
                  autoComplete="new-password"
                  value={password}
                  onChange={(e) => {
                    setPassword(e.currentTarget.value);
                    setError(null);
                  }}
                />
              </div>
              {exporting && (
                <div className="grid gap-1.5">
                  <Label htmlFor="bot-archive-repeat">{gt`Confirm password`}</Label>
                  <Input
                    id="bot-archive-repeat"
                    type="password"
                    autoComplete="new-password"
                    value={confirm}
                    onChange={(e) => {
                      setConfirm(e.currentTarget.value);
                      setError(null);
                    }}
                  />
                  <p className="text-xs text-muted-foreground">{gt`Use at least 12 characters. Matter can’t recover this password.`}</p>
                </div>
              )}
            </>
          ) : (
            <p>{gt`Choose a machine and model next. The original stays as it is.`}</p>
          )}
          {!importing && intent.source.bot.avatar.kind !== "mascot" && (
            <p className="text-xs text-muted-foreground">{gt`A blue mascot replaces the custom image.`}</p>
          )}
          {(error || issue) && (
            <p role="alert" className="text-destructive">
              {error ?? issue}
            </p>
          )}
        </fieldset>
      </DialogPanel>
      <DialogFooter>
        <Button
          variant="outline"
          type="button"
          disabled={busy}
          onClick={close}
        >{gt`Cancel`}</Button>
        <Button type="button" disabled={!ready} onClick={() => void prepare()}>
          {busy
            ? gt`Checking…`
            : importing
              ? gt`Open backup`
              : exporting
                ? gt`Download backup`
                : gt`Continue`}
        </Button>
      </DialogFooter>
    </>
  );
}

function RestoreCopy({
  intent,
  archive,
  actions,
  cancelWork,
}: {
  intent: Intent;
  archive: BotArchive;
  actions: Actions;
  cancelWork: () => void;
}) {
  const gt = useGT();
  const navigate = useNavigate();
  const { busy, begin, end, close } = actions;
  const ids = useMatterBotHostIds();
  const { environments } = useEnvironments();
  const primary = usePrimaryEnvironmentId();
  const hosts = environments.filter(
    (h) => ids.includes(h.environmentId) && h.connection.phase === "connected",
  );
  const initial = intent.mode === "restore" ? intent.initialHost : intent.source.environmentId;
  const [selected, setSelected] = useState<EnvironmentId | null>(
    initial ?? hosts[0]?.environmentId ?? null,
  );
  const host = hosts.find((h) => h.environmentId === selected);
  const config = useMatterApiConfig(selected);
  const canRead = useEnvironmentScope(selected, AuthOrchestrationReadScope);
  const canWrite = useEnvironmentScope(selected, AuthOrchestrationOperateScope);
  const session = useEnvironmentSessionId(selected);
  const destinationValid = !!host && canRead && canWrite && !!session;
  const [projectId, setProject] = useState<ProjectId | null>(null);
  const [model, setModel] = useState<ModelSelection | null>(null);
  const scratch = host?.serverConfig?.scratchWorkspaceRoot;
  const allProjects = useProjects();
  const projects = newBotProjects(allProjects, selected, scratch);
  const scratchId =
    allProjects.find((p) => p.environmentId === selected && isScratchProject(p, scratch))?.id ??
    null;
  const upsertRoutine = useAtomCommand(serverEnvironment.upsertScheduledTask);
  const openScratch = useAtomCommand(projectEnvironment.openScratch, { reportFailure: false });
  const project = projects.find((p) => p.id === projectId);
  const needsProject = archive.projectRequired || !scratch;
  const choices = useMatterBotModelChoices(selected ?? ("" as EnvironmentId), projectId);
  const selection = model ?? choices.fallback;
  const available = choices.entries.some(
    (entry) =>
      entry.instanceId === selection?.instanceId &&
      entry.enabled &&
      entry.installed &&
      entry.isAvailable &&
      entry.snapshot.auth.status !== "unauthenticated",
  );
  const [name, setName] = useState(archive.profile.name);
  const [handle, setHandle] = useState(() => {
    const base = archive.profile.name
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .slice(0, 58)
      .replace(/^-|-$/g, "");
    return base && intent.mode === "duplicate" ? base + "-copy" : base;
  });
  const [error, setError] = useState<string | null>(null);
  const [conflict, setConflict] = useState(false);
  const [partial, setPartial] = useState<string | null>(null);
  const handleRef = useRef<HTMLInputElement>(null);
  const locked = busy || !!partial;
  const validHandle = /^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(handle);
  const ready =
    !locked &&
    !conflict &&
    destinationValid &&
    name.trim() !== "" &&
    validHandle &&
    available &&
    (!(needsProject || projectId) || !!project);
  const hostLabel = (h: (typeof hosts)[number]) =>
    hosts.some((other) => other.environmentId !== h.environmentId && other.label === h.label)
      ? h.label + " · " + (h.environmentId === primary ? gt`Local` : h.environmentId.slice(0, 8))
      : h.label;
  const writingSession = useRef<string | null>(null);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- cancel writes when access is lost or the host signs in as a different operator.
  useLayoutEffect(() => {
    if (busy && (!destinationValid || writingSession.current !== session)) cancelWork();
  }, [busy, cancelWork, session, destinationValid]);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- select a conflicting handle when the input becomes editable again.
  useLayoutEffect(() => {
    if (conflict && !busy) {
      handleRef.current?.focus();
      handleRef.current?.select();
    }
  }, [conflict, busy]);
  function openCopy(id: string) {
    if (!selected) return;
    close();
    if (intent.mode === "restore") intent.onDone();
    void navigate({
      to: "/bots/matter/$botId",
      params: { botId: id },
      search: { environmentId: selected, tab: "settings" },
    });
  }
  // A computer that has never had a chat without a project has no Scratch project yet.
  async function routineProject(environmentId: EnvironmentId) {
    const known = projectId ?? scratchId;
    if (known || !(archive.version === 2 && archive.routines?.length)) return known;
    const opened = await openScratch({ environmentId, input: {} });
    if (opened._tag === "Failure") throw new Error("Scratch project unavailable");
    return opened.value.id;
  }
  async function restore() {
    if (!ready || !config || !selected || !selection || !allowed(selected)) return;
    const signal = begin();
    if (!signal) return;
    setError(null);
    writingSession.current = session;
    let created: string | null = null;
    try {
      const id = await restoreBotBackup({
        config,
        archive,
        name: name.trim(),
        handle,
        selection,
        projectId,
        scratchId: await routineProject(selected),
        saveRoutine: async (input) => {
          const saved = await upsertRoutine({ environmentId: selected, input });
          if (saved._tag === "Failure") throw new Error("Routine save failed");
          return saved.value.task;
        },
        signal,
        onCreated: (id) => {
          created = id;
        },
      });
      signal.throwIfAborted();
      end();
      toastManager.add({
        type: "success",
        title: gt`Paused copy verified. Review it before turning it on.`,
      });
      openCopy(id);
    } catch (cause) {
      if (created) setPartial(created);
      else if (isMatterBotConflict(cause)) setConflict(true);
      else
        setError(
          gt`Couldn’t confirm the copy. Check this machine for a paused bot before you retry.`,
        );
      end();
    }
    bumpMatterBots();
  }
  return (
    <>
      <DialogHeader>
        <DialogTitle>
          {intent.mode === "duplicate" ? gt`Duplicate bot` : gt`Restore as a new bot`}
        </DialogTitle>
        <DialogDescription>{gt`The copy starts paused with no connections or tool grants. Review its instructions and memory before turning it on.`}</DialogDescription>
      </DialogHeader>
      <DialogPanel>
        <fieldset
          disabled={locked}
          data-mns-form=""
          className="flex min-w-0 flex-col gap-3 text-sm"
        >
          <div className="grid gap-1.5">
            <Label htmlFor="backup-name">{gt`Name`}</Label>
            <Input
              id="backup-name"
              maxLength={128}
              value={name}
              onChange={(e) => setName(e.currentTarget.value)}
            />
          </div>
          <div className="grid gap-1.5">
            <Label htmlFor="backup-handle">{gt`Handle`}</Label>
            <div className="min-w-0 space-y-1.5">
              <Input
                id="backup-handle"
                ref={handleRef}
                maxLength={64}
                value={handle}
                aria-invalid={!!handle && (!validHandle || conflict)}
                onChange={(e) => {
                  setHandle(e.currentTarget.value);
                  setConflict(false);
                }}
              />
              {(conflict || !validHandle) && (
                <p role="alert" className="text-xs text-destructive">
                  {conflict
                    ? gt`That handle is taken. Choose a different one.`
                    : gt`Use lowercase letters, numbers and single hyphens.`}
                </p>
              )}
            </div>
          </div>
          <div className="grid gap-1.5">
            <Label>{gt`Runs on`}</Label>
            <Select
              value={host?.environmentId ?? null}
              disabled={locked || !hosts.length}
              onValueChange={(id) => {
                if (!id || id === selected) return;
                setSelected(id);
                setModel(null);
                setProject(null);
                setConflict(false);
                setError(null);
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
          {host && needsProject && (
            <div className="grid gap-1.5">
              <Label>{gt`Project`}</Label>
              <Select
                value={project?.id ?? null}
                disabled={locked || !projects.length}
                onValueChange={(id) => {
                  setProject(id);
                  setModel(null);
                }}
              >
                <SelectTrigger size="sm" aria-label={gt`Project`}>
                  <SelectValue>{project?.title ?? gt`Choose a project`}</SelectValue>
                </SelectTrigger>
                <SelectPopup alignItemWithTrigger={false}>
                  {projects.map((p) => (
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
              <Label>{gt`Model`}</Label>
              <MatterBotModelField
                environmentId={host.environmentId}
                projectId={projectId}
                value={selection}
                onChange={setModel}
                disabled={locked}
              />
            </div>
          )}
          <div className="grid gap-1.5">
            <Label>{gt`Content`}</Label>
            <div className="min-w-0 space-y-1.5 sm:ps-3">
              <span>{gt`Memory files (${{ files: archive.memory.length }}), artifacts (${{ artifacts: archive.artifacts.length }})`}</span>
              <details>
                <summary className="cursor-pointer text-muted-foreground">{gt`Review instructions`}</summary>
                <p className="my-1 max-h-32 overflow-y-auto whitespace-pre-wrap break-words text-xs">
                  {archive.profile.rolePrompt}
                </p>
              </details>
            </div>
          </div>
        </fieldset>
        {partial ? (
          <p
            role="alert"
            className="mt-3 text-sm text-destructive"
          >{gt`The new bot may be incomplete. Keep it paused and check its memory and artifacts.`}</p>
        ) : (
          <p role="status" className="mt-3 text-sm text-muted-foreground">
            {error ??
              (!host
                ? gt`Connect to a machine to create a bot.`
                : !destinationValid
                  ? gt`Read-only`
                  : needsProject && !projects.length
                    ? gt`Add a project on this machine or choose another machine.`
                    : !available
                      ? gt`Choose an available model or connect a provider in Settings.`
                      : null)}
          </p>
        )}
      </DialogPanel>
      <DialogFooter>
        <Button type="button" variant="outline" disabled={busy} onClick={close}>
          {partial ? gt`Close` : gt`Cancel`}
        </Button>
        {partial ? (
          <Button
            type="button"
            disabled={!destinationValid}
            onClick={() => openCopy(partial)}
          >{gt`Open bot Settings`}</Button>
        ) : (
          <Button type="button" disabled={!ready} onClick={() => void restore()}>
            {busy ? gt`Copying and verifying…` : gt`Create paused copy`}
          </Button>
        )}
      </DialogFooter>
    </>
  );
}
