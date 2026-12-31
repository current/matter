import type { CanvasWork } from "@t3tools/contracts/matterDesign/canvasLibrary";
import type { DesignFrame } from "@t3tools/contracts/matterDesign/designCanvas";
import { DESIGN_LAYER_ATTRIBUTE } from "@t3tools/shared/matterDesign/designCanvasLayers";
import { useEffect, useEffectEvent, useId, useRef, useState, useSyncExternalStore } from "react";
import { ActivityIndicator, StyleSheet, View, type ColorValue } from "react-native";
import { WebView, type WebViewMessageEvent } from "react-native-webview";

import { useControlTheme } from "../../../../components/ui/useControlTheme";
import { webViewDecelerationRate } from "../../../../lib/webViewDecelerationRate";
import { loadDesignAssets } from "../api/matterDesign";
import { MSymbol } from "../ui/MSymbol";
import type { useMatterMarkup } from "../ui/tokens";
import type { DesignPin } from "./canvasPresentation";
import {
  designFrameAssetIds,
  designFrameDocument,
  type LoadedDesignAsset,
} from "./designFrameHtml";

type FrameWork = Pick<CanvasWork, "id" | "assets" | "tokens" | "tokenLibraries" | "tokenModes">;
type FrameLayers = Pick<DesignFrame, "layers" | "style" | "width" | "height">;

const NO_ASSETS: ReadonlyMap<string, LoadedDesignAsset> = new Map();
/** The viewer's room around the frame at the fitted scale, in points. */
export const DESIGN_VIEWER_MARGIN = 20;

/** Loads the images and fonts a frame draws with; null until they are in. */
function useFrameAssets(environmentId: string, work: FrameWork, frame: FrameLayers) {
  const ids = designFrameAssetIds(work, frame);
  const key = `${environmentId}\n${work.id}\n${ids.join(",")}`;
  const [loaded, setLoaded] = useState<{
    readonly key: string;
    readonly assets: ReadonlyMap<string, LoadedDesignAsset>;
  } | null>(null);
  const read = useEffectEvent(() => loadDesignAssets(environmentId, work, ids));
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- reads the frame's asset bytes over the machine's connection
  useEffect(() => {
    if (ids.length === 0) return;
    let cancelled = false;
    void read().then((assets) => {
      if (!cancelled) setLoaded({ key, assets });
    });
    return () => {
      cancelled = true;
    };
  }, [key, ids.length]);
  if (ids.length === 0) return NO_ASSETS;
  return loaded?.key === key ? loaded.assets : null;
}

// Thumbnails in mount order; only the first few draw. Virtualized grids mount about a screenful
// anyway, but a 6-column iPad grid with overscan could otherwise hold dozens of WebViews.
const LIVE_THUMBNAILS = 18;
let thumbnailOrder: readonly string[] = [];
const thumbnailListeners = new Set<() => void>();
const setThumbnailOrder = (next: readonly string[]) => {
  thumbnailOrder = next;
  for (const listener of thumbnailListeners) listener();
};
const subscribeThumbnails = (listener: () => void) => {
  thumbnailListeners.add(listener);
  return () => thumbnailListeners.delete(listener);
};

function useThumbnailSlot(): boolean {
  const id = useId();
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- claims a slot in the module-wide count of live thumbnail WebViews
  useEffect(() => {
    setThumbnailOrder([...thumbnailOrder, id]);
    return () => setThumbnailOrder(thumbnailOrder.filter((item) => item !== id));
  }, [id]);
  // The newest mounts draw: a screen pushed over a grid keeps the grid mounted underneath.
  const fromEnd = useSyncExternalStore(subscribeThumbnails, () => {
    const index = thumbnailOrder.indexOf(id);
    return index === -1 ? -1 : thumbnailOrder.length - 1 - index;
  });
  return fromEnd !== -1 && fromEnd < LIVE_THUMBNAILS;
}

const allowOnlyTheDocument = (request: { readonly url: string }) =>
  request.url.startsWith("about:");

/**
 * A frame drawn whole into its box, for grids: no script, no touch (the card around it takes
 * the tap), and only mounted while its list row is and a live slot is free.
 */
export function DesignFrameThumbnail(props: {
  readonly environmentId: string;
  readonly work: FrameWork;
  readonly frame: FrameLayers;
  readonly mode: string;
  readonly dark: boolean;
  readonly width: number;
  readonly height: number;
}) {
  const appDark = useControlTheme().colorScheme === "dark";
  const assets = useFrameAssets(props.environmentId, props.work, props.frame);
  const live = useThumbnailSlot();
  const [shown, setShown] = useState(false);
  const [generation, setGeneration] = useState(0);
  const html =
    assets === null || !live
      ? null
      : designFrameDocument({
          work: props.work,
          frame: props.frame,
          mode: props.mode,
          dark: props.dark,
          assets,
          layout: { kind: "fit", width: props.width, height: props.height },
          appDark,
        });
  return (
    <View
      pointerEvents="none"
      importantForAccessibility="no-hide-descendants"
      accessibilityElementsHidden
      style={{ width: props.width, height: props.height }}
    >
      {!live ? (
        <View style={styles.center}>
          <MSymbol name="square.on.square.dashed" size={28} color="tertiaryLabel" />
        </View>
      ) : html === null ? null : (
        <WebView
          key={generation}
          source={{ html }}
          originWhitelist={["about:*"]}
          onShouldStartLoadWithRequest={allowOnlyTheDocument}
          javaScriptEnabled={false}
          scrollEnabled={false}
          bounces={false}
          allowsLinkPreview={false}
          dataDetectorTypes="none"
          textInteractionEnabled={false}
          showsHorizontalScrollIndicator={false}
          showsVerticalScrollIndicator={false}
          onLoadEnd={() => setShown(true)}
          onContentProcessDidTerminate={() => setGeneration((value) => value + 1)}
          style={[styles.transparent, { opacity: shown ? 1 : 0 }]}
        />
      )}
    </View>
  );
}

type ViewerMessage =
  | { readonly t: "pin"; readonly id: string }
  | { readonly t: "new"; readonly x: number; readonly y: number };

function readViewerMessage(data: string): ViewerMessage | null {
  try {
    const value: unknown = JSON.parse(data);
    if (typeof value !== "object" || value === null || !("t" in value)) return null;
    if (value.t === "pin" && "id" in value && typeof value.id === "string")
      return { t: "pin", id: value.id };
    if (
      value.t === "new" &&
      "x" in value &&
      "y" in value &&
      typeof value.x === "number" &&
      typeof value.y === "number"
    )
      return { t: "new", x: value.x, y: value.y };
  } catch {
    return null;
  }
  return null;
}

// Runs as a WKUserScript, which the document's CSP doesn't govern. It draws the comment pins
// over the frame, keeps them one size on screen at every zoom, reports a tap on one and a long
// press on the frame (in frame pixels). A touch fires a pin at once; its click (late, as the
// page zooms) is left for VoiceOver, which activates pins as buttons.
const VIEWER_SCRIPT = `(function(){
var LAYER=${JSON.stringify(DESIGN_LAYER_ATTRIBUTE)};
var post=function(m){window.ReactNativeWebView.postMessage(JSON.stringify(m));};
var frame=document.querySelector(".frame"),host=document.querySelector(".host");
if(!frame||!host)return;
var layer=document.createElement("div");layer.className="pins";frame.appendChild(layer);
var pins=[];
function scale(){var v=window.visualViewport;document.documentElement.style.setProperty("--pin",String(1/(v?v.scale:1)));}
function place(){
  var hr=host.getBoundingClientRect(),k=hr.width?host.offsetWidth/hr.width:1;
  layer.textContent="";
  pins.forEach(function(p){
    var x=p.x,y=p.y;
    if(p.layerId){var el=host.querySelector("["+LAYER+"=\\""+CSS.escape(p.layerId)+"\\"]");
      if(el){var r=el.getBoundingClientRect();x+=(r.left-hr.left)*k;y+=(r.top-hr.top)*k;}}
    var b=document.createElement("div");b.className="pin"+(p.unread?" unread":"");
    b.textContent=p.label;b.style.left=x+"px";b.style.top=y+"px";
    b.setAttribute("role","button");b.setAttribute("aria-label",p.a11y);
    b.dataset.id=p.id;
    b.addEventListener("click",function(){if(Date.now()-tapped>800)post({t:"pin",id:p.id});});
    layer.appendChild(b);
  });
}
window.__matterPins=function(list){pins=list;place();};
if(window.visualViewport){window.visualViewport.addEventListener("resize",scale);}
scale();
var start=null,timer=0,tapped=0;
function cancel(){clearTimeout(timer);timer=0;}
document.addEventListener("touchstart",function(e){
  cancel();
  if(e.touches.length!==1){start=null;return;}
  var t=e.touches[0],pin=e.target&&e.target.closest?e.target.closest(".pin"):null;
  start={x:t.clientX,y:t.clientY,pin:pin};
  if(pin)return;
  timer=setTimeout(function(){
    timer=0;var hr=host.getBoundingClientRect();if(!start||!hr.width)return;
    var fx=(start.x-hr.left)*host.offsetWidth/hr.width,fy=(start.y-hr.top)*host.offsetHeight/hr.height;
    if(fx>=0&&fy>=0&&fx<=host.offsetWidth&&fy<=host.offsetHeight)post({t:"new",x:Math.round(fx),y:Math.round(fy)});
    start=null;
  },450);
},{passive:true});
document.addEventListener("touchmove",function(e){
  if(!start)return;var t=e.touches[0];
  if(e.touches.length!==1||Math.abs(t.clientX-start.x)>8||Math.abs(t.clientY-start.y)>8){cancel();start=null;}
},{passive:true});
document.addEventListener("touchend",function(){
  cancel();if(start&&start.pin){tapped=Date.now();post({t:"pin",id:start.pin.dataset.id});}start=null;
},{passive:true});
document.addEventListener("touchcancel",function(){cancel();start=null;},{passive:true});
})();true;`;

type PinMarkup = ReturnType<typeof useMatterMarkup>;

function pinStyles(markup: PinMarkup): string {
  return `.pins{position:absolute;inset:0;pointer-events:none;}
.pin{position:absolute;pointer-events:auto!important;min-width:28px;height:28px;padding:0 7px;border-radius:14px;
background:${markup.fill};color:${markup.ink};font:600 13px/28px -apple-system,system-ui,sans-serif;text-align:center;
box-shadow:0 0 0 2px #fff,0 2px 8px rgba(0,0,0,.28);transform:translate(-50%,-50%) scale(var(--pin,1));}
.pin.unread::after{content:"";position:absolute;top:-3px;right:-3px;width:10px;height:10px;border-radius:5px;background:#ff3b30;box-shadow:0 0 0 2px #fff;}`;
}

/**
 * The frame viewer: laid out at the frame's own size, opening fitted to the box, and zoomed by
 * WebKit's own pinch and double tap. Open comment threads show as numbered pins.
 */
export function DesignFrameViewer(props: {
  readonly environmentId: string;
  readonly work: FrameWork;
  readonly frame: FrameLayers;
  readonly mode: string;
  readonly dark: boolean;
  /** The visible room for the frame, under the bars. */
  readonly box: { readonly width: number; readonly height: number };
  readonly background: ColorValue;
  readonly markup: PinMarkup;
  readonly pins: ReadonlyArray<DesignPin & { readonly a11y: string }>;
  readonly accessibilityLabel: string;
  readonly onPressPin: (threadId: string) => void;
  readonly onLongPress: (point: { readonly x: number; readonly y: number }) => void;
}) {
  const appDark = useControlTheme().colorScheme === "dark";
  const assets = useFrameAssets(props.environmentId, props.work, props.frame);
  const webView = useRef<WebView<object>>(null);
  const [ready, setReady] = useState(false);
  const [generation, setGeneration] = useState(0);
  const pinsJson = JSON.stringify(props.pins);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- hands the pins to the loaded WebView's script
  useEffect(() => {
    if (ready) webView.current?.injectJavaScript(`window.__matterPins(${pinsJson});true;`);
  }, [ready, pinsJson]);
  if (assets === null || props.box.width <= 0 || props.box.height <= 0) {
    return (
      <View style={[styles.center, { backgroundColor: props.background }]}>
        <ActivityIndicator />
      </View>
    );
  }
  const html = designFrameDocument({
    work: props.work,
    frame: props.frame,
    mode: props.mode,
    dark: props.dark,
    assets,
    layout: {
      kind: "zoom",
      width: props.box.width,
      height: props.box.height,
      margin: DESIGN_VIEWER_MARGIN,
    },
    appDark,
    layerIds: true,
    extraCss: pinStyles(props.markup),
  });
  const onMessage = (event: WebViewMessageEvent) => {
    const message = readViewerMessage(event.nativeEvent.data);
    if (message?.t === "pin") props.onPressPin(message.id);
    else if (message?.t === "new") props.onLongPress({ x: message.x, y: message.y });
  };
  return (
    <WebView
      ref={webView}
      // A new box or mode lays the document out again from the fitted scale.
      key={`${generation}:${props.box.width}x${props.box.height}:${props.mode}`}
      source={{ html }}
      originWhitelist={["about:*"]}
      onShouldStartLoadWithRequest={allowOnlyTheDocument}
      injectedJavaScript={VIEWER_SCRIPT}
      onMessage={onMessage}
      onLoadStart={() => setReady(false)}
      onLoadEnd={() => setReady(true)}
      onContentProcessDidTerminate={() => setGeneration((value) => value + 1)}
      cacheEnabled={false}
      incognito
      allowsLinkPreview={false}
      dataDetectorTypes="none"
      textInteractionEnabled={false}
      allowsBackForwardNavigationGestures={false}
      decelerationRate={webViewDecelerationRate}
      contentInsetAdjustmentBehavior="automatic"
      automaticallyAdjustContentInsets
      accessibilityLabel={props.accessibilityLabel}
      style={[styles.transparent, { backgroundColor: props.background }]}
      containerStyle={{ backgroundColor: props.background }}
    />
  );
}

const styles = StyleSheet.create({
  transparent: { flex: 1, backgroundColor: "transparent" },
  center: { flex: 1, alignItems: "center", justifyContent: "center" },
});
