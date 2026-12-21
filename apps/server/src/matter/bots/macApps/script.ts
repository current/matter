// Mail copy IDs and Notes lookup follow Rakazo's desktop mac-apps adapters (elie222/rakazo, Apache-2.0).
// osascript receives only this constant as code. The entire request travels over stdin.
export const script = String.raw`
ObjC.import("Foundation");

function run() {
  const bytes = $.NSFileHandle.fileHandleWithStandardInput.readDataToEndOfFile;
  const request = JSON.parse($.NSString.alloc.initWithDataEncoding(bytes, $.NSUTF8StringEncoding).js);
  try {
    return JSON.stringify({ result: perform(request.operation, request.input, request.confirm) });
  } catch (e) {
    const number = e.errorNumber || e.number;
    const reason = number === -1743 || number === -1744 || number === -10004 ||
      /not authorized|not permitted|permission denied/i.test(e.message || "") ? "permission_denied"
      : number === -1712 ? "timeout"
      : [-600, -609, -10814].includes(number) || /application (?:isn't running|not found)|can't get application/i.test(e.message || "") ? "app_unavailable"
      : number === -1728 ? "missing" : number === -128 ? "cancelled"
      : typeof e === "string" ? e : "script_error";
    return JSON.stringify({ error: reason });
  }
}

function approve(message, action) {
  const host = Application.currentApplication();
  host.includeStandardAdditions = true;
  const choice = host.displayDialog(message, {
    withTitle: "Matter", buttons: ["Cancel", action], defaultButton: "Cancel",
    cancelButton: "Cancel", givingUpAfter: 15
  });
  if (choice.buttonReturned !== action) throw "cancelled";
}

function short(value) { return String(value || "").slice(0, 512); }
function opt(read, fallback) {
  try {
    const value = read();
    return value == null ? fallback : value;
  } catch {
    return fallback;
  }
}
function preview(value) {
  return value.length > 500 ? value.slice(0, 500) + "…" : value;
}
function body(value) {
  const text = String(value || "");
  return { text: text.slice(0, 20000), truncated: text.length > 20000 };
}
function date(value) {
  const d = new Date(value);
  const day = value.slice(0, 10);
  if (!isFinite(d.getTime()) || new Date(day).toISOString().slice(0, 10) !== day) throw "invalidDate";
  return d;
}

function calendarApp() {
  const app = Application("Calendar");
  if (typeof app.running === "function" && !app.running()) app.launch();
  return app;
}

// Some Calendar dictionaries expose no calendarIdentifier. Never pick the first
// of several calendars with the same name.
function calendarKey(calendar) {
  try {
    if (typeof calendar.calendarIdentifier === "function") {
      const id = calendar.calendarIdentifier();
      if (id) return id;
    }
  } catch {}
  try {
    if (typeof calendar.id === "function") {
      const id = calendar.id();
      if (id) return id;
    }
  } catch {}
  return "name:" + calendar.name();
}
function selectedCalendar(app, id) {
  if (id.indexOf("name:") === 0) {
    const matches = app.calendars.whose({name: id.slice(5)})();
    if (matches.length !== 1 || calendarKey(matches[0]) !== id) throw "missing";
    return matches[0];
  }
  const calendar = app.calendars.byId(id);
  if (calendarKey(calendar) !== id) throw "missing";
  return calendar;
}

function collect(rows, limit, describe) {
  const items = [];
  let failure;
  for (const row of rows.slice(0, limit)) {
    try { items.push(describe(row)); }
    catch (error) { failure = error; }
  }
  if (!items.length && failure) throw failure;
  return { items, truncated: items.length < rows.length };
}

function perform(operation, input, confirm) {
  const limit = input.limit || 20;
  switch (operation) {
    case "mailDraft": {
      if (confirm) approve("Save a Mail draft for " + input.to.concat(input.cc || []).join(", ") +
        "?\n\n" + input.subject + "\n" + preview(input.text), "Save Draft");
      const mail = Application("Mail");
      const draft = mail.OutgoingMessage({ visible: false, subject: input.subject, content: input.text });
      mail.outgoingMessages.push(draft);
      input.to.forEach(address => draft.toRecipients.push(mail.ToRecipient({ address })));
      (input.cc || []).forEach(address => draft.ccRecipients.push(mail.CcRecipient({ address })));
      draft.save();
      draft.visible = true;
      return { status: "draft", subject: input.subject };
    }
    case "mailSearch":
    case "mailRead": {
      const mail = Application("Mail");
      const mailbox = input.mailbox || "inbox";
      const messages = (mailbox === "sent" ? mail.sentMailbox : mail.inbox).messages;
      const key = m => m.id() + ":" + m.mailbox().account().id();
      const summary = m => ({
        mailbox, messageId: m.messageId(), copyId: key(m), account: short(m.mailbox().account().name()),
        subject: short(m.subject()), from: short(m.sender()), receivedAt: m.dateReceived().toISOString()
      });
      if (operation === "mailRead") {
        const found = messages.whose({ messageId: input.messageId })().filter(m => key(m) === input.copyId);
        if (found.length !== 1) throw "missing";
        const m = found[0];
        const result = Object.assign(summary(m), body(m.content()), {
          to: opt(() => m.toRecipients.address(), []).slice(0, 100).map(short),
          cc: opt(() => m.ccRecipients.address(), []).slice(0, 100).map(short)
        });
        if (key(m) !== input.copyId || m.messageId() !== input.messageId) throw "missing";
        return result;
      }
      const match = { _contains: input.query };
      const found = messages.whose({ _or: [{ subject: match }, { sender: match }] });
      const dates = found.dateReceived();
      const rows = found();
      if (dates.length !== rows.length) throw "missing";
      const recent = rows.map((row, i) => ({ row, date: dates[i] })).filter(x => x.date)
        .sort((a, b) => b.date - a.date);
      const hits = [];
      for (const item of recent) {
        if (hits.length === limit) break;
        const hit = summary(item.row);
        if (hit.receivedAt !== item.date.toISOString()) throw "missing";
        if (hit.messageId) hits.push(hit);
      }
      return { messages: hits, truncated: recent.length > hits.length };
    }
    case "calendarList": {
      const all = calendarApp().calendars();
      const { items, truncated } = collect(all, 200, c => ({
        id: calendarKey(c), name: short(c.name()), writable: Boolean(opt(() => c.writable(), false))
      }));
      const calendars = items.filter(c => !c.id.startsWith("name:") ||
        items.filter(other => other.name === c.name).length === 1);
      return { calendars, truncated: truncated || calendars.length !== items.length };
    }
    case "calendarEvents":
    case "calendarCreate": {
      const read = operation === "calendarEvents";
      const startDate = date(read ? input.from : input.start);
      const endDate = date(read ? input.to : input.end);
      if (endDate <= startDate || (read && endDate - startDate > 31 * 86400000)) throw "invalidDate";
      const app = calendarApp();
      const calendar = selectedCalendar(app, input.calendarId);
      if (read) {
        const matches = calendar.events.whose({
          _and: [{ startDate: { _lessThan: endDate } }, { endDate: { _greaterThan: startDate } }]
        })();
        const { items, truncated } = collect(matches, 100, e => ({
          id: e.uid(), title: short(e.summary()), start: e.startDate().toISOString(),
          end: e.endDate().toISOString(), allDay: Boolean(opt(() => e.alldayEvent(), false)),
          location: short(opt(() => e.location(), ""))
        }));
        return { events: items.sort((a,b) => a.start.localeCompare(b.start)), truncated };
      }
      if (!calendar.writable()) throw "readOnly";
      if (confirm) approve("Add an event to “" + calendar.name() + "”?\n\n" + input.title +
        "\n" + input.start + " – " + input.end + "\n" + (input.location || "") +
        "\n" + preview(input.notes || ""), "Add Event");
      const event = app.Event({
        summary: input.title, startDate, endDate, location: input.location || "", description: input.notes || ""
      });
      calendar.events.push(event);
      return { calendarId: input.calendarId, eventId: event.uid() };
    }
    case "remindersList":
    case "remindersCreate":
    case "remindersComplete": {
      const app = Application("Reminders");
      const info = l => ({ id: l.id(), name: short(l.name()) });
      if (operation === "remindersList" && !input.listId) {
        const lists = app.lists();
        return { lists: lists.slice(0, 200).map(info), reminders: [], truncated: lists.length > 200 };
      }
      const list = app.lists.byId(input.listId);
      if (list.id() !== input.listId) throw "missing";
      if (operation === "remindersList") {
        const items = list.reminders.whose({ completed: false })();
        const reminders = items.slice(0, 100).map(r => {
          const due = opt(() => r.dueDate(), null);
          return {
            id: r.id(),
            title: short(r.name()),
            due: due && typeof due.toISOString === "function" ? due.toISOString() : null
          };
        });
        return { lists: [info(list)], reminders, truncated: items.length > 100 };
      }
      if (operation === "remindersComplete") {
        const item = list.reminders.byId(input.reminderId);
        if (item.id() !== input.reminderId || item.container().id() !== input.listId) throw "missing";
        if (confirm) approve("Mark this reminder complete in “" + list.name() + "”?\n\n" +
          short(item.name()), "Complete");
        item.completed = true;
        return { listId: input.listId, reminderId: input.reminderId };
      }
      const fields = { name: input.title, body: input.notes || "" };
      if (input.due) fields.dueDate = date(input.due);
      if (confirm) approve("Add a reminder to “" + list.name() + "”?\n\n" + input.title +
        "\n" + (input.due || "") + "\n" + preview(input.notes || ""), "Add Reminder");
      const item = app.Reminder(fields);
      list.reminders.push(item);
      return { listId: input.listId, reminderId: item.id() };
    }
    case "contactsSearch": {
      const people = Application("Contacts").people;
      const needle = input.query.toLowerCase();
      const digits = /^[+() .0-9-]+$/.test(needle) ? needle.replace(/\D/g, "") : "";
      const matches = values => values.some(v => String(v || "").toLowerCase().includes(needle));
      const matchesPhone = values => digits && values.some(v => String(v).replace(/\D/g, "").includes(digits));
      const ids = people.id();
      const names = people.name();
      const emails = opt(() => people.emails.value(), []);
      const phones = digits ? opt(() => people.phones.value(), []) : [];
      const grouped = emails.length === ids.length && (!digits || phones.length === ids.length);
      const contacts = [];
      for (let i = 0; i < ids.length; i++) {
        if (grouped && !matches([names[i]]) && !matches([].concat(emails[i] || [])) &&
            !matchesPhone([].concat(phones[i] || []))) continue;
        const person = people.byId(ids[i]);
        const name = person.name();
        const addresses = opt(() => person.emails.value(), []);
        const numbers = opt(() => person.phones.value(), []);
        if (!matches([name]) && !matches(addresses) && !matchesPhone(numbers)) continue;
        if (contacts.length === limit) return { contacts, truncated: true };
        contacts.push({ name: short(name), organization: short(opt(() => person.organization(), "")),
          emails: addresses.slice(0, 20).map(short), phones: numbers.slice(0, 20).map(short) });
      }
      return { contacts, truncated: false };
    }
    case "notesSearch":
    case "notesRead":
    case "notesCreate": {
      const app = Application("Notes");
      const info = n => ({
        id: n.id(), title: short(n.name()), folder: short(opt(() => n.container().name(), "")),
        modifiedAt: n.modificationDate().toISOString()
      });
      if (operation === "notesCreate") {
        const html = s => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;")
          .replace(/\r\n?|\n/g, "<br>");
        const content = "<h1>" + html(input.title) + "</h1><div>" + html(input.text) + "</div>";
        const folder = app.defaultAccount.defaultFolder();
        if (confirm) approve("Create a note in “" + folder.name() + "”?\n\n" + input.title +
          "\n" + preview(input.text), "Create Note");
        return info(app.make({ new: "note", at: folder, withProperties: { body: content } }));
      }
      if (operation === "notesRead") {
        const note = app.notes.byId(input.noteId);
        if (note.id() !== input.noteId || note.passwordProtected() !== false) throw "missing";
        return Object.assign(info(note), body(note.plaintext()));
      }
      const match = { _contains: input.query };
      const ids = app.notes.whose({ _or: [{ name: match }, { plaintext: match }] }).id();
      const notes = [];
      for (const id of ids) {
        const note = app.notes.byId(id);
        if (note.passwordProtected() !== false) continue;
        if (notes.length === limit) return { notes, truncated: true };
        notes.push(info(note));
      }
      return { notes, truncated: false };
    }
    case "currentLocation": {
      approve("Share this Mac’s current location with Matter once?", "Share");
      ObjC.import("CoreLocation");
      if (!$.CLLocationManager.locationServicesEnabled || [1, 2].includes($.CLLocationManager.authorizationStatus))
        throw "locationDenied";
      const manager = $.CLLocationManager.alloc.init;
      const deadline = Date.now() + 10000;
      manager.startUpdatingLocation;
      try {
        while (Date.now() < deadline) {
          $.NSRunLoop.currentRunLoop.runUntilDate($.NSDate.dateWithTimeIntervalSinceNow(0.2));
          const fix = manager.location;
          if (!fix || !fix.js || fix.horizontalAccuracy < 0) continue;
          const timestamp = fix.timestamp.js;
          const age = Date.now() - timestamp.getTime();
          if (age < -1000 || age > 30000) continue;
          return { latitude: Number(fix.coordinate.latitude.toFixed(3)),
            longitude: Number(fix.coordinate.longitude.toFixed(3)),
            accuracyMeters: Math.round(fix.horizontalAccuracy), capturedAt: timestamp.toISOString() };
        }
      } finally { manager.stopUpdatingLocation; }
      throw "locationDenied";
    }
    default: throw "script_error";
  }
}
`;
