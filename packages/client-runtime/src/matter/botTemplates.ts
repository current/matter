import {
  MATTER_BOT_TEMPLATE_MAX_BYTES,
  MatterBotTemplate,
  type MatterBotTemplateApply,
  type MatterBotTemplateOmission,
  type MatterBotTemplateSchedule,
} from "@t3tools/contracts/matterBotTemplates";
import * as Exit from "effect/Exit";
import * as Schema from "effect/Schema";
import { msg } from "gt-i18n";

import { botRoles, botStarters, defaultBotInstructions, type BotRole } from "./botPresets.ts";

export type { MatterBotTemplate } from "@t3tools/contracts/matterBotTemplates";

const decode = Schema.decodeUnknownExit(MatterBotTemplate, { onExcessProperty: "error" });

/** The handle the host will suggest, as `MatterBotStore.create` derives it. */
export function botTemplateHandle(name: string) {
  return (
    name
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .slice(0, 58)
      .replace(/^-|-$/g, "") || "bot"
  );
}

/**
 * Reads an untrusted template file. Anything it doesn't name exactly, at the sizes the host
 * accepts, refuses the whole file: nothing is half-imported.
 */
export function readBotTemplate(
  name: string,
  bytes: Uint8Array,
): { template: MatterBotTemplate } | { error: string } {
  if (!/\.json$/i.test(name))
    return { error: msg("Choose a Matter bot template ending in .json.") };
  if (bytes.byteLength > MATTER_BOT_TEMPLATE_MAX_BYTES)
    return { error: msg("Choose a template of 512 KB or less.") };
  let raw: unknown;
  try {
    raw = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes));
  } catch {
    return { error: msg("Couldn’t read the file. Choose a template Matter saved.") };
  }
  if (
    typeof raw !== "object" ||
    raw === null ||
    (raw as { format?: unknown }).format !== "matter-bot-template"
  )
    return { error: msg("This file isn’t a Matter bot template.") };
  if ((raw as { version?: unknown }).version !== 1)
    return { error: msg("This template is from a newer Matter. Update Matter to use it.") };
  const result = decode(raw);
  return Exit.isSuccess(result)
    ? { template: result.value }
    : {
        error: msg(
          "This file isn’t a valid Matter template, so nothing was used. Ask whoever shared it to export it again.",
        ),
      };
}

/** Pretty JSON, so a person can read what a template shares before sending it on. */
export function botTemplateFile(template: MatterBotTemplate) {
  return {
    name: `${botTemplateHandle(template.name)}.matterbot-template.json`,
    text: `${JSON.stringify(template, null, 2)}\n`,
  };
}

/** What a created bot still needs saved on its computer, or null for nothing. */
export function botTemplateExtras(template: MatterBotTemplate): MatterBotTemplateApply | null {
  return template.routines.length || template.playbooks.length
    ? { routines: template.routines, playbooks: template.playbooks }
    : null;
}

/** A preset role whose instructions the bot still has word for word, for its starters. */
function botTemplateRole(rolePrompt: string): BotRole | null {
  const prompt = rolePrompt.trim();
  return (
    botRoles.find(({ value }) => value !== "custom" && defaultBotInstructions[value] === prompt)
      ?.value ?? null
  );
}

/** A role's starter drafts in the template's shape, with labels in the reader's language. */
export function botTemplateStarters(rolePrompt: string, translate: (label: string) => string) {
  const role = botTemplateRole(rolePrompt);
  return role
    ? botStarters[role].map(({ label, prompt }) => ({ label: translate(label), prompt }))
    : [];
}

export const botTemplateOmissionText: Record<MatterBotTemplateOmission, string> = {
  trigger: msg("It starts on a trigger bound to this machine."),
  schedule: msg("It runs once or by webhook."),
  files: msg("It uses saved documents."),
  chat: msg("It runs in a topic, not the bot’s main chat."),
  gate: msg("It runs a check command first."),
  size: msg("It’s too long to share."),
};

/** "Every day at 09:00", "Weekdays at 08:30", "Every 2 hours" (caller translates the parts). */
export function botTemplateScheduleParts(schedule: MatterBotTemplateSchedule) {
  if (schedule.type === "interval") {
    const minutes = Math.round(schedule.everyMs / 60_000);
    return minutes % 1440 === 0
      ? ({ kind: "days", count: minutes / 1440 } as const)
      : minutes % 60 === 0
        ? ({ kind: "hours", count: minutes / 60 } as const)
        : ({ kind: "minutes", count: minutes } as const);
  }
  const days = [...new Set(schedule.weekdays ?? [0, 1, 2, 3, 4, 5, 6])].sort();
  const key = days.join("");
  const [hour = 0, minute = 0] = schedule.timeOfDay.split(":").map(Number);
  return {
    kind: "time",
    // The reader's own clock style: "5:00 PM" or "17:00".
    time: new Intl.DateTimeFormat(undefined, {
      hour: "numeric",
      minute: "2-digit",
      timeZone: "UTC",
    }).format(Date.UTC(2023, 0, 1, hour, minute)),
    days:
      key === "0123456" ? "daily" : key === "12345" ? "weekdays" : key === "06" ? "weekends" : days,
  } as const;
}
