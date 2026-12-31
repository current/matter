import * as Schema from "effect/Schema";

import { ProjectId, ThreadId } from "../baseSchemas.ts";
import { CanvasId } from "./canvasLibrary.ts";
import { DesignFrameId, DesignLayerId } from "./designCanvas.ts";

/** "Build in code": the frame (or one element layer in it) handed to a coding agent. */
export const CanvasHandoffInput = Schema.Struct({
  workId: CanvasId,
  pageId: CanvasId,
  frameId: DesignFrameId,
  layerId: Schema.optional(DesignLayerId),
  /** Whether the message goes out with the frame's screenshot attached. */
  screenshotAttached: Schema.optional(Schema.Boolean),
});
export type CanvasHandoffInput = typeof CanvasHandoffInput.Type;

export const CanvasHandoffPrompt = Schema.Struct({
  /** A short thread title for the build. */
  title: Schema.String,
  /** The message for the coding agent. */
  text: Schema.String,
  /** The work's project, where a new thread builds it; null when the work has none. */
  projectId: Schema.NullOr(ProjectId),
  /** The chats linked to the work, most recently used first. */
  linkedChats: Schema.Array(ThreadId),
});
export type CanvasHandoffPrompt = typeof CanvasHandoffPrompt.Type;
