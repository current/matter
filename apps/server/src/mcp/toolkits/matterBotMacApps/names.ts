import type { Operation } from "../../../matter/bots/macApps/operations.ts";

// Provider policy needs the names without loading the tool dependencies back through MatterBotService.
export const names = {
  mailSearch: "matter_bot_mac_mail_search",
  mailRead: "matter_bot_mac_mail_read",
  mailDraft: "matter_bot_mac_mail_draft",
  calendarList: "matter_bot_mac_calendar_list",
  calendarEvents: "matter_bot_mac_calendar_events",
  calendarCreate: "matter_bot_mac_calendar_create",
  remindersList: "matter_bot_mac_reminders_list",
  remindersCreate: "matter_bot_mac_reminders_create",
  remindersComplete: "matter_bot_mac_reminders_complete",
  contactsSearch: "matter_bot_mac_contacts_search",
  notesSearch: "matter_bot_mac_notes_search",
  notesRead: "matter_bot_mac_notes_read",
  notesCreate: "matter_bot_mac_notes_create",
} as const satisfies Record<Exclude<Operation, "currentLocation">, string>;

export const MATTER_BOT_MAC_APP_TOOLS = Object.values(names);
