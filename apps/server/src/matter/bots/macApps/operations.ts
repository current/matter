import { TrimmedNonEmptyString } from "@t3tools/contracts/baseSchemas";
import * as Schema from "effect/Schema";

const id = TrimmedNonEmptyString.check(Schema.isMaxLength(1024));
const title = TrimmedNonEmptyString.check(Schema.isMaxLength(300), Schema.isPattern(/^[^\r\n]+$/));
const text = Schema.String.check(Schema.isMaxLength(20_000));
const notes = Schema.optionalKey(Schema.String.check(Schema.isMaxLength(4000)));
const search = {
  query: TrimmedNonEmptyString.check(Schema.isMaxLength(200)),
  limit: Schema.optionalKey(Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 25 }))),
};
const instant = Schema.String.check(
  Schema.isPattern(/^\d{4}-\d\d-\d\dT\d\d:\d\d(?::\d\d(?:\.\d{1,3})?)?(?:Z|[+-]\d\d:\d\d)$/),
);
const mailbox = Schema.Literals(["inbox", "sent"]);
const addresses = Schema.Array(
  Schema.String.check(
    Schema.isMaxLength(320),
    Schema.isPattern(/^[^\s@<>,;]+@[^\s@<>,;]+\.[^\s@<>,;]+$/),
  ),
).check(Schema.isMaxLength(20));
const message = {
  messageId: id,
  copyId: id,
  mailbox,
  account: Schema.String,
  from: Schema.String,
  subject: Schema.String,
  receivedAt: Schema.String,
};
const note = { id, title: Schema.String, folder: Schema.String, modifiedAt: Schema.String };
const body = { text: Schema.String, truncated: Schema.Boolean };
const named = Schema.Struct({ id, name: Schema.String });
const reminder = Schema.Struct({ listId: id, reminderId: id });
const strings = Schema.Array(Schema.String);

export const operations = {
  mailSearch: {
    parameters: Schema.Struct({ ...search, mailbox: Schema.optionalKey(mailbox) }),
    success: Schema.Struct({
      messages: Schema.Array(Schema.Struct(message)),
      truncated: Schema.Boolean,
    }),
  },
  mailRead: {
    parameters: Schema.Struct({ messageId: id, copyId: id, mailbox }),
    success: Schema.Struct({ ...message, to: strings, cc: strings, ...body }),
  },
  mailDraft: {
    parameters: Schema.Struct({
      to: addresses.check(Schema.isMinLength(1)),
      cc: Schema.optionalKey(addresses),
      subject: title,
      text,
    }),
    success: Schema.Struct({ status: Schema.Literal("draft"), subject: Schema.String }),
  },
  calendarList: {
    parameters: Schema.Struct({}),
    success: Schema.Struct({
      calendars: Schema.Array(Schema.Struct({ ...named.fields, writable: Schema.Boolean })),
      truncated: Schema.Boolean,
    }),
  },
  calendarEvents: {
    parameters: Schema.Struct({ calendarId: id, from: instant, to: instant }),
    success: Schema.Struct({
      events: Schema.Array(
        Schema.Struct({
          id,
          title: Schema.String,
          start: Schema.String,
          end: Schema.String,
          allDay: Schema.Boolean,
          location: Schema.String,
        }),
      ),
      truncated: Schema.Boolean,
    }),
  },
  calendarCreate: {
    parameters: Schema.Struct({
      calendarId: id,
      title,
      start: instant,
      end: instant,
      location: Schema.optionalKey(Schema.String.check(Schema.isMaxLength(500))),
      notes,
    }),
    success: Schema.Struct({ calendarId: id, eventId: id }),
  },
  remindersList: {
    parameters: Schema.Struct({ listId: Schema.optionalKey(id) }),
    success: Schema.Struct({
      lists: Schema.Array(named),
      reminders: Schema.Array(
        Schema.Struct({ id, title: Schema.String, due: Schema.NullOr(Schema.String) }),
      ),
      truncated: Schema.Boolean,
    }),
  },
  remindersCreate: {
    parameters: Schema.Struct({ listId: id, title, notes, due: Schema.optionalKey(instant) }),
    success: reminder,
  },
  remindersComplete: { parameters: reminder, success: reminder },
  contactsSearch: {
    parameters: Schema.Struct(search),
    success: Schema.Struct({
      contacts: Schema.Array(
        Schema.Struct({
          name: Schema.String,
          organization: Schema.String,
          emails: strings,
          phones: strings,
        }),
      ),
      truncated: Schema.Boolean,
    }),
  },
  notesSearch: {
    parameters: Schema.Struct(search),
    success: Schema.Struct({ notes: Schema.Array(Schema.Struct(note)), truncated: Schema.Boolean }),
  },
  notesRead: {
    parameters: Schema.Struct({ noteId: id }),
    success: Schema.Struct({ ...note, ...body }),
  },
  notesCreate: {
    parameters: Schema.Struct({ title, text }),
    success: Schema.Struct(note),
  },
  currentLocation: {
    parameters: Schema.Struct({}),
    success: Schema.Struct({
      latitude: Schema.Number.check(Schema.isBetween({ minimum: -90, maximum: 90 })),
      longitude: Schema.Number.check(Schema.isBetween({ minimum: -180, maximum: 180 })),
      accuracyMeters: Schema.Finite,
      capturedAt: Schema.String,
    }),
  },
};

export type Operation = keyof typeof operations;
export type Input<K extends Operation> = (typeof operations)[K]["parameters"]["Type"];
export type Output<K extends Operation> = (typeof operations)[K]["success"]["Type"];
