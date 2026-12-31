import type { RunId } from "@t3tools/contracts/baseSchemas";
import { OrchestratorMcpFailure } from "@t3tools/contracts/orchestratorMcp";
import * as Effect from "effect/Effect";
import * as MacApps from "../../../matter/bots/macApps/MatterBotMacAppsService.ts";
import type { Input, Operation } from "../../../matter/bots/macApps/operations.ts";
import * as Access from "../../McpToolAccess.ts";
import { own } from "../matterBots/handlers.ts";
import { MatterBotMacAppsToolkit } from "./tools.ts";

const denied = () =>
  new OrchestratorMcpFailure({
    code: "capability_denied",
    message: "Mac personal apps require a private Matter Bot chat.",
  });

const failure = (error: MacApps.MacAppsError) =>
  new OrchestratorMcpFailure({
    code:
      error.reason === "missing" || error.reason === "invalidDate"
        ? "invalid_request"
        : [
              "unsupported",
              "timeout",
              "app_unavailable",
              "script_error",
              "invalid_response",
            ].includes(error.reason)
          ? "provider_unavailable"
          : "capability_denied",
    message: error.message,
  });

const invoke = Effect.fn("MatterBotMacApps.invoke")(function* <
  K extends Exclude<Operation, "currentLocation">,
>(operation: K, input: Input<K>, writeRun?: RunId | null) {
  const { thread, service, binding } = yield* own;
  if (thread.sessionProfile !== "bot" || thread.subagent || binding) return yield* denied();
  const apps = yield* MacApps.MatterBotMacAppsService;
  if (writeRun === undefined) {
    const result = yield* apps.call(operation, input).pipe(Effect.mapError(failure));
    yield* service.outsideContent(thread.threadId).pipe(Effect.mapError(denied));
    return result;
  }
  if (!writeRun) return yield* denied();
  const confirm = yield* service.hasOutsideContent(writeRun).pipe(Effect.orElseSucceed(() => true));
  return yield* apps.call(operation, input, confirm).pipe(Effect.mapError(failure));
});

export const layer = Access.toLayer(MatterBotMacAppsToolkit, {
  matter_bot_mac_mail_search: Access.readsAsCaller((input) => invoke("mailSearch", input)),
  matter_bot_mac_mail_read: Access.readsAsCaller((input) => invoke("mailRead", input)),
  matter_bot_mac_mail_draft: Access.actsAsCaller((input, run) => invoke("mailDraft", input, run)),
  matter_bot_mac_calendar_list: Access.readsAsCaller(() => invoke("calendarList", {})),
  matter_bot_mac_calendar_events: Access.readsAsCaller((input) => invoke("calendarEvents", input)),
  matter_bot_mac_calendar_create: Access.actsAsCaller((input, run) =>
    invoke("calendarCreate", input, run),
  ),
  matter_bot_mac_reminders_list: Access.readsAsCaller((input) => invoke("remindersList", input)),
  matter_bot_mac_reminders_create: Access.actsAsCaller((input, run) =>
    invoke("remindersCreate", input, run),
  ),
  matter_bot_mac_reminders_complete: Access.actsAsCaller((input, run) =>
    invoke("remindersComplete", input, run),
  ),
  matter_bot_mac_contacts_search: Access.readsAsCaller((input) => invoke("contactsSearch", input)),
  matter_bot_mac_notes_search: Access.readsAsCaller((input) => invoke("notesSearch", input)),
  matter_bot_mac_notes_read: Access.readsAsCaller((input) => invoke("notesRead", input)),
  matter_bot_mac_notes_create: Access.actsAsCaller((input, run) =>
    invoke("notesCreate", input, run),
  ),
});
