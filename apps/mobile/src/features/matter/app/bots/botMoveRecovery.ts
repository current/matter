import { TransferCheckpoint } from "@t3tools/client-runtime/matter/bot-transfer";
import { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import { matterBotMainThreadId } from "@t3tools/contracts/matterNativeBots";
import * as Schema from "effect/Schema";

import { writeFileAtomically } from "../../../../lib/atomic-file";

type Owner = { environmentId: EnvironmentId; botId: string };
const Bookmark = Schema.Struct({
  source: EnvironmentId,
  botId: Schema.String,
  checkpoint: TransferCheckpoint,
});
const parseBookmark = Schema.decodeUnknownSync(Schema.fromJsonString(Bookmark));

async function moveFile(owner: Owner) {
  const { Directory, File, Paths } = await import("expo-file-system");
  const directory = new Directory(Paths.document, "matter-bot-moves");
  directory.create({ idempotent: true, intermediates: true });
  return new File(
    directory,
    encodeURIComponent(JSON.stringify([owner.environmentId, owner.botId])) + ".json",
  );
}

export function decodeMove(owner: Owner, raw: string) {
  const { source, botId, checkpoint } = parseBookmark(raw);
  if (
    source !== owner.environmentId ||
    botId !== owner.botId ||
    checkpoint.destinationId === source ||
    checkpoint.targetId === botId ||
    checkpoint.threadId !== matterBotMainThreadId(checkpoint.targetId)
  ) {
    throw new Error("Unexpected transfer checkpoint");
  }
  return checkpoint;
}

const inProgress = new Map<string, Promise<unknown>>();
const keyOf = (owner: Owner) => JSON.stringify([owner.environmentId, owner.botId]);

// A backgrounded sheet can remount before its last checkpoint reaches disk.
export async function exclusiveMove<A>(owner: Owner, work: () => Promise<A>) {
  const key = keyOf(owner);
  if (inProgress.has(key)) throw new Error("Move already in progress");
  const pending = Promise.resolve().then(work);
  inProgress.set(key, pending);
  try {
    return await pending;
  } finally {
    inProgress.delete(key);
  }
}

export async function readMove(owner: Owner) {
  await inProgress.get(keyOf(owner))?.catch(() => undefined);
  const file = await moveFile(owner);
  return file.exists ? decodeMove(owner, await file.text()) : null;
}

export async function saveMove(owner: Owner, checkpoint: TransferCheckpoint) {
  const raw = JSON.stringify({ source: owner.environmentId, botId: owner.botId, checkpoint });
  decodeMove(owner, raw);
  await writeFileAtomically(await moveFile(owner), raw);
}

export async function forgetMove(owner: Owner) {
  const file = await moveFile(owner);
  if (file.exists) file.delete();
}
