import * as Schema from "effect/Schema";

import { RunId, ThreadId } from "./baseSchemas.ts";

/**
 * Matter Tier 2 live status narration: ultra-lightweight wire payloads carrying only the
 * current-run intent phrase (`{ threadId, runId, phrase, updatedAt }`), cleared when the run ends.
 */

export const MATTER_LIVE_STATUS_PATH = "/api/mattr/live-status";
export const MATTER_LIVE_STATUS_EVENTS_PATH = "/api/mattr/live-status/events";

export const MatterLiveStatusEntry = Schema.Struct({
  threadId: ThreadId,
  runId: RunId,
  phrase: Schema.String,
  updatedAt: Schema.String,
});
export type MatterLiveStatusEntry = typeof MatterLiveStatusEntry.Type;

export const MatterLiveStatusSnapshot = Schema.Struct({
  entries: Schema.Array(MatterLiveStatusEntry),
});
export type MatterLiveStatusSnapshot = typeof MatterLiveStatusSnapshot.Type;

export const MatterLiveStatusEvent = Schema.Union([
  Schema.Struct({
    type: Schema.Literal("upsert"),
    entry: MatterLiveStatusEntry,
  }),
  Schema.Struct({
    type: Schema.Literal("clear"),
    threadId: ThreadId,
  }),
]);
export type MatterLiveStatusEvent = typeof MatterLiveStatusEvent.Type;
