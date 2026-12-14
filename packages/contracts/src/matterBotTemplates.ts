import * as Schema from "effect/Schema";

import { TrimmedNonEmptyString } from "./baseSchemas.ts";
import { MatterBot, MatterBotAvatar } from "./matterNativeBots.ts";

/**
 * A bot shared as a file: what it is for, never what it knows or can reach. Memory other than
 * playbooks, the journal, chats, grants, models and sign-ins stay on the bot's own computer.
 * Clients and the host decode it strictly (`onExcessProperty: "error"`): a file is untrusted.
 */
export const MATTER_BOT_TEMPLATE_FORMAT = "matter-bot-template";
export const MATTER_BOT_TEMPLATE_MAX_BYTES = 512 * 1024;
const MATTER_BOT_TEMPLATE_LIMITS = { starters: 4, routines: 10, playbooks: 20 } as const;
const MATTER_BOT_PLAYBOOK_PATH = /^playbooks\/[\w-][\w.-]{0,120}\.md$/;

// Words a reader sees: no hidden control or direction characters, which could disguise a prompt.
const visible = (allowLines: boolean) =>
  Schema.makeFilter((value: string) =>
    !/[\p{Cc}\p{Bidi_Control}]/u.test(allowLines ? value.replace(/[\t\n]/g, "") : value)
      ? true
      : "Remove hidden control characters.",
  );
const line = (max: number) => TrimmedNonEmptyString.check(Schema.isMaxLength(max), visible(false));
const text = (max: number) => TrimmedNonEmptyString.check(Schema.isMaxLength(max), visible(true));

export const MatterBotTemplateStarter = Schema.Struct({
  label: line(60),
  prompt: text(2000),
});
export type MatterBotTemplateStarter = typeof MatterBotTemplateStarter.Type;

/** Only clock schedules travel: webhooks, watches, events and one-off times are bound to a host. */
export const MatterBotTemplateSchedule = Schema.Union([
  Schema.Struct({
    type: Schema.Literal("interval"),
    everyMs: Schema.Int.check(Schema.isBetween({ minimum: 60_000, maximum: 31 * 86_400_000 })),
  }),
  Schema.Struct({
    type: Schema.Literal("fixed_time"),
    timeOfDay: Schema.String.check(Schema.isPattern(/^([01]?\d|2[0-3]):([0-5]\d)$/)),
    weekdays: Schema.optionalKey(
      Schema.Array(Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 6 }))).check(
        Schema.isMinLength(1),
        Schema.isMaxLength(7),
      ),
    ),
  }),
]);
export type MatterBotTemplateSchedule = typeof MatterBotTemplateSchedule.Type;

export const MatterBotTemplateRoutine = Schema.Struct({
  title: line(100),
  prompt: text(8000),
  schedule: MatterBotTemplateSchedule,
});
export type MatterBotTemplateRoutine = typeof MatterBotTemplateRoutine.Type;

export const MatterBotTemplatePlaybook = Schema.Struct({
  path: Schema.String.check(Schema.isPattern(MATTER_BOT_PLAYBOOK_PATH)),
  content: Schema.String.check(Schema.isMaxLength(64 * 1024), visible(true)),
});
export type MatterBotTemplatePlaybook = typeof MatterBotTemplatePlaybook.Type;

const distinctPaths = Schema.makeFilter(
  (files: readonly { readonly path: string }[]) =>
    new Set(files.map((file) => file.path)).size === files.length || "Use each playbook once.",
);

const extras = {
  routines: Schema.Array(MatterBotTemplateRoutine).check(
    Schema.isMaxLength(MATTER_BOT_TEMPLATE_LIMITS.routines),
  ),
  playbooks: Schema.Array(MatterBotTemplatePlaybook).check(
    Schema.isMaxLength(MATTER_BOT_TEMPLATE_LIMITS.playbooks),
    distinctPaths,
  ),
};

export const MatterBotTemplate = Schema.Struct({
  format: Schema.Literal(MATTER_BOT_TEMPLATE_FORMAT),
  version: Schema.Literal(1),
  name: MatterBot.fields.name.check(visible(false)),
  rolePrompt: MatterBot.fields.rolePrompt.check(visible(true)),
  /** A mascot only: an uploaded picture lives in its computer's assets. */
  avatar: Schema.optionalKey(MatterBotAvatar.members[0]),
  starters: Schema.Array(MatterBotTemplateStarter).check(
    Schema.isMaxLength(MATTER_BOT_TEMPLATE_LIMITS.starters),
  ),
  ...extras,
});
export type MatterBotTemplate = typeof MatterBotTemplate.Type;

/** Why the host left something of the bot out of its template. */
export const MatterBotTemplateOmission = Schema.Literals([
  "trigger",
  "schedule",
  "files",
  "chat",
  "gate",
  "size",
]);
export type MatterBotTemplateOmission = typeof MatterBotTemplateOmission.Type;

export const MatterBotTemplateExport = Schema.Struct({
  template: MatterBotTemplate,
  omitted: Schema.Struct({
    avatar: Schema.Boolean,
    routines: Schema.Array(
      Schema.Struct({ title: Schema.String, reason: MatterBotTemplateOmission }),
    ),
    playbooks: Schema.Array(Schema.String),
  }),
});
export type MatterBotTemplateExport = typeof MatterBotTemplateExport.Type;

/** What a created bot still needs from its template; the host saves routines paused. */
export const MatterBotTemplateApply = Schema.Struct(extras);
export type MatterBotTemplateApply = typeof MatterBotTemplateApply.Type;

export const MatterBotTemplateApplied = Schema.Struct({
  routines: Schema.Int,
  playbooks: Schema.Int,
});
export type MatterBotTemplateApplied = typeof MatterBotTemplateApplied.Type;

/** One primary bot per computer; null unsets it. */
export const MatterBotPrimaryRequest = Schema.Struct({
  botId: Schema.NullOr(MatterBot.fields.id),
});
export type MatterBotPrimaryRequest = typeof MatterBotPrimaryRequest.Type;
