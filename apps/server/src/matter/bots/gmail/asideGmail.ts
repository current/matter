// @effect-diagnostics globalJsonInEffect:off -- Aside's CLI exchanges JSON over stdin/stdout.
import * as HostProcess from "@t3tools/shared/HostProcess";
import * as Config from "effect/Config";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";
import * as Schema from "effect/Schema";
import * as ProcessRunner from "../../../processRunner.ts";

export class MatterBotGmailError extends Schema.TaggedError<MatterBotGmailError>()(
  "MatterBotGmailError",
  {
    reason: Schema.Literals([
      "disabled",
      "forbidden",
      "not_found",
      "sign_in",
      "unavailable",
      "storage",
      "invalid_request",
      "delivery_unknown",
    ]),
  },
) {}
export interface GmailMessage {
  readonly email: string;
  readonly to: string;
  readonly subject: string;
  readonly text: string;
  readonly replyToThreadId?: string;
}
export type GmailRequest =
  | { op: "discover" }
  | { op: "search"; email: string; query: string; offset: number }
  | { op: "read"; email: string; threadId: string }
  | ({ op: "draft" | "send" } & GmailMessage);

const Envelope = Schema.fromJsonString(
  Schema.Struct({
    run: Schema.Struct({
      error: Schema.NullOr(Schema.String),
      content: Schema.Array(Schema.Struct({ type: Schema.String, text: Schema.String })),
    }),
  }),
);

const decodeEnvelope = Schema.decodeUnknownEffect(Envelope);
const decodeResult = Schema.decodeUnknownEffect(Schema.fromJsonString(Schema.Unknown));

// Resolve the Gmail index on every call. It changes when the host signs in or out.
// Only this fixed program runs in Aside. Input goes through stdin, never argv or shell expansion.
const program = String.raw`
const accounts = await googleAccounts.list();
const address = a => a.email.toLowerCase();
const resolve = list => list.find(a => address(a) === input.email)?.accountId;
const run = async () => {
  if (input.op === "discover") return {emails:[...new Set(accounts.map(address))]};
  const uid = resolve(accounts);
  if (!Number.isInteger(uid)) return {error:"sign_in"};
  if (input.op === "search") {
    const page = await gmail.search(uid,input.query,{offset:input.offset});
    return {email:input.email,results:page.results.map(r=>({
      threadId:r.threadId,subject:r.subject.slice(0,998),timestamp:r.timestamp.toISOString(),isUnread:r.isUnread
    })),nextOffset:page.hasMore ? page.nextOffset : null};
  }
  if (input.op === "read") {
    const thread = await gmail.getThread(uid,input.threadId);
    return {email:input.email,threadId:thread.threadId,subject:thread.subject,
      messages:thread.messages.slice(-30).map(m=>({messageId:m.messageId,from:m.from.email,
        to:m.to.map(p=>p.email),timestamp:m.timestamp.toISOString(),body:m.body.slice(0,12000)}))};
  }
  const html = input.text.replaceAll("&","&amp;").replaceAll("<","&lt;").replaceAll(">","&gt;").replaceAll("\n","<br>");
  const reply = input.replyToThreadId;
  if (reply) {
    const original = await gmail.getThread(uid,reply);
    const latest = original.messages.at(-1);
    if (latest?.from.email.toLowerCase()!==input.to.toLowerCase() ||
      input.subject.replace(/^re:\s*/i,"")!==original.subject.replace(/^re:\s*/i,"") ||
      latest.labels.some(label=>label.toLowerCase()==="draft")) return {error:"invalid_request"};
  }
  const p = reply
    ? await gmail.openReplyComposer(uid,{threadId:reply,bodyHtml:html})
    : await gmail.openComposer(uid,{to:input.to,subject:input.subject,bodyHtml:html});
  try {
    const editor = p.locator('[contenteditable=true][role=textbox]:visible');
    await editor.waitFor({state:"visible",timeout:10000});
    const check = () => p.evaluate(expected=>{
      if (!location.pathname.startsWith("/mail/u/"+expected.uid+"/")) return false;
      const bodies = [...document.querySelectorAll('[contenteditable=true][role=textbox]')].filter(e=>e.getClientRects().length);
      if(bodies.length!==1)return false;
      const body = bodies[0];
      const box = body.closest('[role=dialog]') || body.closest("form")?.parentElement || document;
      const identity = document.querySelector('a[aria-label*="Google Account"]')?.getAttribute("aria-label")?.toLowerCase();
      if(!identity?.includes("("+expected.email+")"))return false;
      const sender = box.querySelector('input[name=from]')?.value;
      if(sender && sender.toLowerCase()!==expected.email)return false;
      const recipients = [...box.querySelectorAll('span[email]')].map(e=>e.getAttribute("email").toLowerCase());
      if(recipients.length!==1 || recipients[0]!==expected.to.toLowerCase())return false;
      if(!expected.replyToThreadId && box.querySelector('[name=subjectbox]')?.value!==expected.subject)return false;
      return body.innerText.replace(/\r\n/g,"\n").trimEnd()===expected.text.trimEnd() && !body.querySelector('img,iframe,object');
    },{...input,uid});
    if (!(await check())) return {error:"invalid_request"};
    if (input.op==="draft") {
      await p.getByText("Draft saved",{exact:true}).first().waitFor({state:"visible",timeout:12000});
      return {status:"draft"};
    }
    if(resolve(await googleAccounts.list())!==uid || !(await check()))return {error:"sign_in"};
    const send = p.locator('[role=button][data-tooltip^="Send "]:visible');
    if(await send.count()!==1)return {error:"unavailable"};
    const clickedAt = Date.now();
    await send.click({timeout:4000});
    if(reply)await p.getByText("Message sent",{exact:true}).first().waitFor({timeout:10000});
    else {
      // A closed composer alone is not proof of delivery. A matching new item in Sent is.
      if(!p.isClosed())await p.waitForEvent("close",{timeout:10000}).catch(()=>{});
      if (resolve(await googleAccounts.list())!==uid) throw Error("unconfirmed");
      const sent = await gmail.search(uid,"in:sent to:"+input.to+" after:"+Math.floor(clickedAt/1000));
      if(!sent.results.some(r=>r.subject===input.subject && r.timestamp.valueOf()>=clickedAt-1000 &&
        r.participants.some(person=>person.email.toLowerCase()===input.to.toLowerCase())))throw Error("unconfirmed");
    }
    return {status:"sent"};
  } finally {
    await closeTab(p).catch(()=>{});
  }
};
let result = await run();
if(input.op!=="discover" && input.op!=="send" && resolve(await googleAccounts.list())!==resolve(accounts))result={error:"sign_in"};
console.log("matter-gmail:"+JSON.stringify(result));
`;

export const gmailProgram = (input: GmailRequest) =>
  `const input = ${JSON.stringify(input)};\n${program}`;

export const makeAsideGmail = Effect.gen(function* () {
  const processes = yield* ProcessRunner.ProcessRunner;
  const home = yield* HostProcess.HomeDirectory;
  const path = yield* Path.Path;
  const fs = yield* FileSystem.FileSystem;
  const paths = yield* Config.String("PATH").pipe(
    Config.withDefault(""),
    Effect.orElseSucceed(() => ""),
  );
  return Effect.fn("AsideGmail.call")(function* <A, I>(
    input: GmailRequest,
    schema: Schema.Codec<A, I>,
  ) {
    const unavailable = new MatterBotGmailError({ reason: "unavailable" });
    const failure =
      input.op === "send" ? new MatterBotGmailError({ reason: "delivery_unknown" }) : unavailable;
    let binary: string | undefined;
    for (const dir of [
      path.join(home, ".local", "bin"),
      ...paths.split(":").filter((d) => path.isAbsolute(d)),
    ]) {
      const candidate = path.join(dir, "aside");
      if (yield* fs.exists(candidate).pipe(Effect.orElseSucceed(() => false))) {
        binary = candidate;
        break;
      }
    }
    if (!binary) return yield* unavailable;
    const out = yield* processes
      .run({
        command: binary,
        args: [
          "repl",
          "--host",
          "local",
          "--agent",
          "other",
          "--title",
          "Matter Bots · Gmail",
          "--json",
          "--file",
          "-",
        ],
        stdin: gmailProgram(input),
        cwd: home,
        timeout: "60 seconds",
        maxOutputBytes: 4_000_000,
      })
      .pipe(Effect.mapError(() => failure));
    if (out.code !== 0) return yield* failure;
    const envelope = yield* decodeEnvelope(out.stdout).pipe(Effect.mapError(() => failure));
    const line = envelope.run.content
      .flatMap((c) => c.text.split("\n"))
      .findLast((l) => l.startsWith("matter-gmail:"));
    if (!line || envelope.run.error !== null) return yield* failure;
    const payload = yield* decodeResult(line.slice("matter-gmail:".length)).pipe(
      Effect.mapError(() => failure),
    );
    if (typeof payload === "object" && payload && "error" in payload) {
      if (
        payload.error === "sign_in" ||
        payload.error === "invalid_request" ||
        payload.error === "unavailable"
      )
        return yield* new MatterBotGmailError({ reason: payload.error });
      return yield* failure;
    }
    return yield* Schema.decodeUnknownEffect(schema)(payload).pipe(Effect.mapError(() => failure));
  });
});
