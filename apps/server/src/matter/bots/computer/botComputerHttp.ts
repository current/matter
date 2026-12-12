import {
  AuthAccessWriteScope,
  AuthOrchestrationOperateScope,
  AuthOrchestrationReadScope,
  MATTER_DESKTOP_FILE_BYTES,
  MatterDesktopFilename,
  MatterDesktopTransfer,
} from "@t3tools/contracts";
import * as ByteSize from "effect/ByteSize";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import {
  HttpIncomingMessage,
  HttpRouter,
  HttpServerRequest,
  HttpServerResponse,
} from "effect/http";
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
import type { MatterBotError } from "../MatterBotStore.ts";
import { BotComputer } from "./BotComputer.ts";
import { streamBotBrowser } from "./botBrowserStream.ts";
import { browserChrome, browserScript } from "./botBrowserViewer.ts";

const base = "/api/mattr/native-bots/:id/computer";
const assetBase = "/api/mattr/bot-computer-view";
export const computerViewerHtml = (
  portable: boolean,
) => `<!doctype html><html><head><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="referrer" content="no-referrer"><style>
:root{color-scheme:light dark;font:15px -apple-system,system-ui,sans-serif;--bar:light-dark(#f2f2f7,#1c1c1e);--track:light-dark(#e3e3e8,#38383a);--selected:light-dark(white,#636366);--ink:light-dark(#161618,#f4f4f6);--rule:light-dark(#d1d1d6,#48484a)}
html,body{margin:0;width:100%;height:100%;overflow:hidden;background:var(--bar);color:var(--ink)}
body{display:flex;flex-direction:column}#screen{min-height:0;flex:1;position:relative;overflow:hidden;background:#141414}#pan-surface{position:absolute;inset:0;touch-action:none;cursor:grab}
[hidden]{display:none!important}#tools{display:flex;justify-content:center;align-items:center;gap:8px;min-height:50px;border-top:1px solid var(--rule);padding:2px 8px max(2px,env(safe-area-inset-bottom));background:var(--bar)}
button,input{font:inherit;color:inherit}button{cursor:pointer;border:0;background:transparent;min-height:44px;min-width:44px;padding:0 9px}
#zoom,#typing{display:flex;align-items:center}#zoom{position:relative;isolation:isolate}#zoom:before{content:"";position:absolute;inset:6px 0;background:var(--track);border-radius:9px;z-index:-2}
#zoom button{font-size:14px;position:relative;padding:0 14px}#zoom button[aria-pressed=true]{font-weight:600}#zoom button[aria-pressed=true]:before{content:"";position:absolute;inset:8px 2px;background:var(--selected);border-radius:7px;box-shadow:0 1px 3px #0002;z-index:-1}
#pan[aria-pressed=true],#keyboard[aria-expanded=true]{color:light-dark(#0055bb,#88bbff)}button:disabled{opacity:.35}svg{vertical-align:middle;fill:none;stroke:currentColor;stroke-width:1.6;stroke-linecap:round;stroke-linejoin:round}#typing{flex:1;min-width:0;gap:6px}#keys{min-width:0;flex:1;border:1px solid var(--rule);background:var(--selected);border-radius:8px;padding:6px 10px;font-size:16px}
</style></head><body>${portable ? browserChrome : ""}<div id="screen"></div><div id="tools" hidden>
<div id="zoom" hidden><button id="fit"></button><button id="actual"></button></div>
<button id="pan" hidden><svg aria-hidden="true" width="22" height="22" viewBox="0 0 24 24"><path d="M12 2v20M2 12h20M8 6l4-4 4 4M8 18l4 4 4-4M6 8l-4 4 4 4M18 8l4 4-4 4"/></svg></button>
<form id="typing" hidden><input id="keys" type="password" autocomplete="off" autocapitalize="none" spellcheck="false" enterkeyhint="go"><button id="enter" type="submit"></button></form>
<button id="keyboard" hidden aria-expanded="false"><svg aria-hidden="true" width="24" height="22" viewBox="0 0 26 24"><rect x="1.5" y="5" width="23" height="14" rx="3"/><path d="M5 9h1m3 0h1m3 0h1m3 0h1m3 0h.1M5 12h1m3 0h1m3 0h1m3 0h1m3 0h.1M8 15h10"/></svg></button>
</div><script type="module">
${portable ? browserScript : 'import RFB from "./core/rfb.js";'}
const params = new URLSearchParams(location.hash.slice(1));
history.replaceState(null,"",location.pathname);
const url=new URL("/api/mattr/native-bots/"+encodeURIComponent(params.get("bot"))+"/computer/stream",location.href);
url.protocol=location.protocol==="https:"?"wss:":"ws:";
url.searchParams.set("wsTicket",params.get("ticket"));
if(params.get("apps")==="1")url.searchParams.set("apps","1");
const screen=new ${portable ? "BrowserView" : "RFB"}(document.getElementById("screen"),url.href);
screen.scaleViewport=true;
screen.viewOnly=params.get("input")!=="1";
const tools=document.getElementById("tools"), zoom=document.getElementById("zoom"), pan=document.getElementById("pan");
const mobile=params.has("actual");
const viewportOrigin=params.get("viewportOrigin");
if (mobile || viewportOrigin) {
  const fit=document.getElementById("fit"), actual=document.getElementById("actual");
  if(mobile){
    for (const button of [fit,actual]) button.textContent=params.get(button.id);
    pan.title=params.get("pan");
    pan.setAttribute("aria-label",pan.title);
    tools.hidden=zoom.hidden=pan.hidden=false;
  }
  const surface=document.getElementById("screen");
  const scroll=surface.querySelector("canvas").parentElement;
  const cover=document.createElement("div");
  cover.id="pan-surface";
  surface.append(cover);
  let enlarged=false, moving=false, origin;
  function center() {
    if(enlarged) scroll.scrollTo((scroll.scrollWidth-scroll.clientWidth)/2,(scroll.scrollHeight-scroll.clientHeight)/2-scroll.clientHeight*0.18);
  }
  const canvas=scroll.querySelector("canvas");
  new ResizeObserver(center).observe(canvas);
  let tappedY=null;
  canvas.addEventListener("pointerdown",event=>{
    if(enlarged && !moving) tappedY=event.clientY-canvas.getBoundingClientRect().top;
  },true);
  new ResizeObserver(()=>{
    if(enlarged && tappedY!==null && !document.getElementById("typing").hidden)
      scroll.scrollTop=tappedY-scroll.clientHeight/2;
  }).observe(surface);
  cover.onpointerdown=event=>{
    cover.setPointerCapture(event.pointerId);
    origin=[event.clientX,event.clientY,scroll.scrollLeft,scroll.scrollTop];
  };
  cover.onpointermove=event=>{
    if(origin) scroll.scrollTo(origin[2]+origin[0]-event.clientX,origin[3]+origin[1]-event.clientY);
  };
  cover.onpointerup=cover.onpointercancel=()=>{origin=undefined};
  function viewport(full, panMode, recenter=false) {
    enlarged=full;
    moving=full && panMode;
    screen.scaleViewport=!full;
    cover.hidden=!moving;
    fit.setAttribute("aria-pressed",String(!full));
    actual.setAttribute("aria-pressed",String(full));
    pan.setAttribute("aria-pressed",String(moving));
    pan.disabled=!full;
    if(recenter){tappedY=null;requestAnimationFrame(center)}
  }
  fit.onclick=()=>viewport(false,false);
  actual.onclick=()=>viewport(true,screen.viewOnly,true);
  pan.onclick=()=>viewport(true,!moving);
  viewport(mobile && !screen.viewOnly,false,true);
  if (!mobile && viewportOrigin && window.parent !== window) {
    window.addEventListener("message", event=>{
      if(event.source!==window.parent || event.origin!==viewportOrigin) return;
      if(event.data==="matter-computer-fit") viewport(false,false);
      if(event.data==="matter-computer-actual") viewport(true,false,!enlarged);
      if(event.data==="matter-computer-pan") viewport(true,true,!enlarged);
    });
    window.parent.postMessage("matter-computer-viewport",viewportOrigin);
  }
}
const keys=document.getElementById("keys");
if(!screen.viewOnly && (mobile || matchMedia("(pointer: coarse)").matches)){
  const typing=document.getElementById("typing"), keyboard=document.getElementById("keyboard");
  tools.hidden=keyboard.hidden=false;
  keys.placeholder=keyboard.title=params.get("keyboard");
  keys.setAttribute("aria-label",keys.placeholder);
  keyboard.setAttribute("aria-label",keys.placeholder);
  function setTyping(open){
    typing.hidden=!open;
    zoom.hidden=pan.hidden=open || !mobile;
    keyboard.setAttribute("aria-expanded",String(open));
    if(open) keys.focus();
    else {keys.value="";keys.blur()}
  }
  keyboard.onclick=()=>setTyping(typing.hidden);
  document.getElementById("enter").textContent=params.get("enter") || "↵";
  typing.onsubmit=event=>{event.preventDefault();screen.sendKey(0xff0d,"Enter");setTyping(false)};
  function sendText(value){
    for(const ch of value){
      const code=ch.codePointAt(0);
      screen.sendKey(code>255 ? 0x1000000+code:code,"");
    }
  }
  keys.addEventListener("beforeinput",event=>{
    if(event.isComposing || !event.cancelable)return;
    if(event.inputType==="deleteContentBackward")screen.sendKey(0xff08,"Backspace");
    else if(event.data)sendText(event.data);
    event.preventDefault();
  });
  keys.addEventListener("input",event=>{
    if(!event.isComposing && keys.value){sendText(keys.value);keys.value=""}
  });
}
screen.addEventListener("connect",()=>{parent.postMessage("matter-computer-connected","*");window.ReactNativeWebView?.postMessage("connected")});
screen.addEventListener("disconnect",()=>{parent.postMessage("matter-computer-disconnected","*");window.ReactNativeWebView?.postMessage("disconnected")});
</script></body></html>`;

const assets = (portable: boolean) =>
  HttpRouter.add(
    "GET",
    `${assetBase}/*`,
    Effect.gen(function* () {
      const request = yield* HttpServerRequest.HttpServerRequest;
      const path = request.url.split("?")[0]!.slice(assetBase.length + 1);
      if (path === "viewer")
        return HttpServerResponse.text(computerViewerHtml(portable), {
          contentType: "text/html",
          headers: {
            "referrer-policy": "no-referrer",
            "cache-control": "no-store",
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
  Schema.Struct({ recoverControl: Schema.NonEmptyString }),
  Schema.Struct({ awake: Schema.Boolean, closeApps: Schema.optionalKey(Schema.Boolean) }),
  Schema.Struct({ take: Schema.Boolean }),
  Schema.Struct({ egress: Schema.NullOr(Schema.NonEmptyString) }),
]);
const transferStatus: Partial<Record<MatterBotError["reason"], number>> = {
  conflict: 409,
  invalid_path: 400,
  invalid_request: 400,
  limit: 413,
  storage: 500,
  forbidden: 403,
};
const downloadRequest = Schema.Struct({ name: MatterDesktopFilename });
const documents = `${base}/documents` as const;

export const layer = Layer.unwrap(
  Effect.gen(function* () {
    const computer = yield* BotComputer;
    return Layer.mergeAll(
      assets(computer.mode === "browser"),
      ...(["list", "upload", "download"] as const).map((operation) =>
        HttpRouter.add(
          operation === "list" ? "GET" : "POST",
          operation === "list" ? documents : `${documents}/${operation}`,
          Effect.gen(function* () {
            const auth = yield* authenticate(AuthOrchestrationOperateScope);
            const id = (yield* HttpRouter.params).id ?? "";
            if (operation === "list") return json(yield* computer.listDocuments(id));
            if (operation === "download") {
              const request = yield* readJson(Schema.decodeUnknownEffect(downloadRequest));
              return request
                ? json(yield* computer.downloadDocument(id, request.name))
                : INVALID_REQUEST;
            }
            const upload = yield* readJson(Schema.decodeUnknownEffect(MatterDesktopTransfer));
            return upload
              ? json(yield* computer.uploadDocument(id, auth.sessionId, upload), 201)
              : INVALID_REQUEST;
          }).pipe(
            Effect.provideService(
              HttpIncomingMessage.MaxBodySize,
              ByteSize.bytes(
                operation === "upload" ? Math.ceil(MATTER_DESKTOP_FILE_BYTES / 3) * 4 + 4096 : 4096,
              ),
            ),
            Effect.catchTags({
              MatterBotError: ({ reason }) =>
                Effect.succeed(json({ error: reason }, transferStatus[reason] ?? 404)),
            }),
            catchAuthErrors,
          ),
        ),
      ),
      ...(["GET", "POST"] as const).map((method) =>
        HttpRouter.add(
          method,
          base,
          Effect.gen(function* () {
            const auth = yield* authenticate(
              method === "GET" ? AuthOrchestrationReadScope : AuthOrchestrationOperateScope,
            );
            const id = (yield* HttpRouter.params).id ?? "";
            const bot = yield* computer.allowed(id);
            if (method === "POST") {
              const input = yield* readJson(Schema.decodeUnknownEffect(controlBody));
              if (!input) return INVALID_REQUEST;
              if ("recoverControl" in input) {
                if (!auth.scopes.includes(AuthAccessWriteScope))
                  return json({ error: "forbidden" }, 403);
                yield* computer.changeControl(id, auth.sessionId, true, input.recoverControl);
              } else if ("awake" in input)
                yield* computer.power(id, auth.sessionId, input.awake, input.closeApps);
              else if ("take" in input)
                yield* computer.changeControl(id, auth.sessionId, input.take);
              else yield* computer.setEgress(id, input.egress, auth.sessionId);
            }
            const { controller, site, egress } = yield* computer.state(id);
            return json({
              botName: bot.name,
              ...computer.status(id),
              desktopApps:
                bot.grants.desktopApps === true && (yield* computer.desktopAppsAvailable),
              recoverControl:
                controller &&
                controller !== auth.sessionId &&
                auth.scopes.includes(AuthAccessWriteScope) &&
                auth.scopes.includes(AuthOrchestrationOperateScope)
                  ? yield* computer.recovery(id, controller)
                  : undefined,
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
                    e.reason === "thread"
                      ? 503
                      : e.reason === "conflict"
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
          const apps = new URL(request.url, "http://local").searchParams.get("apps") === "1";
          const viewer = yield* computer.attach(id, session.sessionId, true, apps);
          const stream = viewer.surface
            ? streamBotBrowser(request, viewer.surface, viewer.control)
            : proxyWebSocket(request, viewer.url);
          return yield* stream.pipe(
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
