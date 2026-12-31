import type { EnvironmentId, ThreadId } from "@t3tools/contracts/baseSchemas";
import {
  MATTER_LINKED_CHATS_PATH,
  MatterLinkedChats,
} from "@t3tools/contracts/matterChatArtifacts";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import { type M, msg } from "gt-i18n";

const WAIT_MS = "1500 millis";
const decode = Schema.decodeUnknownOption(MatterLinkedChats);

/**
 * The line a delete confirmation adds when links shared from these chats will end. Says nothing
 * when a host is too old, unreachable or slow to answer, so the confirmation never waits on it.
 */
export async function linkedChatsWarning(
  threads: ReadonlyArray<{ readonly environmentId: EnvironmentId; readonly id: ThreadId }>,
  read: (environmentId: EnvironmentId, path: string) => Promise<unknown>,
  m: M,
): Promise<string | null> {
  const hosts = [...new Set(threads.map((thread) => thread.environmentId))];
  const ends = await Effect.runPromise(
    Effect.forEach(
      hosts,
      (host) =>
        Effect.promise(() => read(host, MATTER_LINKED_CHATS_PATH)).pipe(
          Effect.timeout(WAIT_MS),
          Effect.map((answer) => {
            const linked = Option.getOrNull(decode(answer))?.threadIds ?? [];
            return threads.some(
              (thread) => thread.environmentId === host && linked.includes(thread.id),
            );
          }),
          Effect.catchCause(() => Effect.succeed(false)),
        ),
      { concurrency: "unbounded" },
    ),
  );
  if (!ends.includes(true)) return null;
  return threads.length === 1
    ? m(msg("Links you shared from this thread will stop working."))
    : m(msg("Links you shared from these threads will stop working."));
}
