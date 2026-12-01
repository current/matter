import * as Schema from "effect/Schema";

import { ThreadId } from "./baseSchemas.ts";

/**
 * Matter thread recaps: a short, cached summary of a thread for picking it back up later or
 * handing it off. Generated only on request, cached per thread and latest turn item.
 */

export const MATTER_RECAP_GOAL_MAX_LENGTH = 300;
export const MATTER_RECAP_POINT_MAX_LENGTH = 240;
export const MATTER_RECAP_DONE_MAX_ITEMS = 5;
export const MATTER_RECAP_STATE_MAX_LENGTH = 480;

export const MatterThreadRecapContent = Schema.Struct({
  goal: Schema.String,
  done: Schema.Array(Schema.String),
  /** Where the thread stands now, including anything left open. */
  state: Schema.String,
  /** The obvious next step, or null when there isn't one. */
  next: Schema.NullOr(Schema.String),
});
export type MatterThreadRecapContent = typeof MatterThreadRecapContent.Type;

export const MatterThreadRecap = Schema.Struct({
  ...MatterThreadRecapContent.fields,
  threadId: ThreadId,
  /** The thread's latest turn item when the recap was made; a newer one makes it out of date. */
  lastItemId: Schema.String,
  generatedAt: Schema.String,
});
export type MatterThreadRecap = typeof MatterThreadRecap.Type;

export const MatterThreadRecapRequest = Schema.Struct({ threadId: ThreadId });
export type MatterThreadRecapRequest = typeof MatterThreadRecapRequest.Type;

export const MatterThreadRecapResponse = Schema.Struct({
  recap: Schema.NullOr(MatterThreadRecap),
  /** The recap covers the thread's latest item. */
  current: Schema.Boolean,
});
export type MatterThreadRecapResponse = typeof MatterThreadRecapResponse.Type;

/** Why a recap could not be made, as the route's `error` code. */
export const MatterThreadRecapErrorCode = Schema.Literals([
  "not_found",
  "nothing_to_recap",
  "no_account",
  "failed",
]);
export type MatterThreadRecapErrorCode = typeof MatterThreadRecapErrorCode.Type;
