import { AuthOrchestrationOperateScope, AuthOrchestrationReadScope } from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import { HttpRouter, HttpServerRequest, HttpServerResponse } from "effect/http";
import { authenticateMediaRequest } from "../../../auth/http.ts";
import { SessionStore } from "../../../auth/SessionStore.ts";
import {
  authenticate,
  catchAuthErrors,
  json,
  readJson,
  INVALID_REQUEST,
} from "../../../bots/matterHttp.ts";
import { proxyWebSocket } from "../../../device/DeviceHubProxy.ts";
import { BotComputer } from "./BotComputer.ts";

const base = "/api/mattr/native-bots/:id/computer";
const assetBase = "/api/mattr/bot-computer-view";
const view = `<!doctype html><html><head><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="referrer" content="no-referrer"><style>html,body,#screen{margin:0;width:100%;height:100%;overflow:hidden;background:#141414}body{display:flex;flex-direction:column;color-scheme:light dark}#screen{min-height:0;flex:1}#typing:not([hidden]){display:flex;background:Canvas;padding-bottom:env(safe-area-inset-bottom)}#keys,#enter{font:16px system-ui;padding:10px 12px;border:0;border-radius:0}#keys{flex:1;min-width:0}#enter{color:LinkText;background:Canvas;min-width:54px}</style></head><body><div id="screen"></div><form id="typing" hidden><input id="keys" type="password" autocomplete="off" spellcheck="false" enterkeyhint="go"><button id="enter" type="submit"></button></form><script type="module">
import RFB from "./core/rfb.js";
const params = new URLSearchParams(location.hash.slice(1));
history.replaceState(null,"",location.pathname);
const url=new URL("/api/mattr/native-bots/"+encodeURIComponent(params.get("bot"))+"/computer/stream",location.href);
url.protocol=location.protocol==="https:"?"wss:":"ws:";
url.searchParams.set("wsTicket",params.get("ticket"));
const screen=new RFB(document.getElementById("screen"),url.href);
screen.scaleViewport=true;
screen.viewOnly=params.get("input")!=="1";
const keys=document.getElementById("keys");
if(!screen.viewOnly && matchMedia("(pointer: coarse)").matches){
  const typing=document.getElementById("typing");
  typing.hidden=false;
  document.getElementById("enter").textContent=params.get("enter") || "↵";
  typing.addEventListener("submit",event=>{event.preventDefault();screen.sendKey(0xff0d,"Enter");keys.blur()});
  keys.placeholder=params.get("keyboard");
  keys.setAttribute("aria-label",keys.placeholder);
  keys.addEventListener("beforeinput",event=>{
    if(event.isComposing)return;
    if(event.inputType==="deleteContentBackward")screen.sendKey(0xff08,"Backspace");
    else if(event.data)for(const ch of event.data)screen.sendKey(ch.codePointAt(0)>255 ? 0x1000000+ch.codePointAt(0):ch.codePointAt(0),"");
    event.preventDefault();
  });

}
screen.addEventListener("disconnect",()=>{parent.postMessage("matter-computer-disconnected","*");window.ReactNativeWebView?.postMessage("disconnected")});
</script></body></html>`;

const assets = HttpRouter.add(
  "GET",
  `${assetBase}/*`,
  Effect.gen(function* () {
    const request = yield* HttpServerRequest.HttpServerRequest;
    const path = request.url.split("?")[0]!.slice(assetBase.length + 1);
    if (path === "viewer")
      return HttpServerResponse.text(view, {
        contentType: "text/html",
        headers: {
          "referrer-policy": "no-referrer",
          "content-security-policy":
            "default-src 'none'; script-src 'self' 'unsafe-inline'; style-src 'unsafe-inline'; img-src data: blob:; connect-src 'self' ws: wss:",
        },
      });
    if (!/^(core|vendor)\/(?:[\w-]+\/)*[\w.-]+\.js$/.test(path))
      return HttpServerResponse.empty({ status: 404 });
    const fs = yield* FileSystem.FileSystem;
    return yield* fs.readFileString("/usr/share/novnc/" + path).pipe(
      Effect.map((js) => HttpServerResponse.text(js, { contentType: "text/javascript" })),
      Effect.orElseSucceed(() => HttpServerResponse.empty({ status: 404 })),
    );
  }),
);
const controlBody = Schema.Union([
  Schema.Struct({ take: Schema.Boolean }),
  Schema.Struct({ egress: Schema.NullOr(Schema.NonEmptyString) }),
]);
export const layer = Layer.unwrap(
  Effect.gen(function* () {
    const computer = yield* BotComputer;
    return Layer.mergeAll(
      assets,
      ...(["GET", "POST"] as const).map((method) =>
        HttpRouter.add(
          method,
          base,
          Effect.gen(function* () {
            const auth = yield* authenticate(
              method === "GET" ? AuthOrchestrationReadScope : AuthOrchestrationOperateScope,
            );
            const id = (yield* HttpRouter.params).id ?? "";
            yield* computer.allowed(id);
            if (method === "POST") {
              const input = yield* readJson(Schema.decodeUnknownEffect(controlBody));
              if (!input) return INVALID_REQUEST;
              if ("take" in input) yield* computer.changeControl(id, auth.sessionId, input.take);
              else yield* computer.setEgress(id, input.egress, auth.sessionId);
            }
            const { controller, site, egress } = yield* computer.state(id);
            return json({
              controller:
                controller === null
                  ? "bot"
                  : controller === auth.sessionId
                    ? "you"
                    : "another-device",
              site,
              egress,
              peers: yield* computer.peers,
            });
          }).pipe(
            Effect.catchTags({
              MatterBotError: (e) =>
                Effect.succeed(
                  json(
                    { error: e.reason },
                    e.reason === "conflict"
                      ? 409
                      : e.reason === "forbidden"
                        ? 403
                        : e.reason === "storage"
                          ? 500
                          : 404,
                  ),
                ),
            }),
            catchAuthErrors,
          ),
        ),
      ),
      HttpRouter.add(
        "GET",
        `${base}/stream`,
        Effect.gen(function* () {
          const request = yield* HttpServerRequest.HttpServerRequest;
          if (request.headers.upgrade?.toLowerCase() !== "websocket")
            return HttpServerResponse.empty({ status: 400 });
          const session = yield* authenticateMediaRequest(AuthOrchestrationOperateScope);
          const id = (yield* HttpRouter.params).id ?? "";
          const sessions = yield* SessionStore;
          const viewer = yield* computer.attach(id, session.sessionId, true);
          return yield* proxyWebSocket(request, viewer.url).pipe(
            Effect.raceFirst(
              Effect.raceFirst(
                viewer.stopped,
                sessions.awaitInvalidation(session.sessionId, session.proofKeyThumbprint),
              ).pipe(Effect.as(HttpServerResponse.empty())),
            ),
            Effect.orElseSucceed(() => HttpServerResponse.empty({ status: 502 })),
          );
        }).pipe(
          Effect.scoped,
          Effect.catchTags({
            MatterBotError: (e) =>
              Effect.succeed(
                json(
                  { error: e.reason },
                  e.reason === "forbidden" ? 403 : e.reason === "thread" ? 503 : 404,
                ),
              ),
          }),
          catchAuthErrors,
        ),
      ),
    );
  }),
);
