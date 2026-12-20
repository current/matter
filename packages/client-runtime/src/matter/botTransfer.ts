import {
  EnvironmentId,
  isMatterBotFreshSeedContent,
  MATTER_BOT_MAX_ARTIFACTS,
  MATTER_BOT_MAX_ARTIFACT_VERSIONS,
  type MatterBot,
  type MatterBotArtifact,
  type MatterBotArtifactCreateRequest,
  type MatterBotArtifactDetail,
  MatterBotComputerState,
  type MatterBotCreateRequest,
  type MatterBotMemoryFile,
  type MatterBotMemoryWriteRequest,
  type MatterBotScratchpadCreateRequest,
  type MatterBotScratchpadItem,
  type MatterBotUpdateRequest,
  type MatterBotWithActivity,
  ModelSelection,
  ProjectId,
  type ScheduledTask,
  ScheduledTaskId,
  type ScheduledTaskUpsertInput,
  ThreadId,
} from "@t3tools/contracts";
import {
  type createTransferDocuments,
  TransferDocuments,
} from "@t3tools/shared/matterBotTransferDocuments";
import * as Equal from "effect/Equal";
import * as Schema from "effect/Schema";

type NamedComputer = { readonly label: string; readonly environmentId: EnvironmentId };

export function transferComputer(
  item: NamedComputer,
  machines: readonly NamedComputer[],
  local?: string,
) {
  const others = machines.filter(
    (m) => m.environmentId !== item.environmentId && m.label === item.label,
  );
  if (!others.length) return { label: item.label, suffix: null };
  const id = item.environmentId;
  const short = id.slice(0, 8);
  const suffix = local ?? (others.some((m) => m.environmentId.slice(0, 8) === short) ? id : short);
  return { label: item.label + " · " + suffix, suffix };
}

export interface TransferAdapters<C> {
  readonly bots: {
    list(config: C, signal?: AbortSignal): Promise<readonly MatterBotWithActivity[]>;
    get(config: C, id: string, signal?: AbortSignal): Promise<MatterBotWithActivity>;
    create(config: C, input: MatterBotCreateRequest): Promise<MatterBot>;
    update(config: C, id: string, patch: MatterBotUpdateRequest): Promise<MatterBot>;
    memoryFiles(config: C, id: string): Promise<readonly MatterBotMemoryFile[]>;
    readMemory(
      config: C,
      id: string,
      file: string,
    ): Promise<{ file: MatterBotMemoryFile; content: string }>;
    writeMemory(
      config: C,
      id: string,
      input: MatterBotMemoryWriteRequest,
    ): Promise<MatterBotMemoryFile>;
  };
  readonly artifacts: {
    library(
      config: C,
      botId: string,
      signal: AbortSignal,
    ): Promise<{
      artifacts: readonly MatterBotArtifact[];
      canProtect: boolean;
    } | null>;
    read(
      config: C,
      botId: string,
      id: string,
      signal: AbortSignal,
      version?: number,
    ): Promise<MatterBotArtifactDetail>;
    create(
      config: C,
      botId: string,
      draft: MatterBotArtifactCreateRequest & { readonly botReadOnly?: boolean },
    ): Promise<MatterBotArtifactDetail>;
    update(
      config: C,
      botId: string,
      current: MatterBotArtifact,
      draft: Pick<MatterBotArtifactDetail, "title" | "content">,
      expectedAccessVersion?: number,
    ): Promise<MatterBotArtifactDetail>;
  };
  readonly computer: (config: C, id: string, signal: AbortSignal) => Promise<unknown>;
  readonly documents: Pick<
    ReturnType<typeof createTransferDocuments<C>>,
    "checkMoveDocuments" | "transferDocuments"
  >;
  readonly scratchpad?: {
    list(
      config: C,
      botId: string,
      status: "open",
      signal: AbortSignal,
    ): Promise<readonly MatterBotScratchpadItem[]>;
    add(
      config: C,
      botId: string,
      input: MatterBotScratchpadCreateRequest,
    ): Promise<MatterBotScratchpadItem>;
  };
}

type Computer<C> = { id: EnvironmentId; config: C };
type Inventory = {
  files: readonly MatterBotMemoryFile[];
  artifacts: readonly MatterBotArtifact[];
  canProtect: boolean;
};

function ensureActive(signal: AbortSignal) {
  if (signal.aborted) throw signal.reason ?? new Error("Transfer aborted");
}

const artifactMarker = /^Update Matter artifact ([a-zA-Z0-9-]+)\./;

function hasRoutineInputs({ matterInputs }: ScheduledTask) {
  return !!matterInputs && (matterInputs.invalid === true || matterInputs.files.length > 0);
}

export function routineOmission(
  task: ScheduledTask,
  bot: MatterBot,
  hasProject: boolean,
  artifacts: readonly MatterBotArtifact[] | undefined,
) {
  if (hasRoutineInputs(task)) return "inputs";
  if (task.botId !== bot.id || !bot.mainThreadId || task.threadId !== bot.mainThreadId)
    return "chat";
  if (bot.projectId !== null && bot.projectId !== task.projectId) return "project";
  if (task.blockedByPolicy) return "policy";
  if (task.matterTrigger) return task.matterTrigger.type;
  if (task.schedule.type === "webhook" || task.schedule.type === "once") return task.schedule.type;
  if (task.schedule.type === "interval" && task.schedule.everyMs < 60000) return "interval";
  const artifact = artifactMarker.exec(task.prompt)?.[1];
  if (artifact && artifacts && !artifacts.some((item) => item.id === artifact)) return "artifact";
  return hasProject ? null : "workspace";
}

function portableRoutines(
  tasks: readonly ScheduledTask[],
  bot: MatterBot,
  artifacts?: readonly MatterBotArtifact[],
) {
  return tasks.filter((task) => routineOmission(task, bot, true, artifacts) === null);
}

export function canMoveBot(bot: MatterBotWithActivity) {
  return (
    !bot.archivedAt &&
    !bot.signInSite &&
    (bot.enabled ? bot.activity === "idle" : bot.activity === "offline")
  );
}

export class ComputerMoveError extends Schema.TaggedError<ComputerMoveError>()(
  "ComputerMoveError",
  {
    reason: Schema.Literals(["apps", "control", "unavailable"]),
  },
) {}

const isComputerState = Schema.is(MatterBotComputerState);

// Only bindings and revision checks belong in local recovery storage. Re-read all private
// content from the original computer, even when the last write may have succeeded.
export const TransferCheckpoint = Schema.Struct({
  destinationId: EnvironmentId,
  targetId: Schema.String,
  threadId: ThreadId,
  handle: Schema.String,
  projectId: Schema.NullOr(ProjectId),
  selection: ModelSelection,
  memory: Schema.Array(Schema.Struct({ path: Schema.String, sha256: Schema.String })),
  documents: Schema.optionalKey(TransferDocuments),
  history: Schema.optionalKey(
    Schema.Array(Schema.Struct({ id: Schema.String, version: Schema.Number })),
  ),
  access: Schema.optionalKey(
    Schema.Array(
      Schema.Struct({
        id: Schema.String,
        version: Schema.Number,
        botReadOnly: Schema.Boolean,
        botAccessVersion: Schema.Int,
      }),
    ),
  ),
  artifacts: Schema.Array(Schema.Struct({ sourceId: Schema.String, copyId: Schema.String })),
});
export type TransferCheckpoint = typeof TransferCheckpoint.Type;

function check(valid: boolean): asserts valid {
  if (!valid) throw new Error("Transfer verification failed");
}

function sameFiles(
  a: readonly MatterBotMemoryFile[],
  b: readonly MatterBotMemoryFile[],
  untouchedDestinationSeeds?: ReadonlyMap<string, string>,
) {
  const expected = new Map(a.map((file) => [file.path, file.sha256]));
  if (untouchedDestinationSeeds) {
    for (const [path, sha256] of untouchedDestinationSeeds) {
      if (!expected.has(path)) expected.set(path, sha256);
    }
  }
  return expected.size === b.length && b.every((file) => expected.get(file.path) === file.sha256);
}

function scratchpadKey(item: Pick<MatterBotScratchpadItem, "title" | "notes">) {
  return JSON.stringify([item.title, item.notes]);
}

function sameScratchpad(
  expected: readonly Pick<MatterBotScratchpadItem, "title" | "notes">[],
  actual: readonly Pick<MatterBotScratchpadItem, "title" | "notes">[],
) {
  if (expected.length !== actual.length) return false;
  const counts = new Map<string, number>();
  for (const item of expected) {
    const key = scratchpadKey(item);
    counts.set(key, (counts.get(key) ?? 0) + 1);
  }
  for (const item of actual) {
    const key = scratchpadKey(item);
    const next = (counts.get(key) ?? 0) - 1;
    if (next < 0) return false;
    counts.set(key, next);
  }
  return true;
}

function sameAccess(a: MatterBotArtifact, b: MatterBotArtifact) {
  return a.botReadOnly === b.botReadOnly && a.botAccessVersion === b.botAccessVersion;
}

function validAccess({ botReadOnly, botAccessVersion }: MatterBotArtifact, canProtect: boolean) {
  if (botReadOnly === undefined && botAccessVersion === undefined) return !canProtect;
  return (
    typeof botReadOnly === "boolean" &&
    botAccessVersion !== undefined &&
    Number.isSafeInteger(botAccessVersion) &&
    botAccessVersion >= 0
  );
}

export function sameArtifactRevision(a: MatterBotArtifact, b: MatterBotArtifact) {
  return (
    a.id === b.id &&
    a.botId === b.botId &&
    a.version === b.version &&
    a.kind === b.kind &&
    a.title === b.title &&
    a.createdAt === b.createdAt &&
    a.updatedAt === b.updatedAt &&
    sameAccess(a, b)
  );
}

// A new copy starts at access revision zero, even when the original has been toggled.
export function hasInitialAccess(copy: MatterBotArtifact, readOnly: boolean, canProtect: boolean) {
  if (!canProtect && !readOnly && copy.botReadOnly === undefined)
    return copy.botAccessVersion === undefined;
  return copy.botReadOnly === readOnly && copy.botAccessVersion === 0;
}

export function sameArtifactCopies(
  stored: Inventory,
  copies: ReadonlyMap<string, MatterBotArtifact>,
) {
  return (
    stored.artifacts.length === copies.size &&
    stored.artifacts.every((item) => {
      const saved = copies.get(item.id);
      return (
        !!saved && (!saved.botReadOnly || stored.canProtect) && sameArtifactRevision(saved, item)
      );
    })
  );
}

function sameInventory(a: Inventory, b: Inventory) {
  return sameFiles(a.files, b.files) && Equal.equals(a.artifacts, b.artifacts);
}

function verifyRoutine(saved: ScheduledTask, input: ScheduledTaskUpsertInput) {
  check(
    saved.id === input.id &&
      saved.enabled === false &&
      !saved.matterTrigger &&
      !hasRoutineInputs(saved) &&
      saved.lastRunStatus === "never" &&
      saved.botId === input.botId &&
      saved.threadId === input.threadId &&
      saved.projectId === input.projectId &&
      saved.title === input.title &&
      saved.prompt === input.prompt &&
      Equal.equals(saved.schedule, input.schedule) &&
      saved.runtimeMode === "approval-required" &&
      saved.interactionMode === "default" &&
      (input.inChat === undefined ? saved.inChat !== true : saved.inChat === input.inChat) &&
      (input.threadMode === undefined || saved.threadMode === input.threadMode) &&
      (input.sendMode === undefined || saved.sendMode === input.sendMode) &&
      Equal.equals(saved.modelSelection, input.modelSelection),
  );
}

export type TransferStep =
  | "profile"
  | "memory"
  | "artifacts"
  | "documents"
  | "routines"
  | "verify"
  | "pause";

export function createBotTransfer<C extends { readonly baseUrl: string }>({
  bots,
  artifacts: artifactApi,
  computer,
  documents: { checkMoveDocuments, transferDocuments },
  scratchpad: scratchpadApi,
}: TransferAdapters<C>) {
  async function checkSourceComputer(config: C, bot: MatterBot, signal: AbortSignal) {
    // Paused bots cannot open Computer or read its status, including after a lost pause reply.
    if (!bot.enabled || !bot.grants.browser) return;
    ensureActive(signal);
    const state = await computer(config, bot.id, signal).catch(() => null);
    ensureActive(signal);
    if (!isComputerState(state)) throw new ComputerMoveError({ reason: "unavailable" });
    // Browser connectivity (awake) is independent of the Linux apps display.
    if (state.appsOpen) throw new ComputerMoveError({ reason: "apps" });
    if (state.controller !== "bot" || state.site !== null)
      throw new ComputerMoveError({ reason: "control" });
    if (bot.grants.desktopApps && state.mode !== "browser" && state.appsOpen === undefined)
      throw new ComputerMoveError({ reason: "unavailable" });
  }

  async function checkProtectionSupport(
    config: C,
    signal: AbortSignal,
    active?: readonly MatterBot[],
  ) {
    // The capability is advertised per library. An empty host can only be checked after staging.
    ensureActive(signal);
    const [example] = active ?? (await bots.list(config, signal));
    ensureActive(signal);
    if (example)
      check((await artifactApi.library(config, example.id, signal))?.canProtect === true);
    ensureActive(signal);
  }

  async function library(config: C, id: string, signal: AbortSignal) {
    const result = await artifactApi.library(config, id, signal);
    // A missing route or an older host returning the bot itself cannot prove an empty library.
    check(result !== null);
    const { artifacts: items, canProtect } = result;
    check(
      items.length <= MATTER_BOT_MAX_ARTIFACTS &&
        new Set(items.map((item) => item.id)).size === items.length &&
        items.every(
          (item) =>
            item.botId === id &&
            !!item.id &&
            validAccess(item, canProtect) &&
            Number.isSafeInteger(item.version) &&
            item.version > 0 &&
            item.version <= MATTER_BOT_MAX_ARTIFACT_VERSIONS,
        ),
    );
    return { artifacts: items, canProtect };
  }

  async function transferInventory(config: C, id: string, signal: AbortSignal) {
    ensureActive(signal);
    const [files, collection] = await Promise.all([
      bots.memoryFiles(config, id),
      library(config, id, signal),
    ]);
    ensureActive(signal);
    check(
      files.length > 0 &&
        files.every((file) => !!file.path && !!file.sha256) &&
        new Set(files.map((file) => file.path)).size === files.length,
    );
    return { files, ...collection };
  }

  async function copyMemory(
    from: C,
    to: C,
    bot: MatterBot,
    target: MatterBot,
    files: Inventory["files"],
    initial: Inventory["files"],
    signal: AbortSignal,
    resume?: TransferCheckpoint,
  ): Promise<ReadonlyMap<string, string>> {
    const previous = new Map(initial.map((file) => [file.path, file.sha256]));
    const attempted = new Map(resume?.memory.map((file) => [file.path, file.sha256]));
    const paths = new Set(files.map((file) => file.path));
    check(!resume || resume.memory.every((file) => paths.has(file.path)));
    const untouchedDestinationSeeds = new Map<string, string>();
    for (const file of initial) {
      if (paths.has(file.path)) continue;
      // Legacy 2-file sources omit empty SQLite seed defaults like USER.md; allow only untouched empty defaults.
      ensureActive(signal);
      const { content } = await bots.readMemory(to, target.id, file.path);
      check(
        file.path === "USER.md" &&
          content === "" &&
          isMatterBotFreshSeedContent(file.path, content, bot),
      );
      untouchedDestinationSeeds.set(file.path, file.sha256);
    }
    for (const { path, sha256 } of files) {
      ensureActive(signal);
      const expectedSha256 = previous.get(path) ?? null;
      if (expectedSha256 === sha256) continue;
      if (expectedSha256 !== null && attempted.get(path) !== expectedSha256) {
        // Never overwrite a user's edits to a staged copy; accept only recognized untouched fresh seeds.
        const destContent = (await bots.readMemory(to, target.id, path)).content;
        check(isMatterBotFreshSeedContent(path, destContent, bot));
      }
      ensureActive(signal);
      const { file, content } = await bots.readMemory(from, bot.id, path);
      check(file.path === path && file.sha256 === sha256);
      ensureActive(signal);
      const result = await bots.writeMemory(to, target.id, {
        path,
        content,
        expectedSha256,
      });
      check(result.path === path && result.sha256 === sha256);
    }
    return untouchedDestinationSeeds;
  }

  // Keep only one revision in memory. A lost write response is recovered by verifying the
  // saved prefix against the original before asking the destination for the next version.
  async function copyArtifact(
    from: C,
    to: C,
    targetId: string,
    item: MatterBotArtifact,
    history: boolean,
    initial: MatterBotArtifact | undefined,
    canProtect: boolean,
    signal: AbortSignal,
    onCreated: (copyId: string) => Promise<void>,
    onRevision: () => void,
  ) {
    const versions = history ? item.version : 1;
    const readOnly = item.botReadOnly === true;
    let copy = initial;
    if (initial)
      check(
        initial.kind === item.kind &&
          initial.version <= versions &&
          hasInitialAccess(initial, readOnly, canProtect),
      );
    for (let version = 1; version <= versions; version++) {
      ensureActive(signal);
      const sourceVersion = history ? version : item.version;
      const original = await artifactApi.read(from, item.botId, item.id, signal, sourceVersion);
      check(
        original.botId === item.botId &&
          original.id === item.id &&
          original.version === sourceVersion &&
          original.kind === item.kind &&
          sameAccess(original, item) &&
          (sourceVersion !== item.version || sameArtifactRevision(original, item)) &&
          typeof original.title === "string" &&
          typeof original.content === "string",
      );
      ensureActive(signal);
      const { title, content, kind } = original;
      if (!copy) {
        check(version === 1);
        copy = await artifactApi.create(to, targetId, {
          title,
          kind,
          content,
          ...(readOnly ? { botReadOnly: true } : {}),
        });
        check(!!copy.id);
      } else if (version > copy.version) {
        const updated = await artifactApi.update(
          to,
          targetId,
          copy,
          { title, content },
          copy.botAccessVersion,
        );
        check(updated.id === copy.id);
        copy = updated;
      }
      ensureActive(signal);
      const { content: storedContent, ...saved } = await artifactApi.read(
        to,
        targetId,
        copy.id,
        signal,
        version,
      );
      check(
        saved.botId === targetId &&
          saved.id === copy.id &&
          saved.version === version &&
          storedContent === content &&
          saved.title === title &&
          saved.kind === kind &&
          hasInitialAccess(saved, readOnly, canProtect) &&
          (version < (initial?.version ?? 0) || sameArtifactRevision(copy, saved)),
      );
      if (version === copy.version) copy = saved;
      if (version === 1) await onCreated(copy.id);
      ensureActive(signal);
      onRevision();
    }
    check(!!copy);
    return copy;
  }

  // Never resume either side automatically. After an interrupted write the two hosts may
  // disagree about what committed, and credentials and grants must be reviewed on arrival.
  async function moveMatterBot({
    source,
    destination,
    bot,
    projectId,
    handle,
    selection,
    routines,
    scratchId,
    saveRoutine,
    onStaged,
    onCheckpoint,
    resume,
    reviewed,
    readRoutines,
    readDestinationRoutines,
    onStep,
    includeHistory = false,
    onRevision,
    documents = resume?.documents ?? [],
    onDocument,
    signal = new AbortController().signal,
    creationSource = "web",
  }: {
    signal?: AbortSignal;
    creationSource?: "web" | "mobile";
    source: Computer<C>;
    destination: Computer<C>;
    bot: MatterBotWithActivity;
    projectId: ProjectId | null;
    handle: string;
    selection: ModelSelection;
    routines: readonly ScheduledTask[];
    scratchId: ProjectId | null;
    saveRoutine: (input: ScheduledTaskUpsertInput) => Promise<void | ScheduledTask>;
    onStaged: (id: string) => void;
    onCheckpoint?: (checkpoint: TransferCheckpoint) => void | Promise<void>;
    resume?: TransferCheckpoint;
    reviewed?: Inventory;
    readRoutines?: () => readonly ScheduledTask[];
    readDestinationRoutines?: () => readonly ScheduledTask[];
    onStep?: (step: TransferStep) => void;
    includeHistory?: boolean;
    onRevision?: (copied: number, total: number) => void;
    documents?: TransferDocuments;
    onDocument?: (verified: number, total: number) => void;
  }) {
    const from = source.config;
    const to = destination.config;
    const step = (next: TransferStep) => {
      ensureActive(signal);
      onStep?.(next);
      ensureActive(signal);
    };
    const verifySource = async (expected = bot) => {
      ensureActive(signal);
      const current = await bots.get(from, bot.id, signal);
      check(canMoveBot(current) && Equal.equals(current, expected));
      await checkSourceComputer(from, current, signal);
      ensureActive(signal);
      check(
        !routines.some((task) => task.lastRunStatus === "running") &&
          (!readRoutines || Equal.equals(readRoutines(), routines)),
      );
    };
    check(
      source.id !== destination.id &&
        from.baseUrl !== to.baseUrl &&
        (bot.projectId === null || projectId !== null),
    );
    if (resume)
      check(
        resume.destinationId === destination.id &&
          resume.projectId === projectId &&
          resume.handle === handle &&
          Equal.equals(resume.selection, selection),
      );
    await verifySource();
    const inventory = await transferInventory(from, bot.id, signal);
    check(!reviewed || sameInventory(reviewed, inventory));
    const { files, artifacts } = inventory;
    const history = artifacts.map(({ id, version }) => ({ id, version }));
    const needsProtection = artifacts.some((item) => item.botReadOnly);
    const access = artifacts.flatMap(({ id, version, botReadOnly, botAccessVersion }) =>
      botReadOnly === undefined || botAccessVersion === undefined
        ? []
        : [{ id, version, botReadOnly, botAccessVersion }],
    );
    if (resume) {
      check(Equal.equals(documents, resume.documents ?? []));
      check(includeHistory === !!resume.history);
      if (resume.history) check(Equal.equals(resume.history, history));
      if (resume.access) check(Equal.equals(resume.access, access));
      else check(access.every((item) => !item.botReadOnly && item.botAccessVersion === 0));
    } else if (needsProtection) {
      await checkProtectionSupport(to, signal);
    }
    if (documents.length) {
      step("documents");
      await checkMoveDocuments(from, to, bot, documents);
      await verifySource();
    }
    const scheduleProject = projectId ?? scratchId;
    const scheduled = scheduleProject ? portableRoutines(routines, bot, artifacts) : [];
    const profile = {
      name: bot.name,
      handle,
      rolePrompt: bot.rolePrompt,
      ...(bot.description !== undefined ? { description: bot.description } : {}),
      ...(bot.replyMode !== undefined ? { replyMode: bot.replyMode } : {}),
      ...(bot.dailyCheckIns !== undefined ? { dailyCheckIns: bot.dailyCheckIns } : {}),
      avatar:
        bot.avatar.kind === "mascot"
          ? bot.avatar
          : ({ kind: "mascot", shape: 0, color: "blue" } as const),
      usageCap: bot.usageCap,
      projectId,
      enabled: false,
      providerInstanceId: selection.instanceId,
      model: selection.model,
      options: selection.options ?? [],
      grants: { delegate: false, createBots: false, browser: false, messageBots: false },
    };
    step("profile");
    const staged = resume && (await bots.get(to, resume.targetId, signal));
    if (resume) check(!!staged && !staged.enabled && canMoveBot(staged));
    const target = staged ?? (await bots.create(to, profile));
    check(
      !!target.id &&
        !!target.mainThreadId &&
        (!resume || (resume.targetId === target.id && resume.threadId === target.mainThreadId)),
    );
    const threadId = target.mainThreadId;
    const artifactIds = new Map(resume?.artifacts.map((item) => [item.sourceId, item.copyId]));
    const memory = files.map(({ path, sha256 }) => ({ path, sha256 }));
    const remember = () =>
      onCheckpoint?.({
        targetId: target.id,
        threadId,
        destinationId: destination.id,
        projectId,
        handle,
        selection,
        memory,
        ...(documents.length ? { documents } : {}),
        ...(includeHistory ? { history } : {}),
        ...(access.length ? { access } : {}),
        artifacts: Array.from(artifactIds, ([sourceId, copyId]) => ({ sourceId, copyId })),
      });
    if (!resume) {
      await remember();
      onStaged(target.id);
    }
    const verifyProfile = (copy: MatterBot) => {
      check(
        copy.enabled === false &&
          copy.id === target.id &&
          copy.mainThreadId === target.mainThreadId &&
          !copy.archivedAt &&
          copy.rolePrompt === bot.rolePrompt &&
          copy.name === bot.name &&
          copy.handle === handle &&
          (bot.description === undefined || copy.description === bot.description) &&
          (bot.replyMode === undefined || copy.replyMode === bot.replyMode) &&
          (bot.dailyCheckIns === undefined || copy.dailyCheckIns === bot.dailyCheckIns) &&
          Equal.equals(copy.avatar, profile.avatar) &&
          Equal.equals(copy.options, selection.options ?? []) &&
          copy.model === selection.model &&
          copy.providerInstanceId === selection.instanceId &&
          copy.projectId === projectId &&
          !Object.values(copy.grants).some(Boolean) &&
          copy.usageCap === bot.usageCap,
      );
    };
    verifyProfile(target);
    step("artifacts");
    const initial = await transferInventory(to, target.id, signal);
    check(!needsProtection || initial.canProtect);
    const initialById = new Map(initial.artifacts.map((item) => [item.id, item]));
    const known = new Set(artifactIds.values());
    const unmatched = initial.artifacts.filter((item) => !known.has(item.id));
    check(unmatched.every((item) => item.version === 1));
    // Writes are sequential, so only one artifact can have committed without its ID reaching us.
    check(
      unmatched.length <= (resume ? 1 : 0) &&
        initial.artifacts.length === artifactIds.size + unmatched.length,
    );
    ensureActive(signal);
    if (bot.voice && !target.voice) await bots.update(to, target.id, { voice: bot.voice });
    else check((target.voice ?? null) === (bot.voice ?? null));
    step("memory");
    const untouchedDestinationSeeds = await copyMemory(
      from,
      to,
      bot,
      target,
      files,
      initial.files,
      signal,
      resume,
    );
    if (resume) await remember();
    const sourceScratchpad = scratchpadApi
      ? await scratchpadApi.list(from, bot.id, "open", signal)
      : [];
    if (scratchpadApi && sourceScratchpad.length) {
      ensureActive(signal);
      const existingScratchpad = await scratchpadApi.list(to, target.id, "open", signal);
      const existingCounts = new Map<string, number>();
      for (const item of existingScratchpad) {
        const key = scratchpadKey(item);
        existingCounts.set(key, (existingCounts.get(key) ?? 0) + 1);
      }
      for (const item of sourceScratchpad) {
        const key = scratchpadKey(item);
        const have = existingCounts.get(key) ?? 0;
        if (have > 0) {
          existingCounts.set(key, have - 1);
          continue;
        }
        ensureActive(signal);
        await scratchpadApi.add(to, target.id, {
          title: item.title,
          ...(item.notes ? { notes: item.notes } : {}),
        });
      }
    }
    step("artifacts");
    const copied = new Map<string, MatterBotArtifact>();
    const total = artifacts.reduce((sum, item) => sum + (includeHistory ? item.version : 1), 0);
    let verified = 0;
    for (const item of artifacts) {
      const existing = artifactIds.get(item.id);
      const prior = existing ? initialById.get(existing) : unmatched.pop();
      check(!existing || !!prior);
      const copy = await copyArtifact(
        from,
        to,
        target.id,
        item,
        includeHistory,
        prior,
        initial.canProtect,
        signal,
        async (copyId) => {
          if (!existing) {
            artifactIds.set(item.id, copyId);
            await remember();
          }
        },
        () => {
          verified++;
          if (includeHistory) onRevision?.(verified, total);
        },
      );
      copied.set(copy.id, copy);
    }
    check(
      !unmatched.length &&
        copied.size === artifacts.length &&
        artifactIds.size === artifacts.length,
    );
    if (documents.length) {
      step("documents");
      await transferDocuments(from, to, bot.id, target.id, documents, "copy", onDocument);
    }
    step("routines");
    const planned = scheduled.map((task) => {
      check(
        !!scheduleProject &&
          (task.schedule.type === "fixed_time" || task.schedule.type === "interval"),
      );
      return {
        id: ScheduledTaskId.make(`scheduled-task:move:${target.id}:${task.id}`),
        title: task.title,
        prompt: task.prompt.replace(
          artifactMarker,
          (_, id: string) => `Update Matter artifact ${artifactIds.get(id)}.`,
        ),
        enabled: false,
        schedule: task.schedule,
        botId: target.id,
        threadId,
        projectId: scheduleProject,
        modelSelection: selection,
        workspaceStrategy: { type: "root" },
        runtimeMode: "approval-required",
        interactionMode: "default",
        creationSource,
        ...(task.inChat !== undefined ? { inChat: task.inChat } : {}),
        ...(task.threadMode !== undefined ? { threadMode: task.threadMode } : {}),
        ...(task.sendMode !== undefined ? { sendMode: task.sendMode } : {}),
      } satisfies ScheduledTaskUpsertInput;
    });
    const checkRoutines = (complete: boolean) => {
      const existing = new Map(readDestinationRoutines?.().map((task) => [task.id, task]));
      const bound = [...existing.values()].filter((task) => task.botId === target.id);
      check(!complete || !readDestinationRoutines || bound.length === planned.length);
      check(bound.every((saved) => planned.some((task) => task.id === saved.id)));
      for (const input of planned) {
        const saved = existing.get(input.id);
        if (saved) verifyRoutine(saved, input);
      }
      return existing;
    };
    const existing = checkRoutines(false);
    for (const input of planned) {
      if (existing.has(input.id)) continue;
      ensureActive(signal);
      const saved = await saveRoutine(input);
      if (saved) verifyRoutine(saved, input);
    }
    step("verify");
    const verifyTransfer = async () => {
      ensureActive(signal);
      if (documents.length)
        await transferDocuments(from, to, bot.id, target.id, documents, "verify", onDocument);
      ensureActive(signal);
      const [copy, stored, latest, copiedScratchpad] = await Promise.all([
        bots.get(to, target.id, signal),
        transferInventory(to, target.id, signal),
        transferInventory(from, bot.id, signal),
        scratchpadApi && sourceScratchpad.length
          ? scratchpadApi.list(to, target.id, "open", signal)
          : Promise.resolve(null),
      ]);
      verifyProfile(copy);
      checkRoutines(true);
      check(
        canMoveBot(copy) &&
          (copy.voice ?? null) === (bot.voice ?? null) &&
          sameFiles(files, stored.files, untouchedDestinationSeeds) &&
          sameInventory(inventory, latest) &&
          sameArtifactCopies(stored, copied) &&
          (copiedScratchpad === null || sameScratchpad(sourceScratchpad, copiedScratchpad)),
      );
    };
    await verifyTransfer();
    await verifySource();
    if (bot.enabled) {
      step("pause");
      await bots.update(from, bot.id, { enabled: false });
      await verifyTransfer();
      await verifySource({ ...bot, enabled: false, activity: "offline" });
    }
    ensureActive(signal);
    return target.id;
  }

  return { transferInventory, checkProtectionSupport, moveMatterBot };
}
