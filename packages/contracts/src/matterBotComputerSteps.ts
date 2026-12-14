import * as Schema from "effect/Schema";

/** Browser actions a bot takes, plus the moments a person takes or gives back control. */
export const MATTER_BOT_COMPUTER_STEP_KINDS = [
  "navigate",
  "click",
  "hover",
  "select",
  "drag",
  "upload",
  "type",
  "press",
  "scroll",
  "take",
  "give-back",
] as const;
export const MatterBotComputerStepKind = Schema.Literals(MATTER_BOT_COMPUTER_STEP_KINDS);
export type MatterBotComputerStepKind = typeof MatterBotComputerStepKind.Type;

export const isMatterBotControlStep = (kind: MatterBotComputerStepKind) =>
  kind === "take" || kind === "give-back";

/**
 * `saved`: a JPEG is on the host. `secure`: a password, one-time code or card field was on
 * screen, so no frame was kept. `none`: the page could not be captured.
 */
export const MatterBotComputerFrame = Schema.Literals(["saved", "secure", "none"]);
export type MatterBotComputerFrame = typeof MatterBotComputerFrame.Type;

export const MatterBotComputerStep = Schema.Struct({
  id: Schema.String.check(Schema.isUUID()),
  at: Schema.String,
  kind: MatterBotComputerStepKind,
  /** False when the browser action failed. Control changes are always true. */
  ok: Schema.Boolean,
  /** Hostname only. Paths and queries can carry tokens. */
  host: Schema.NullOr(Schema.String),
  /** The chat whose run took the action. Null for control changes. */
  threadId: Schema.NullOr(Schema.String),
  frame: MatterBotComputerFrame,
  /** Control changes only, relative to the session reading the trail. */
  by: Schema.optionalKey(Schema.Literals(["you", "another-device"])),
  /** Give-back only: how long the person held control. */
  heldMs: Schema.optionalKey(Schema.Number),
  /** Give-back only: the site that needed a sign-in when control was taken. */
  signInSite: Schema.optionalKey(Schema.NullOr(Schema.String)),
});
export type MatterBotComputerStep = typeof MatterBotComputerStep.Type;

export const MATTER_BOT_COMPUTER_STEP_RETENTION_DAYS = 7;
export const MATTER_BOT_COMPUTER_STEP_LIMIT = 500;

/** `GET /api/mattr/native-bots/:id/computer/frames`, oldest first. */
export const MatterBotComputerSteps = Schema.Struct({
  steps: Schema.Array(MatterBotComputerStep),
  retentionDays: Schema.Number,
});
export type MatterBotComputerSteps = typeof MatterBotComputerSteps.Type;

/** `GET /api/mattr/native-bots/:id/computer/thumbnail`, polled at most twice a second. */
export const MatterBotComputerThumbnail = Schema.Struct({
  awake: Schema.Boolean,
  host: Schema.NullOr(Schema.String),
  frame: MatterBotComputerFrame,
  /** Base64 JPEG, about 320×200. Present only when `frame` is `saved`. */
  image: Schema.optionalKey(Schema.String),
  /** The bot's last pointer, in viewport pixels. */
  pointer: Schema.NullOr(Schema.Struct({ x: Schema.Number, y: Schema.Number })),
  viewport: Schema.Struct({ width: Schema.Number, height: Schema.Number }),
});
export type MatterBotComputerThumbnail = typeof MatterBotComputerThumbnail.Type;

/** Why a computer is asleep, when the host knows. */
export const MatterBotComputerSleepReason = Schema.Literals([
  "idle",
  "slept",
  "paused",
  "route",
  "stopped",
]);
export type MatterBotComputerSleepReason = typeof MatterBotComputerSleepReason.Type;
