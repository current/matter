import {
  MATTER_WATCH_MIN_INTERVAL_MS,
  type MatterRoutineGmailTrigger,
} from "@t3tools/contracts/matterRoutineTriggers";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import { renderWebhookPrompt } from "../../../scheduledTasks/webhookTemplate.ts";
import * as Gmail from "./MatterBotGmailService.ts";

const cursor = Schema.fromJsonString(
  Schema.Struct({
    after: Schema.Int,
    seen: Schema.Record(Schema.String, Schema.Int),
    pending: Schema.optionalKey(Schema.Record(Schema.String, Schema.Int)),
  }),
);
const decode = Schema.decodeUnknownOption(cursor);
const encode = Schema.encodeSync(cursor);
const MAX_PAGES = 10;
const BATCH_SIZE = 20;
const incomplete = "The Gmail check was incomplete. The next check will retry.";
export const gmailWatchAccessHint =
  "Give this bot read access to a Gmail account connected on its machine. Chat-only connections cannot check mail on a schedule.";

export const gmailBaseline = (savedAt: string) => encode({ after: Date.parse(savedAt), seen: {} });

type Arrivals = ReadonlyArray<readonly [string, number]>;
type GmailCheck = { error: string } | { value: string; arrivals: Arrivals };

// Keep overflow in the same checkpoint as the dispatch receipt. A rejected
// dispatch rolls back the batch and its remainder together.
function nextBatch(after: number, seen: Record<string, number>, threads: Arrivals): GmailCheck {
  const arrivals = threads.slice(0, BATCH_SIZE);
  const pending = threads.slice(BATCH_SIZE);
  return {
    arrivals,
    value: encode({ after, seen, ...(pending.length && { pending: Object.fromEntries(pending) }) }),
  };
}

export function renderGmailPrompt(
  prompt: string,
  email: string,
  arrivals: Arrivals,
  frameId: string,
) {
  const bodyText = JSON.stringify({
    email,
    threadCount: arrivals.length,
    threads: arrivals.map(([threadId, at]) => ({
      threadId,
      timestamp: DateTime.formatIso(DateTime.makeUnsafe(at)),
    })),
  });
  const data = renderWebhookPrompt(
    `Gmail inbox arrivals (up to ${BATCH_SIZE} threads shown)\n{{body}}`,
    { method: "GET", path: "", query: "", headers: {}, bodyText },
    frameId,
  );
  return `${prompt}\n\n${data.prompt}`;
}

export const makeGmailWatch = Effect.gen(function* () {
  const gmail = Option.getOrUndefined(yield* Effect.serviceOption(Gmail.MatterBotGmailService));
  const granted = Effect.fn("MatterRoutineGmail.granted")(function* (botId: string, email: string) {
    if (!gmail) return false;
    return yield* gmail.accounts(botId, "watch").pipe(
      Effect.map(({ accounts }) => accounts.some((account) => account.email === email)),
      Effect.orElseSucceed(() => false),
    );
  });

  const check = Effect.fn("MatterRoutineGmail.check")(
    function* (
      botId: string,
      { email, query: filter }: MatterRoutineGmailTrigger,
      previous: string | null,
      now: number,
      current: Effect.Effect<boolean>,
    ): Effect.fn.Return<GmailCheck> {
      if (!gmail || !(yield* granted(botId, email))) return { error: gmailWatchAccessHint };
      const saved = decode(previous);
      if (Option.isNone(saved))
        return { error: "Save this inbox watch again to start checking Gmail." };
      const { after, seen, pending } = saved.value;
      if (now <= after) return { value: encode(saved.value), arrivals: [] };
      if (pending) return nextBatch(after, seen, Object.entries(pending));
      // Gmail bounds are whole seconds. Freeze the upper bound across pages and trim both edges locally.
      const bounds = `in:inbox -from:me after:${Math.floor(after / 1000) - 1} before:${Math.floor(now / 1000) + 1}`;
      const query = filter ? `${bounds} ${filter}` : bounds;
      const arrivals = new Map<string, number>();
      let offset = 0;
      for (let page = 0; ; page++) {
        if (page === MAX_PAGES) return { error: incomplete };
        if (!(yield* current)) return { error: "The inbox watch changed during the check." };
        const result = yield* gmail
          .search(botId, { email, query, offset }, "watch")
          .pipe(Effect.result);
        if (result._tag === "Failure") {
          switch (result.failure.reason) {
            case "forbidden":
            case "disabled":
            case "not_found":
              return { error: gmailWatchAccessHint };
            case "sign_in":
              return {
                error: "Reconnect Gmail on the machine that runs this bot.",
              };
            default:
              return { error: "Could not check Gmail. The next check will retry." };
          }
        }
        const { results, nextOffset, email: searched } = result.success;
        if (searched !== email || (offset > 0 && results.length === 0))
          return { error: incomplete };
        for (const { threadId, timestamp } of results) {
          const at = Date.parse(timestamp);
          if (!Number.isFinite(at)) return { error: incomplete };
          if (at > now || at <= Math.max(after, seen[threadId] ?? 0, arrivals.get(threadId) ?? 0))
            continue;
          arrivals.set(threadId, at);
        }
        if (nextOffset === null) break;
        if (!results.length || nextOffset !== offset + results.length) return { error: incomplete };
        offset = nextOffset;
      }

      if (!(yield* granted(botId, email))) return { error: gmailWatchAccessHint };
      // Overlap one minimum interval for late indexing. Read flags, labels and subject edits
      // never start a turn, but a newer reply in a thread we have already seen does.
      const cutoff = Math.max(after, now - MATTER_WATCH_MIN_INTERVAL_MS);
      const recent = Object.fromEntries(
        [...Object.entries(seen), ...arrivals].filter(([, at]) => at > cutoff),
      );
      return nextBatch(cutoff, recent, [...arrivals]);
    },
    Effect.timeoutOrElse({
      duration: "60 seconds",
      orElse: () => Effect.succeed({ error: incomplete }),
    }),
  );

  return { granted, check };
});
