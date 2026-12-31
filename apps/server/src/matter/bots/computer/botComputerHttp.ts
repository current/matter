import {
  AuthAccessWriteScope,
  AuthOrchestrationOperateScope,
  AuthOrchestrationReadScope,
} from "@t3tools/contracts/auth";
import {
  MATTER_BOT_COMPUTER_STEP_LIMIT,
  MATTER_BOT_COMPUTER_STEP_RETENTION_DAYS,
  type MatterBotComputerSteps,
} from "@t3tools/contracts/matterBotComputerSteps";
import {
  MATTER_DESKTOP_FILE_BYTES,
  MatterDesktopArchiveRequest,
  MatterDesktopDeleteRequest,
  MatterDesktopFilename,
  MatterDesktopTransfer,
} from "@t3tools/contracts/matterNativeBots";
import { DOCUMENT_ARCHIVE_MIME, documentArchiveName } from "@t3tools/shared/matterDocumentArchive";
import * as ByteSize from "effect/ByteSize";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as HttpIncomingMessage from "effect/http/HttpIncomingMessage";
import * as HttpRouter from "effect/http/HttpRouter";
import * as HttpServerRequest from "effect/http/HttpServerRequest";
import * as HttpServerResponse from "effect/http/HttpServerResponse";
import { authenticateMediaRequest } from "../../../auth/http.ts";
import { SessionStore } from "../../../auth/SessionStore.ts";
import {
  authenticate,
  catchAuthErrors,
  json,
  readJson,
  readQuery,
  INVALID_REQUEST,
} from "../../../bots/matterHttp.ts";
import { proxyWebSocket } from "../../../device/DeviceHubProxy.ts";
import type { MatterBotError } from "../MatterBotStore.ts";
import { BotComputer } from "./BotComputer.ts";
import { archiveScopes, transferScopes } from "./documentTransfer.ts";
import { streamBotBrowser } from "./botBrowserStream.ts";
import { browserChrome, browserScript } from "./botBrowserViewer.ts";
import { phoneTextScript } from "./botComputerPhone.ts";
import { isStepId, sessionDigest, type StepQuery } from "./botStepFrames.ts";

const base = "/api/mattr/native-bots/:id/computer";
const assetBase = "/api/mattr/bot-computer-view";
export const computerViewerHtml = (
  portable: boolean,
) => `<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="referrer" content="no-referrer"><style>
:root{color-scheme:light dark;font:15px -apple-system,system-ui,sans-serif;--bar:light-dark(#f2f2f7,#1c1c1e);--track:light-dark(#e3e3e8,#38383a);--selected:light-dark(white,#636366);--ink:light-dark(#161618,#f4f4f6);--rule:light-dark(#d1d1d6,#48484a)}
html,body{margin:0;width:100%;height:100%;overflow:hidden;background:var(--bar);color:var(--ink)}
body{display:flex;flex-direction:column}#screen{min-height:0;flex:1;position:relative;overflow:hidden;background:#141414}#pan-surface{position:absolute;inset:0;touch-action:none;cursor:grab}
[hidden]{display:none!important}#tools{display:flex;justify-content:center;align-items:center;gap:8px;min-height:50px;border-top:1px solid var(--rule);padding:2px 8px max(2px,env(safe-area-inset-bottom));background:var(--bar)}
button,input{font:inherit;color:inherit}button{cursor:pointer;border:0;background:transparent;min-height:44px;min-width:44px;padding:0 9px}
#zoom,#typing{display:flex;align-items:center}#zoom{position:relative;isolation:isolate}#zoom:before{content:"";position:absolute;inset:6px 0;background:var(--track);border-radius:9px;z-index:-2}
#zoom button{font-size:14px;position:relative;padding:0 14px}#zoom button[aria-pressed=true]{font-weight:600}#zoom button[aria-pressed=true]:before{content:"";position:absolute;inset:8px 2px;background:var(--selected);border-radius:7px;box-shadow:0 1px 3px #0002;z-index:-1}
#pan[aria-pressed=true],#keyboard[aria-expanded=true]{color:light-dark(#0055bb,#88bbff)}button:disabled{opacity:.35}svg{vertical-align:middle;fill:none;stroke:currentColor;stroke-width:1.6;stroke-linecap:round;stroke-linejoin:round}#typing{flex:1;min-width:0;gap:6px}#keys{min-width:0;flex:1;border:1px solid var(--rule);background:var(--selected);border-radius:8px;padding:6px 10px;font-size:16px}
#trackpad[aria-pressed=true]{color:light-dark(#0055bb,#88bbff)}
#trackpad[aria-pressed=true]:before{content:"";position:absolute;inset:6px 0;background:var(--track);border-radius:9px;z-index:-1}
#trackpad{position:relative;isolation:isolate;font-size:14px}#trackpad svg{display:none}
#guide{display:flex;align-items:center;justify-content:center;gap:6px;padding:2px 8px 2px 14px;border-top:1px solid var(--rule);font-size:13px;line-height:1.3}
#guide span{max-width:36em}#center-pointer{color:light-dark(#0055bb,#88bbff)}
#pad{position:absolute;inset:0;touch-action:none;-webkit-touch-callout:none;-webkit-user-select:none;user-select:none}
#cursor{position:absolute;width:20px;height:20px;transform:translate(-50%,-50%);border:2px solid white;box-shadow:0 0 0 1px #000b,inset 0 0 0 1px #000b;border-radius:50%;pointer-events:none}
#cursor:after{content:"";position:absolute;inset:8px;border-radius:50%;background:white;box-shadow:0 0 0 1px black}
#tools{flex:none}#zoom,#enter{min-width:0}#zoom button,#trackpad,#enter{overflow-wrap:anywhere}#enter{max-width:40%}
@media(max-width:420px){#tools{gap:3px;padding-inline:4px}#zoom button,#trackpad{padding:0 7px}}
@media(max-width:359px){#trackpad svg{display:inline}#trackpad span{display:none}}
</style></head><body>${portable ? browserChrome : ""}<div id="screen"></div>
<div id="guide" hidden><span></span><button id="center-pointer"><svg aria-hidden="true" width="22" height="22" viewBox="0 0 24 24"><circle cx="12" cy="12" r="8"/><circle cx="12" cy="12" r="2"/><path d="M12 1v5m0 12v5M1 12h5m12 0h5"/></svg></button></div>
<div id="tools" hidden>
<div id="zoom" hidden><button id="fit"></button><button id="actual"></button></div>
<button id="pan" hidden><svg aria-hidden="true" width="22" height="22" viewBox="0 0 24 24"><path d="M12 2v20M2 12h20M8 6l4-4 4 4M8 18l4 4 4-4M6 8l-4 4 4 4M18 8l4 4-4 4"/></svg></button>
<button id="trackpad" hidden aria-pressed="false" aria-describedby="guide"><svg aria-hidden="true" width="22" height="22" viewBox="0 0 24 24"><path d="M5 3l15 11-7 1-4 6Z"/></svg><span></span></button>
<form id="typing" hidden><input id="keys" type="password" autocomplete="off" autocapitalize="none" spellcheck="false" enterkeyhint="go"><button id="enter" type="submit"></button></form>
<button id="keyboard" hidden aria-expanded="false"><svg aria-hidden="true" width="24" height="22" viewBox="0 0 26 24"><rect x="1.5" y="5" width="23" height="14" rx="3"/><path d="M5 9h1m3 0h1m3 0h1m3 0h1m3 0h.1M5 12h1m3 0h1m3 0h1m3 0h1m3 0h.1M8 15h10"/></svg></button>
</div><script type="module">
${portable ? browserScript : 'import RFB from "./core/rfb.js";'}
const params = new URLSearchParams(location.hash.slice(1));
history.replaceState(null,"",location.pathname);
const url=new URL("/api/mattr/native-bots/"+encodeURIComponent(params.get("bot"))+"/computer/stream",location.href);
url.protocol=location.protocol==="https:"?"wss:":"ws:";
url.searchParams.set("wsTicket",params.get("ticket"));
if(params.get("input")!=="1")url.searchParams.set("watch","1");
if(params.get("apps")==="1")url.searchParams.set("apps","1");
const phoneText=params.get("phoneText")==="1" && params.get("input")==="1" && params.has("actual") &&
  window.top===window && typeof window.ReactNativeWebView?.postMessage==="function";
if(phoneText)url.searchParams.set("phoneText","1");
const screen=new ${portable ? "BrowserView" : "RFB"}(document.getElementById("screen"),url.href);
screen.scaleViewport=true;
screen.viewOnly=params.get("input")!=="1";
const tools=document.getElementById("tools"), zoom=document.getElementById("zoom"), pan=document.getElementById("pan");
const mobile=params.has("actual");
const trackpad=document.getElementById("trackpad"), guide=document.getElementById("guide");
const gestures=params.get("gestures");
const hasPad=mobile && !screen.viewOnly && params.has("trackpad") && !!gestures;
let connected=false, padActive=false, gesture, tappedY=null;
function cancelGesture(){gesture=null}
function setPad(active){
  cancelGesture();
  screen.cancelTouch?.();
  padActive=active;
  tappedY=null;
  trackpad.setAttribute("aria-pressed",String(active));
  document.getElementById("pad").hidden=guide.hidden=!active;
}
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
  let enlarged=false, moving=false, origin, positionPointer;
  function center() {
    if(padActive) return positionPointer(true);
    if(enlarged) scroll.scrollTo((scroll.scrollWidth-scroll.clientWidth)/2,(scroll.scrollHeight-scroll.clientHeight)/2-scroll.clientHeight*0.18);
  }
  const canvas=scroll.querySelector("canvas");
  new ResizeObserver(center).observe(canvas);
  canvas.addEventListener("pointerdown",event=>{
    if(enlarged && !moving) tappedY=event.clientY-canvas.getBoundingClientRect().top;
  },true);
  new ResizeObserver(()=>{
    cancelGesture();
    if(padActive) return positionPointer();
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
    cancelGesture();
    if(panMode && padActive) setPad(false);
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
  if(hasPad){
    const pad=document.createElement("div"), cursor=document.createElement("div");
    pad.id="pad";
    cursor.id="cursor";
    pad.hidden=true;
    pad.append(cursor);
    surface.append(pad);
    const reset=document.getElementById("center-pointer");
    trackpad.hidden=false;
    trackpad.querySelector("span").textContent=trackpad.title=params.get("trackpad");
    trackpad.setAttribute("aria-label",trackpad.title);
    reset.setAttribute("aria-label",reset.title=params.get("centerPointer"));
    guide.querySelector("span").textContent=gestures;

    // Keep the target in framebuffer coordinates across Fit, rotation and the keyboard.
    let x=0, y=0;
    const clamp=(value,max)=>Math.max(0,Math.min(max,value));
    // noVNC consumes integer MouseEvent coordinates. BrowserView accepts framebuffer pixels.
    const pixel=screen.trackpadPoint ? value=>value : Math.round;
    function point(){
      const box=canvas.getBoundingClientRect();
      return {
        clientX:pixel(box.left+x*box.width/canvas.width),
        clientY:pixel(box.top+y*box.height/canvas.height)
      };
    }
    positionPointer=(center=false)=>{
      const bounds=pad.getBoundingClientRect();
      if(!bounds.width || !bounds.height) return;
      const p=point();
      const dx=p.clientX-bounds.left, dy=p.clientY-bounds.top;
      const edge=(v,size)=>center?v-size/2:v-Math.max(18,Math.min(size-18,v));
      scroll.scrollBy(edge(dx,bounds.width),edge(dy,bounds.height));
      const target=point();
      cursor.style.left=target.clientX-bounds.left+"px";
      cursor.style.top=target.clientY-bounds.top+"px";
    };
    function resetPointer(){
      cancelGesture();
      const box=canvas.getBoundingClientRect(), bounds=pad.getBoundingClientRect();
      if(!box.width || !box.height) return;
      x=clamp((bounds.left+bounds.width/2-box.left)*canvas.width/box.width,canvas.width-1);
      y=clamp((bounds.top+bounds.height/2-box.top)*canvas.height/box.height,canvas.height-1);
      positionPointer();
    }
    reset.onclick=resetPointer;
    trackpad.onclick=()=>{
      if(!connected || screen.viewOnly)return;
      if(moving) viewport(true,false);
      setPad(!padActive);
      if(padActive) resetPointer();
    };
    const ready=()=>connected && !screen.viewOnly && padActive && !document.hidden && pad.clientHeight>0;
    pad.oncontextmenu=event=>event.preventDefault();
    function locationOf(touches){
      const [a,b=a]=touches;
      return {x:(a.clientX+b.clientX)/2,y:(a.clientY+b.clientY)/2};
    }
    function sendPoint(button,extra){
      if(screen.trackpadPoint)return screen.trackpadPoint(button,x,y,extra);
      if(button==="move")return canvas.dispatchEvent(new MouseEvent("mousemove",point()));
      if(button==="wheel")return canvas.dispatchEvent(new WheelEvent("wheel",{...point(),deltaX:extra.dx,deltaY:extra.dy}));
      const right=button==="right";
      const init={...point(),button:right?2:0,bubbles:true,cancelable:true};
      // noVNC captures mouseup at the window during a press. Release in the same turn.
      try {
        canvas.dispatchEvent(new MouseEvent("mousedown",{...init,buttons:right?2:1}));
      } finally {
        if(window.dispatchEvent(new MouseEvent("mouseup",init)))
          canvas.dispatchEvent(new MouseEvent("mouseup",init));
      }
    }
    pad.ontouchstart=event=>{
      event.preventDefault();
      gesture=ready() && event.touches.length<=2
        ? {...locationOf(event.touches),start:event.timeStamp,scroll:event.touches.length===2,moved:false}
        : null;
    };
    pad.ontouchmove=event=>{
      event.preventDefault();
      if(!gesture || !ready()) return cancelGesture();
      const touch=locationOf(event.touches), dx=touch.x-gesture.x, dy=touch.y-gesture.y;
      if(!gesture.moved && Math.hypot(dx,dy)<4) return;
      gesture.moved=true;
      gesture.x=touch.x;
      gesture.y=touch.y;
      if(gesture.scroll)return sendPoint("wheel",{dx:-dx,dy:-dy});
      x=clamp(x+dx,canvas.width-1);
      y=clamp(y+dy,canvas.height-1);
      positionPointer();
      sendPoint("move");
    };
    pad.ontouchcancel=cancelGesture;
    pad.ontouchend=event=>{
      event.preventDefault();
      const tap=gesture;
      cancelGesture();
      if(!ready() || !tap || tap.scroll || tap.moved || event.touches.length) return;
      const touch=event.changedTouches[0];
      if(Math.hypot(touch.clientX-tap.x,touch.clientY-tap.y)>=4) return;
      sendPoint(event.timeStamp-tap.start>=550?"right":"tap");
    };
    window.addEventListener("blur",cancelGesture);
    window.addEventListener("pagehide",cancelGesture);
    document.addEventListener("visibilitychange",cancelGesture);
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
function sendText(value){
  for(const ch of value){
    const code=ch.codePointAt(0);
    screen.sendKey(code>255 ? 0x1000000+code:code,"");
  }
}
if(!screen.viewOnly && (mobile || matchMedia("(pointer: coarse)").matches)){
  const typing=document.getElementById("typing"), keyboard=document.getElementById("keyboard");
  tools.hidden=keyboard.hidden=false;
  keys.placeholder=keyboard.title=params.get("keyboard");
  keys.setAttribute("aria-label",keys.placeholder);
  keyboard.setAttribute("aria-label",keys.placeholder);
  function setTyping(open){
    cancelGesture();
    typing.hidden=!open;
    trackpad.hidden=open || !hasPad;
    guide.hidden=open || !padActive;
    zoom.hidden=pan.hidden=open || !mobile;
    keyboard.setAttribute("aria-expanded",String(open));
    if(open) keys.focus();
    else {keys.value="";keys.blur()}
  }
  keyboard.onclick=()=>setTyping(typing.hidden);
  document.getElementById("enter").textContent=params.get("enter") || "↵";
  typing.onsubmit=event=>{event.preventDefault();screen.sendKey(0xff0d,"Enter");setTyping(false)};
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
screen.addEventListener("connect",()=>{connected=true;parent.postMessage("matter-computer-connected","*");window.ReactNativeWebView?.postMessage("connected")});
screen.addEventListener("disconnect",()=>{
  connected=false;
  if(padActive)setPad(false);
  parent.postMessage("matter-computer-disconnected","*");
  window.ReactNativeWebView?.postMessage("disconnected");
});
${phoneTextScript}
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
const transferError = ({ reason }: MatterBotError) =>
  Effect.succeed(json({ error: reason }, transferStatus[reason] ?? 404));
const downloadRequest = Schema.Struct({ name: MatterDesktopFilename });
const computerError = (e: MatterBotError) =>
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
  );
const instant = (value: string | null) => {
  if (value === null) return undefined;
  const at = Date.parse(value);
  return Number.isFinite(at) ? at : null;
};
const stepQuery = (params: URLSearchParams): StepQuery | null => {
  const since = instant(params.get("since"));
  const until = instant(params.get("until"));
  const limit = params.has("limit") ? Number(params.get("limit")) : 200;
  const kinds = params.get("kinds")?.split(",");
  if (
    since === null ||
    until === null ||
    !Number.isInteger(limit) ||
    limit < 1 ||
    kinds?.some((kind) => kind !== "browser" && kind !== "control")
  )
    return null;
  return {
    threadId: params.get("threadId") || undefined,
    since,
    until,
    kinds: kinds && new Set(kinds as Array<"browser" | "control">),
    limit: Math.min(limit, MATTER_BOT_COMPUTER_STEP_LIMIT),
  };
};
// Frames and thumbnails are for people. An agent's MCP session never reads them.
const viewerAuth = Effect.gen(function* () {
  const auth = yield* authenticate(AuthOrchestrationOperateScope);
  return auth.subject === "mcp-client" ? null : auth;
});
const documents = `${base}/documents` as const;

export const layer = Layer.unwrap(
  Effect.gen(function* () {
    const computer = yield* BotComputer;
    return Layer.mergeAll(
      assets(computer.mode === "browser"),
      HttpRouter.add(
        "GET",
        "/api/mattr/native-bots/computer/document-transfer",
        Effect.gen(function* () {
          const auth = yield* authenticate(...transferScopes);
          return json(yield* computer.documentTransferAvailable(auth));
        }).pipe(Effect.catchTags({ MatterBotError: transferError }), catchAuthErrors),
      ),
      HttpRouter.add(
        "POST",
        `${documents}/archive`,
        Effect.gen(function* () {
          const auth = yield* authenticate(...archiveScopes);
          const id = (yield* HttpRouter.params).id ?? "";
          const request = yield* readJson(Schema.decodeUnknownEffect(MatterDesktopArchiveRequest));
          if (!request) return INVALID_REQUEST;
          const bytes = yield* computer.archiveDocuments(auth, id, request);
          return HttpServerResponse.uint8Array(bytes, {
            contentType: DOCUMENT_ARCHIVE_MIME,
            headers: {
              "cache-control": "private, no-store",
              "content-disposition": `attachment; filename="${documentArchiveName()}"`,
              "content-security-policy": "sandbox",
              "x-content-type-options": "nosniff",
            },
          });
        }).pipe(
          Effect.provideService(HttpIncomingMessage.MaxBodySize, ByteSize.bytes(16 * 1024)),
          Effect.catchTags({ MatterBotError: transferError }),
          catchAuthErrors,
        ),
      ),
      HttpRouter.add(
        "POST",
        `${documents}/delete`,
        Effect.gen(function* () {
          const auth = yield* viewerAuth;
          if (!auth) return json({ error: "forbidden" }, 403);
          const id = (yield* HttpRouter.params).id ?? "";
          const request = yield* readJson(Schema.decodeUnknownEffect(MatterDesktopDeleteRequest));
          if (!request) return INVALID_REQUEST;
          return json(yield* computer.deleteDocument(id, auth.sessionId, request));
        }).pipe(
          Effect.provideService(HttpIncomingMessage.MaxBodySize, ByteSize.bytes(4096)),
          Effect.catchTags({ MatterBotError: transferError }),
          catchAuthErrors,
        ),
      ),
      ...([documents, `${documents}/move`] as const).flatMap((path) =>
        (["list", "upload", "download"] as const).map((operation) =>
          HttpRouter.add(
            operation === "list" ? "GET" : "POST",
            operation === "list" ? path : `${path}/${operation}`,
            Effect.gen(function* () {
              const move = path !== documents;
              const auth = yield* move
                ? authenticate(...transferScopes)
                : authenticate(AuthOrchestrationOperateScope);
              const id = (yield* HttpRouter.params).id ?? "";
              if (operation === "list")
                return json(
                  yield* move
                    ? computer.moveDocuments(auth, id, { type: "list" })
                    : computer.listDocuments(
                        id,
                        auth.subject !== "mcp-client" &&
                          auth.scopes.includes(AuthOrchestrationReadScope),
                      ),
                );
              if (operation === "download") {
                const request = yield* readJson(Schema.decodeUnknownEffect(downloadRequest));
                if (!request) return INVALID_REQUEST;
                return json(
                  yield* move
                    ? computer.moveDocuments(auth, id, { type: "download", name: request.name })
                    : computer.downloadDocument(id, request.name),
                );
              }
              const upload = yield* readJson(Schema.decodeUnknownEffect(MatterDesktopTransfer));
              if (!upload) return INVALID_REQUEST;
              return json(
                yield* move
                  ? computer.moveDocuments(auth, id, { type: "upload", file: upload })
                  : computer.uploadDocument(id, auth.sessionId, upload),
                201,
              );
            }).pipe(
              Effect.provideService(
                HttpIncomingMessage.MaxBodySize,
                ByteSize.bytes(
                  operation === "upload"
                    ? Math.ceil(MATTER_DESKTOP_FILE_BYTES / 3) * 4 + 4096
                    : 4096,
                ),
              ),
              Effect.catchTags({ MatterBotError: transferError }),
              catchAuthErrors,
            ),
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
              ...(yield* computer.details(id)),
              desktopApps:
                bot.grants.desktopApps === true && (yield* computer.desktopAppsAvailable),
              documents: true,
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
          }).pipe(Effect.catchTags({ MatterBotError: computerError }), catchAuthErrors),
        ),
      ),
      HttpRouter.add(
        "GET",
        `${base}/frames`,
        Effect.gen(function* () {
          const auth = yield* viewerAuth;
          if (!auth) return json({ error: "forbidden" }, 403);
          const id = (yield* HttpRouter.params).id ?? "";
          yield* computer.allowed(id);
          const query = stepQuery(yield* readQuery);
          if (!query) return INVALID_REQUEST;
          const reader = sessionDigest(auth.sessionId);
          const stored = yield* computer.listSteps(id, query);
          return json({
            steps: stored.map(({ controller, bytes: _bytes, ...step }) =>
              controller === undefined
                ? step
                : { ...step, by: controller === reader ? "you" : "another-device" },
            ),
            retentionDays: MATTER_BOT_COMPUTER_STEP_RETENTION_DAYS,
          } satisfies MatterBotComputerSteps);
        }).pipe(Effect.catchTags({ MatterBotError: computerError }), catchAuthErrors),
      ),
      HttpRouter.add(
        "GET",
        `${base}/frames/:stepId`,
        Effect.gen(function* () {
          const auth = yield* viewerAuth;
          if (!auth) return json({ error: "forbidden" }, 403);
          const { id = "", stepId = "" } = yield* HttpRouter.params;
          yield* computer.allowed(id);
          if (!isStepId(stepId)) return HttpServerResponse.empty({ status: 404 });
          const jpeg = yield* computer.stepFrame(id, stepId);
          if (!jpeg) return HttpServerResponse.empty({ status: 404 });
          return HttpServerResponse.uint8Array(jpeg, {
            contentType: "image/jpeg",
            headers: {
              "cache-control": "private, max-age=604800, immutable",
              "x-content-type-options": "nosniff",
              "content-security-policy": "sandbox",
            },
          });
        }).pipe(Effect.catchTags({ MatterBotError: computerError }), catchAuthErrors),
      ),
      HttpRouter.add(
        "GET",
        `${base}/thumbnail`,
        Effect.gen(function* () {
          const auth = yield* viewerAuth;
          if (!auth) return json({ error: "forbidden" }, 403);
          const id = (yield* HttpRouter.params).id ?? "";
          yield* computer.allowed(id);
          return json(yield* computer.thumbnail(id));
        }).pipe(Effect.catchTags({ MatterBotError: computerError }), catchAuthErrors),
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
          const params = new URL(request.url, "http://local").searchParams;
          const viewer = yield* computer.attach(
            id,
            session.sessionId,
            params.get("watch") !== "1",
            params.get("apps") === "1",
          );
          const phoneText = params.get("phoneText") === "1";
          if (phoneText && !viewer.control) return HttpServerResponse.empty({ status: 403 });
          const stream = viewer.surface
            ? streamBotBrowser(request, viewer.surface, viewer.control, phoneText)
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
