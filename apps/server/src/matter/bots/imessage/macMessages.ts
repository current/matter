// oxlint-disable effecttsgo/node-builtin-import -- Messages exposes SQLite and Apple events on the Mac.
import * as NodeChildProcess from "node:child_process";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import * as NodeSqlite from "node:sqlite";
import * as NodeTimersPromises from "node:timers/promises";
import * as NodeUtil from "node:util";
import type { IMessageEntry } from "@t3tools/contracts/matterBotIMessage";

import * as Schema from "effect/Schema";

export class MessageNotSent extends Schema.TaggedError<MessageNotSent>()("MessageNotSent", {
  message: Schema.String,
}) {}

export function normalizeHandle(value: string) {
  const trimmed = value.trim();
  if (/^[^\s@;,<>]+@[^\s@;,<>]+\.[^\s@;,<>]+$/u.test(trimmed)) return trimmed.toLowerCase();
  const phone = trimmed.replace(/[ ().-]/g, "");
  return /^\+?[0-9]{7,15}$/.test(phone) ? phone : null;
}

function normalizeAccountLogin(value: unknown) {
  if (typeof value !== "string") return null;
  return normalizeHandle(value.trim().replace(/^[EPep]:/, ""));
}

const run = NodeUtil.promisify(NodeChildProcess.execFile);
const script = `on run argv
  set destination to item 2 of argv
  set bodyText to item 3 of argv
  tell application id "com.apple.MobileSMS"
    if item 1 of argv is "chat" then
      send bodyText to chat id destination
    else
      set accountRef to first account whose service type is iMessage
      send bodyText to participant destination of accountRef
    end if
  end tell
end run`;

function archivedText(data: Uint8Array) {
  const bytes = Buffer.from(data);
  const cls = bytes.indexOf("NSString");
  if (cls < 0 || !bytes.subarray(0, 16).includes("streamtyped")) return "";
  const marker = bytes.indexOf(Buffer.from([0x84, 1, 0x2b]), cls + 8);
  if (marker < 0) return "";
  let start = marker + 3;
  let size = bytes[start++];
  if (size === 0x81 && start + 2 <= bytes.length) {
    size = bytes.readUInt16LE(start);
    start += 2;
  } else if (size === 0x82 && start + 4 <= bytes.length) {
    size = bytes.readUInt32LE(start);
    start += 4;
  } else if (size === undefined || size > 0x7f) return "";
  return start + size <= bytes.length ? bytes.toString("utf8", start, start + size) : "";
}

function messageText(row: Record<string, unknown> | undefined) {
  return (
    (typeof row?.text === "string" && row.text) ||
    (row?.attributedBody instanceof Uint8Array ? archivedText(row.attributedBody) : "")
  );
}

export const makeMacMessages = (
  path = NodePath.join(NodeOS.homedir(), "Library/Messages/chat.db"),
  execute: (file: string, args: string[]) => Promise<unknown> = (file, args) =>
    run(file, args, { timeout: 20_000, maxBuffer: 4096 }),
  waitForMessages: () => Promise<void> = () => NodeTimersPromises.setTimeout(250),
) => {
  function read<A>(query: (db: NodeSqlite.DatabaseSync) => A) {
    let db: NodeSqlite.DatabaseSync;
    try {
      db = new NodeSqlite.DatabaseSync(path, { readOnly: true });
    } catch {
      throw new Error(
        "Allow Matter Full Disk Access on the bridge Mac, restart Matter, and check that Messages is signed in.",
      );
    }
    try {
      return query(db);
    } finally {
      db.close();
    }
  }
  const latest = () =>
    read((db) => Number(db.prepare("SELECT coalesce(max(ROWID),0) AS n FROM message").get()?.n));
  function members(db: NodeSqlite.DatabaseSync, chat: string) {
    return db
      .prepare(`SELECT h.id FROM chat c JOIN chat_handle_join j ON j.chat_id=c.ROWID
      JOIN handle h ON h.ROWID=j.handle_id WHERE c.guid=? AND c.service_name='iMessage'`)
      .all(chat)
      .map((row) => normalizeHandle(String(row.id)));
  }
  function participants(db: NodeSqlite.DatabaseSync, chat: string, allowed: readonly string[]) {
    const people = members(db, chat);
    return people.length && people.every((h): h is string => h !== null && allowed.includes(h))
      ? [...new Set(people)].sort()
      : [];
  }
  function selfHandles(db: NodeSqlite.DatabaseSync) {
    const columns = db.prepare("PRAGMA table_info(chat)").all();
    if (!columns.some((col) => col.name === "account_login")) return new Set<string>();
    const handles = new Set<string>();
    for (const row of db
      .prepare(
        "SELECT DISTINCT account_login FROM chat WHERE service_name='iMessage' AND account_login IS NOT NULL",
      )
      .all()) {
      const normalized = normalizeAccountLogin(row.account_login);
      if (normalized) handles.add(normalized);
    }
    return handles;
  }
  function batch(after: number, allowed: readonly string[]) {
    return read((db) => {
      const ownHandles = selfHandles(db);
      const upper = Number(
        db
          .prepare(
            "SELECT max(id) AS n FROM (SELECT ROWID AS id FROM message WHERE ROWID>? ORDER BY ROWID LIMIT 64)",
          )
          .get(after)?.n ?? after,
      );
      const messages: IMessageEntry[] = [];
      for (const row of db
        .prepare(`SELECT m.ROWID AS row,m.guid,c.guid AS chat,h.id AS sender FROM message m
        JOIN chat_message_join j ON j.message_id=m.ROWID JOIN chat c ON c.ROWID=j.chat_id JOIN handle h ON h.ROWID=m.handle_id
        WHERE m.ROWID>? AND m.ROWID<=? AND m.is_from_me=0 AND m.service='iMessage' AND c.service_name='iMessage' AND m.item_type=0
        AND coalesce(m.associated_message_type,0)=0 ORDER BY m.ROWID`)
        .all(after, upper)) {
        const sender = normalizeHandle(String(row.sender));
        const chat = String(row.chat);
        if (!sender || !allowed.includes(sender)) continue;
        const people = participants(db, chat, allowed);
        if (!people.includes(sender)) continue;
        const body = db
          .prepare("SELECT text,attributedBody FROM message WHERE ROWID=?")
          .get(row.row!);
        const text = messageText(body);
        const ownerVerified = people.length === 1 && ownHandles.has(sender);
        messages.push({
          row: Number(row.row),
          guid: String(row.guid),
          chat,
          sender,
          participants: people,
          text: text.trim() ? text.slice(0, 28000) : "[This iMessage contains no readable text.]",
          ...(ownerVerified ? { ownerVerified: true } : {}),
        });
      }
      return { messages, cursor: upper };
    });
  }
  async function apple(args: string[]) {
    try {
      await execute("/usr/bin/osascript", args);
    } catch (cause) {
      const diagnostic =
        cause instanceof Error && "stderr" in cause ? String(cause.stderr) : String(cause);
      const denied = /-1743|not authorized|not permitted to send apple events/i.test(diagnostic);
      if (denied)
        throw new MessageNotSent({
          message: "Allow Matter to control Messages in Automation on the bridge Mac.",
        });
      throw new Error(
        "Messages did not confirm the request. Check Messages on the bridge Mac before sending again.",
        { cause },
      );
    }
  }
  return {
    latest,
    batch,
    probeDisk: () => read((db) => db.prepare("SELECT ROWID FROM message LIMIT 0").all()),
    probeAutomation: () =>
      apple(["-e", 'tell application id "com.apple.MobileSMS" to count accounts']),
    openSettings: (pane: "disk" | "automation") =>
      execute("/usr/bin/open", [
        "x-apple.systempreferences:com.apple.settings.PrivacySecurity.extension?" +
          (pane === "disk" ? "Privacy_AllFiles" : "Privacy_Automation"),
      ]),
    send: async (
      handle: string,
      chat: string | null,
      text: string,
      allowed: readonly string[],
      expected: readonly string[],
    ) => {
      const people = chat === null ? [handle] : read((db) => participants(db, chat, allowed));
      if (
        !allowed.includes(handle) ||
        !people.includes(handle) ||
        people.length !== expected.length ||
        people.some((p, i) => p !== expected[i])
      )
        throw new MessageNotSent({
          message:
            "The conversation participants changed. Check the allowed handles and reply to a new message.",
        });
      const before = latest();
      await apple(["-e", script, "--", chat === null ? "handle" : "chat", chat ?? handle, text]);
      // Messages on macOS can accept an Apple event without recording the send in the intended chat.
      for (let attempt = 0; attempt < 16; attempt++) {
        const confirmed = read((db) => {
          const rows = db
            .prepare(`SELECT m.ROWID AS row,c.guid AS chat FROM message m
            JOIN chat_message_join j ON j.message_id=m.ROWID JOIN chat c ON c.ROWID=j.chat_id
            WHERE m.ROWID>? AND m.is_from_me=1 AND m.service='iMessage' AND (? IS NULL OR c.guid=?)`)
            .all(before, chat, chat);
          return rows.some((row) => {
            if (chat === null) {
              const recipients = members(db, String(row.chat));
              if (recipients.length !== 1 || recipients[0] !== handle) return false;
            }
            return (
              messageText(
                db.prepare("SELECT text,attributedBody FROM message WHERE ROWID=?").get(row.row!),
              ) === text
            );
          });
        });
        if (confirmed) return;
        await waitForMessages();
      }
      throw new Error(
        "Messages did not confirm this iMessage in the intended chat. Check Messages on the bridge Mac before sending again.",
      );
    },
  };
};
