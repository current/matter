import {
  createBotTransfer,
  canMoveBot,
  routineOmission,
  type TransferCheckpoint,
  type TransferStep,
} from "@t3tools/client-runtime/matter/bot-transfer";
import { AuthAccessWriteScope } from "@t3tools/contracts/auth";
import type { ProjectId } from "@t3tools/contracts/baseSchemas";
import type { MatterDesktopFile, MatterBotWithActivity } from "@t3tools/contracts/matterNativeBots";
import type { ScheduledTask, ScheduledTaskUpsertInput } from "@t3tools/contracts/scheduledTask";
import type { TransferDocuments } from "@t3tools/shared/matterBotTransferDocuments";
import * as Equal from "effect/Equal";

import { isAppActive } from "../../../../lib/appState";
import { appAtomRegistry } from "../../../../state/atom-registry";
import { readEnvironmentScope } from "../../../../state/session";
import { serverEnvironment } from "../../../../state/server";
import { transferAdapters, verifyMoveHost, type MoveHost } from "../api/matterBotTransfer";
import {
  hasMoveConnection,
  placementCurrent,
  type MoveConnection,
  type Placement,
} from "./botMoveHost";
import { forgetMove, saveMove } from "./botMoveRecovery";

const transfer = createBotTransfer<MoveHost>(transferAdapters);

export const moveTasks = (id: MoveConnection["id"]) =>
  serverEnvironment.scheduledTasksLive({ environmentId: id, input: {} });

function tasks(host: MoveHost, owner?: string) {
  const current = appAtomRegistry.get(moveTasks(host.environmentId));
  if (current._tag !== "Success" || current.waiting || !host.current())
    throw new Error("Routines unavailable");
  return owner ? current.value.tasks.filter((t) => t.botId === owner) : current.value.tasks;
}

export function moveHosts(
  source: MoveConnection,
  destination: MoveConnection,
  signal: AbortSignal,
  focused: () => boolean,
  placement?: Placement,
  documents = false,
) {
  const current = () =>
    !signal.aborted &&
    isAppActive() &&
    focused() &&
    source.id !== destination.id &&
    source.baseUrl !== destination.baseUrl &&
    hasMoveConnection(source) &&
    hasMoveConnection(destination) &&
    (!documents ||
      (readEnvironmentScope(source.id, AuthAccessWriteScope) &&
        readEnvironmentScope(destination.id, AuthAccessWriteScope))) &&
    (!placement || placementCurrent(destination.id, placement));
  const host = (c: MoveConnection): MoveHost => ({
    environmentId: c.id,
    baseUrl: c.baseUrl,
    signal,
    current,
  });
  return { from: host(source), to: host(destination) };
}

type Hosts = ReturnType<typeof moveHosts>;

export type MoveChoices = {
  placement: Placement;
  handle: string;
  history: boolean;
  documents: TransferDocuments;
  resume: TransferCheckpoint | null;
};

export async function prepareMove(
  { from, to }: Hosts,
  bot: MatterBotWithActivity,
  choices: MoveChoices,
  selected: readonly MatterDesktopFile[],
) {
  await Promise.all([verifyMoveHost(from), verifyMoveHost(to)]);
  const [current, roster, inventory] = await Promise.all([
    transferAdapters.bots.get(from, bot.id, from.signal),
    transferAdapters.bots.list(to, to.signal),
    transfer.transferInventory(from, bot.id, from.signal),
  ]);
  if (!canMoveBot(current) || !Equal.equals(bot, current) || !from.current())
    throw new Error("Bot changed");
  if (roster.some((row) => row.handle === choices.handle && row.id !== choices.resume?.targetId))
    return null;
  if (
    choices.resume &&
    !roster.some((row) => row.id === choices.resume?.targetId && !row.enabled && canMoveBot(row))
  )
    throw new Error("Copy unavailable");
  const routines = tasks(from, bot.id);
  tasks(to);
  if (routines.some((t) => t.lastRunStatus === "running")) throw new Error("Routine active");
  // Without a project they go to the destination's Scratch project, opened as the move starts.
  const portable = routines.filter((t) => !routineOmission(t, current, true, inventory.artifacts));
  if (
    portable.length &&
    !appAtomRegistry.get(serverEnvironment.upsertScheduledTask.permissionAtom(to.environmentId))
  )
    throw new Error("Cannot copy routines");
  const versions = inventory.artifacts.reduce((n, file) => n + file.version, 0);
  const protectedCount = inventory.artifacts.filter((item) => item.botReadOnly).length;
  if (protectedCount && !choices.resume)
    await transfer.checkProtectionSupport(to, to.signal, roster);
  const documents = [...choices.documents];
  if (!choices.resume && selected.length) {
    const list = await transferAdapters.documents.listMoveDocuments(from, bot.id, from.signal);
    for (const file of selected) {
      if (!list.files.some((current) => Equal.equals(current, file)))
        throw new Error("Document changed");
      documents.push(await transferAdapters.documents.selectDocument(from, bot.id, file));
    }
  }
  return {
    bot: current,
    inventory,
    choices: { ...choices, documents },
    routines,
    portable,
    versions,
    protectedCount,
  };
}

export type MovePlan = NonNullable<Awaited<ReturnType<typeof prepareMove>>>;

export type MoveProgress = { step: TransferStep; verified?: number; total?: number };

export async function runMove(
  { from, to }: Hosts,
  plan: MovePlan,
  options: {
    progress: (progress: MoveProgress) => void;
    staged: (id: string) => void;
    openScratch: () => Promise<ProjectId>;
    upsert: (task: ScheduledTaskUpsertInput) => Promise<ScheduledTask>;
  },
) {
  const { bot, choices, inventory, portable, routines } = plan;
  const { projectId, selection } = choices.placement;
  const source = { environmentId: from.environmentId, botId: bot.id };
  await Promise.all([verifyMoveHost(from), verifyMoveHost(to)]);
  const scratchId =
    choices.placement.scratchId ??
    (projectId === null && portable.length ? await options.openScratch() : null);
  const id = await transfer.moveMatterBot({
    source: { id: from.environmentId, config: from },
    destination: { id: to.environmentId, config: to },
    signal: from.signal,
    creationSource: "mobile",
    bot,
    projectId,
    scratchId,
    selection,
    handle: choices.handle,
    includeHistory: choices.history,
    reviewed: inventory,
    routines,
    documents: choices.documents,
    ...(choices.resume ? { resume: choices.resume } : {}),
    onStaged: options.staged,
    onCheckpoint: (checkpoint) => saveMove(source, checkpoint),
    readRoutines: () => tasks(from, bot.id),
    readDestinationRoutines: () => tasks(to),
    onStep: (step) => options.progress({ step }),
    onRevision: (verified, total) => options.progress({ step: "artifacts", verified, total }),
    onDocument: (verified, total) => options.progress({ step: "documents", verified, total }),
    async saveRoutine(input) {
      if (
        !to.current() ||
        !appAtomRegistry.get(serverEnvironment.upsertScheduledTask.permissionAtom(to.environmentId))
      )
        throw new Error("Cannot copy routine");
      const saved = await options.upsert(input);
      if (!to.current()) throw new Error("Move interrupted");
      return saved;
    },
  });
  if (!to.current()) throw new Error("Move interrupted");
  await forgetMove(source);
  return id;
}
