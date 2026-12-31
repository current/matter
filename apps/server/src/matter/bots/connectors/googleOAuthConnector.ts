// oxlint-disable effecttsgo/node-builtin-import, effecttsgo/global-fetch -- Google OAuth and REST transport, with authenticated encryption for the file-backed store.
import * as NodeCrypto from "node:crypto";
import type {
  MatterBotGoogleGrant,
  MatterBotConnectionTool,
} from "@t3tools/contracts/matterBotConnections";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";
import { ServerSecretStore } from "../../../auth/ServerSecretStore.ts";
import * as Context from "effect/Context";
import * as Layer from "effect/Layer";
import * as Semaphore from "effect/Semaphore";
import * as Schema from "effect/Schema";
import * as HostProcess from "@t3tools/shared/HostProcess";
import * as Clock from "effect/Clock";
import { vault, failed } from "./connectorVault.ts";

type Args = Record<string, unknown>;
const base = "https://www.googleapis.com/";
const gmail = "https://gmail.googleapis.com/gmail/v1/users/me/";
const fields = { type: "string", minLength: 1 };
const tools = [
  ["gmail_search_messages", true, ["query"]],
  ["gmail_read_thread", true, ["threadId"]],
  ["gmail_create_draft", false, ["to", "subject", "text"]],
  ["gmail_send_email", false, ["to", "subject", "text"]],
  ["calendar_list_calendars", true, []],
  ["calendar_list_events", true, ["calendarId", "timeMin", "timeMax"]],
  ["calendar_create_event", false, ["calendarId", "summary", "start", "end"]],
  ["calendar_update_event", false, ["calendarId", "eventId", "summary", "start", "end"]],
] as const;
export function googleTools(grant: MatterBotGoogleGrant): MatterBotConnectionTool[] {
  return tools
    .filter(
      ([name, read]) => name.startsWith(grant.service + "_") && (read || grant.access === "write"),
    )
    .map(([name, readOnly, required]) => ({
      name,
      readOnly,
      mode: readOnly ? "allow" : "ask",
      description:
        name.replaceAll("_", " ") +
        (name.includes("event") ? ". Use RFC3339 dates with offsets." : ""),
      inputSchema: {
        type: "object",
        properties: Object.fromEntries(required.map((k) => [k, fields])),
        required: [...required],
        additionalProperties: false,
      },
    }));
}
const bad = () => new Error("Google connection unavailable or invalid request.");
async function request(url: string, init: RequestInit) {
  const res = await fetch(url, { ...init, redirect: "error", signal: AbortSignal.timeout(20000) });
  if (!res.ok) throw bad();
  return (await res.json()) as Args;
}
export interface GoogleOptions {
  readonly offset?: number;
  readonly attendees?: ReadonlyArray<string>;
  readonly description?: string;
  readonly location?: string;
  readonly reply?: { threadId: string; messageId: string };
}
export async function googleCall(
  token: string,
  name: string,
  args: Args,
  options: GoogleOptions = {},
) {
  const spec = tools.find((t) => t[0] === name);
  if (!spec || Object.keys(args).length !== spec[2].length) throw bad();
  const get = (k: string) => {
    const value = args[k];
    if (typeof value !== "string" || !value.trim() || value === "." || value === "..") throw bad();
    return value;
  };
  for (const k of spec[2]) get(k);
  const api = (url: string, method = "GET", data?: Args) =>
    request(url, {
      method,
      headers: { Authorization: "Bearer " + token, "Content-Type": "application/json" },
      ...(data ? { body: new Blob([JSON.stringify(data)]).stream(), duplex: "half" as const } : {}),
    });
  const id = (k: string) => encodeURIComponent(get(k));
  if (name === "gmail_search_messages") {
    const url = gmail + "messages?q=" + id("query") + "&maxResults=50";
    if (options.offset === undefined) return api(url);
    let skip = options.offset;
    let page = url;
    for (let i = 0; i < 10; i++) {
      const data = await api(page);
      const messages = decodeMessages(data.messages ?? []);
      if (skip >= messages.length && typeof data.nextPageToken === "string") {
        skip -= messages.length;
        page = url + "&pageToken=" + encodeURIComponent(data.nextPageToken);
        continue;
      }
      const rows: Args[] = [];
      for (let j = skip; j < messages.length; j += 5) {
        rows.push(
          ...(await Promise.all(
            messages
              .slice(j, j + 5)
              .map(({ id }) =>
                api(gmail + "messages/" + id + "?format=metadata&metadataHeaders=Subject"),
              ),
          )),
        );
      }
      return {
        messages: rows,
        nextOffset: data.nextPageToken ? options.offset + rows.length : null,
      };
    }
    throw bad();
  }
  if (name === "gmail_read_thread") return api(gmail + "threads/" + id("threadId"));
  if (name.startsWith("gmail_")) {
    const to = get("to");
    if (!/^[^\s@,;<>]+@[^\s@,;<>]+$/.test(to) || /[\p{Cc}]/u.test(to + get("subject"))) throw bad();
    const subject = Buffer.from(get("subject")).toString("base64");
    const body = Buffer.from(get("text"))
      .toString("base64")
      .match(/.{1,76}/g)
      ?.join("\r\n");
    const reply = options.reply;
    if (reply && (!/^<[^<>\s]+>$/.test(reply.messageId) || !/^[-\w]+$/.test(reply.threadId)))
      throw bad();
    const headers = reply
      ? `In-Reply-To: ${reply.messageId}\r\nReferences: ${reply.messageId}\r\n`
      : "";
    const raw = Buffer.from(
      `${headers}To: ${to}\r\nSubject: =?UTF-8?B?${subject}?=\r\nMIME-Version: 1.0\r\nContent-Type: text/plain; charset=UTF-8\r\nContent-Transfer-Encoding: base64\r\n\r\n${body}`,
    ).toString("base64url");
    const message = { raw, ...(reply ? { threadId: reply.threadId } : {}) };
    return name === "gmail_create_draft"
      ? api(gmail + "drafts", "POST", { message })
      : api(gmail + "messages/send", "POST", message);
  }
  if (name === "calendar_list_calendars") return api(base + "calendar/v3/users/me/calendarList");
  const events = base + "calendar/v3/calendars/" + id("calendarId") + "/events";
  if (name === "calendar_list_events")
    return api(
      events + "?singleEvents=true&timeMin=" + id("timeMin") + "&timeMax=" + id("timeMax"),
    );
  const event = {
    summary: get("summary"),
    ...(options.attendees?.length
      ? { attendees: options.attendees.map((email) => ({ email })) }
      : {}),
    ...(options.description ? { description: options.description } : {}),
    ...(options.location ? { location: options.location } : {}),
    start: { dateTime: get("start") },
    end: { dateTime: get("end") },
  };
  return name === "calendar_update_event"
    ? api(events + "/" + id("eventId"), "PATCH", event)
    : api(events + (options.attendees?.length ? "?sendUpdates=all" : ""), "POST", event);
}
const Token = Schema.Struct({
  access_token: Schema.String,
  refresh_token: Schema.String,
  expires: Schema.Number,
});
const decode = Schema.decodeUnknownEffect(Schema.fromJsonString(Token));
const random = () => NodeCrypto.randomBytes(32).toString("base64url");
const decodeMessages = Schema.decodeUnknownSync(
  Schema.Array(Schema.Struct({ id: Schema.String.check(Schema.isPattern(/^[a-zA-Z0-9_-]+$/)) })),
);
export const googlePrefix = "Google/";
export const googleCallbackPath = "/api/mattr/bots/google/oauth/callback";
const Credentials = Schema.Struct({
  clientId: Schema.String,
  clientSecret: Schema.String,
  redirectUri: Schema.optional(Schema.String),
});
/** The file Google Cloud offers when a web client is created. */
const DownloadedClient = Schema.Struct({
  web: Schema.Struct({
    client_id: Schema.String,
    client_secret: Schema.String,
    redirect_uris: Schema.optional(Schema.Array(Schema.String)),
  }),
});
const decodeCredentials = Schema.decodeUnknownEffect(
  Schema.fromJsonString(Schema.Union([Credentials, DownloadedClient])),
);
const localCredentials = Effect.gen(function* () {
  const { directory } = yield* ServerSecretStore;
  if (!directory) return;
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const file = path.join(directory, "matter-google-oauth.json");
  const info = yield* fs.stat(file);
  if (info.type !== "File") return;
  // Windows has no owner-only mode bits; the file there takes the data folder's own access rules.
  if ((yield* HostProcess.Platform) !== "win32" && (info.mode & 0o777) !== 0o600) return;
  const credentials = yield* decodeCredentials(yield* fs.readFileString(file));
  if (!("web" in credentials)) return credentials;
  const { client_id, client_secret, redirect_uris } = credentials.web;
  return { clientId: client_id, clientSecret: client_secret, redirectUri: redirect_uris?.[0] };
}).pipe(Effect.orElseSucceed(() => undefined));

export const makeGoogle = Effect.gen(function* () {
  const env = yield* HostProcess.Environment;
  const id = env.MATTER_GOOGLE_CLIENT_ID?.trim();
  const secret = env.MATTER_GOOGLE_CLIENT_SECRET?.trim();
  const uri = env.MATTER_GOOGLE_REDIRECT_URI?.trim();
  const local = id && secret && uri ? undefined : yield* localCredentials;
  const client_id = id && secret ? id : (local?.clientId.trim() ?? "");
  const client_secret = id && secret ? secret : (local?.clientSecret.trim() ?? "");
  const redirect = uri || local?.redirectUri?.trim();
  const configured = Boolean(client_id && client_secret);
  const pending = new Map<
    string,
    {
      bot: string;
      grant: MatterBotGoogleGrant;
      verifier: string;
      redirectUri: string;
      until: number;
    }
  >();
  const lock = yield* Semaphore.make(1);
  const { save, read, file, remove } = yield* vault;
  const exchange = Effect.fn("Google.exchange")(function* (params: Record<string, string>) {
    const now = yield* Clock.currentTimeMillis;
    return yield* Effect.tryPromise({
      catch: failed,
      try: async () => {
        const data = await request("https://oauth2.googleapis.com/token", {
          method: "POST",
          body: new URLSearchParams({ client_id, client_secret, ...params }),
        });
        const refresh_token = data.refresh_token ?? params.refresh_token;
        if (
          typeof data.access_token !== "string" ||
          typeof refresh_token !== "string" ||
          typeof data.expires_in !== "number"
        )
          throw bad();
        return {
          access_token: data.access_token,
          refresh_token,
          expires: now + data.expires_in * 1000,
        };
      },
    });
  });
  const access = Effect.fn("Google.access")(
    function* (bot: string, server: string) {
      const name = file(bot, server);
      const raw = yield* read(name);
      let token = yield* decode(raw);
      if (token.expires < (yield* Clock.currentTimeMillis) + 60000) {
        token = yield* exchange({
          grant_type: "refresh_token",
          refresh_token: token.refresh_token,
        });
        yield* save(name, token);
      }
      return token.access_token;
    },
    lock.withPermits(1),
    Effect.uninterruptible,
  );
  return {
    configured,
    owner: (state: string) => pending.get(state)?.bot,
    access,
    disconnect: (bot: string, server: string) => lock.withPermits(1)(remove(file(bot, server))),
    start: Effect.fn("Google.start")(function* (
      bot: string,
      grant: MatterBotGoogleGrant,
      origin?: string,
    ) {
      const callback =
        !redirect && origin && URL.canParse(origin) ? new URL(googleCallbackPath, origin) : null;
      if (callback?.hostname === "localhost") callback.hostname = "127.0.0.1";
      const redirect_uri = redirect || callback?.href;
      if (!configured || !redirect_uri) return yield* Effect.fail(bad());
      for (const [id, p] of pending)
        if (
          p.until < (yield* Clock.currentTimeMillis) ||
          (p.bot === bot && p.grant.service === grant.service)
        )
          pending.delete(id);
      const verifier = random(),
        state = random();
      pending.set(state, {
        bot,
        grant,
        verifier,
        redirectUri: redirect_uri,
        until: (yield* Clock.currentTimeMillis) + 600000,
      });
      const scope =
        grant.service === "gmail"
          ? "gmail.readonly" + (grant.access === "write" ? " " + base + "auth/gmail.compose" : "")
          : grant.access === "read"
            ? "calendar.readonly"
            : "calendar.events " + base + "auth/calendar.calendarlist.readonly";
      return (
        "https://accounts.google.com/o/oauth2/v2/auth?" +
        new URLSearchParams({
          client_id,
          redirect_uri,
          state,
          scope: "openid email " + base + "auth/" + scope,
          response_type: "code",
          access_type: "offline",
          prompt: "consent",
          code_challenge_method: "S256",
          code_challenge: NodeCrypto.createHash("sha256").update(verifier).digest("base64url"),
        })
      );
    }),
    finish: Effect.fn("Google.finish")(function* (bot: string, state: string, code: string) {
      const p = pending.get(state);
      if (!p || p.bot !== bot || p.until < (yield* Clock.currentTimeMillis))
        return yield* Effect.fail(bad());
      pending.delete(state);
      const token = yield* exchange({
        code,
        redirect_uri: p.redirectUri,
        grant_type: "authorization_code",
        code_verifier: p.verifier,
      });
      const user = yield* Effect.tryPromise({
        catch: failed,
        try: () =>
          request("https://openidconnect.googleapis.com/v1/userinfo", {
            headers: { Authorization: "Bearer " + token.access_token },
          }),
      });
      if (
        typeof user.email !== "string" ||
        user.email_verified !== true ||
        typeof user.sub !== "string"
      )
        return yield* Effect.fail(bad());
      const server = googlePrefix + p.grant.service + "/" + user.email + "/" + user.sub;
      yield* lock.withPermits(1)(save(file(bot, server), token));
      return { server, tools: googleTools(p.grant) };
    }),
  };
});

export class GoogleConnector extends Context.Service<
  GoogleConnector,
  Effect.Success<typeof makeGoogle>
>()("t3/matter/bots/connectors/googleOAuthConnector/GoogleConnector") {}
export const googleLayer = Layer.effect(GoogleConnector, makeGoogle);
