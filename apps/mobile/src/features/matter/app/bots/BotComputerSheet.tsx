import { useIsFocused } from "@react-navigation/native";
import { AuthOrchestrationOperateScope, AuthOrchestrationReadScope } from "@t3tools/contracts/auth";
import { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import { matterBotComputerViewerUrl } from "@t3tools/contracts/matterNativeBots";
import * as Network from "expo-network";
import { useGT, useLocale } from "gt-react-native";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import {
  ActivityIndicator,
  AppState,
  Dimensions,
  Keyboard,
  Platform,
  StyleSheet,
  View,
} from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { WebView } from "react-native-webview";

import type { AppBarMenuItem } from "../../../../components/ui/AppBar.types";
import * as Dialog from "../../../../components/ui/Dialog";
import { useStableCallback } from "../../../../lib/useStableCallback";
import { useDeviceType } from "../../../../native/native-layout-metrics";
import { NativeScrollView } from "../../../../native/NativeScrollViewMarker";
import {
  readEnvironmentScope,
  useEnvironmentScope,
  useEnvironmentSessionId,
} from "../../../../state/session";
import {
  botComputerOrigin,
  isMatterBotsRequestError,
  matterBotsRequest,
  useMachineBot,
} from "../api/matterBots";
import { BotComputerDocuments } from "./BotComputerDocuments";
import { HeaderDisc } from "../home/HeaderDisc";
import {
  useMatterNavigation,
  useMatterRoute,
  type MatterRootParamList,
} from "../navigation/matterRoutes";
import { TabletopCapsule, TabletopMenu } from "../navigation/TabletopDeck";
import { MButton } from "../ui/MButton";
import { MEmptyState } from "../ui/MEmptyState";
import { MStatusDot } from "../ui/MStatusDot";
import { MSymbol } from "../ui/MSymbol";
import { MText } from "../ui/MText";
import { MatterColors, useAccessibilityTextSize, useLayoutMargin } from "../ui/tokens";
import {
  createBotComputerSession,
  initialComputerView,
  type ComputerState,
  type ComputerView,
} from "./botComputerSession";
import type { PhonePreview } from "./botComputerText";
import { describeBotError } from "./botErrors";

export function BotComputerSheet() {
  const { params } = useMatterRoute<MatterRootParamList, "BotComputer">();
  const locale = useLocale();
  return (
    <Computer
      key={JSON.stringify([params.environmentId, params.botId, locale])}
      host={EnvironmentId.make(params.environmentId)}
      botId={params.botId}
    />
  );
}

function canUsePhoneText(host: EnvironmentId) {
  return (
    readEnvironmentScope(host, AuthOrchestrationReadScope) &&
    readEnvironmentScope(host, AuthOrchestrationOperateScope)
  );
}

function Computer({ host, botId }: { readonly host: EnvironmentId; readonly botId: string }) {
  const gt = useGT();
  const navigation = useMatterNavigation();
  const bot = useMachineBot(host, botId)?.bot;
  const focused = useIsFocused();
  const device = useDeviceType();
  const phone = Platform.OS === "ios" && device !== "pad";
  const sessionId = useEnvironmentSessionId(host);
  const read = useEnvironmentScope(host, AuthOrchestrationReadScope);
  const operate = useEnvironmentScope(host, AuthOrchestrationOperateScope);
  const margin = useLayoutMargin();
  const stack = useAccessibilityTextSize();
  const insets = useSafeAreaInsets();
  const keyboard = useKeyboardInset();
  const path = "/api/mattr/native-bots/" + encodeURIComponent(botId) + "/computer";
  const [showDocuments, setShowDocuments] = useState(false);
  const [view, setView] = useState(initialComputerView);
  const { state, url, phase, pending } = view;
  const name = bot?.name ?? state?.botName ?? gt`Bot`;
  const title = view.apps
    ? gt`${{ name }}’s Apps`
    : state?.mode === "browser"
      ? gt`${{ name }}’s Browser`
      : gt`${{ name }}’s Computer`;
  const status = computerStatus(view, gt);
  const live = phase === "connected";
  const busy = pending !== null || phase === "offline";
  const mine = state?.controller === "you";
  const botInControl = state?.controller === "bot";
  const documents =
    showDocuments && (state?.desktopApps === true || state?.documents === true) && operate;
  const typing = !documents && keyboard > 0 && mine && live;
  const webView = useRef<WebView<object>>(null);
  const canTransfer =
    phone &&
    sessionId !== null &&
    focused &&
    read &&
    operate &&
    mine &&
    live &&
    !pending &&
    !documents;
  const phoneViewer = useStableCallback((expected: string) => {
    if (
      !canTransfer ||
      url !== expected ||
      !navigation.isFocused() ||
      AppState.currentState !== "active" ||
      !canUsePhoneText(host)
    )
      return null;
    try {
      if (new URL(expected).origin !== new URL(botComputerOrigin(host)).origin) return null;
      return webView.current;
    } catch {
      return null;
    }
  });
  const confirmText = useStableCallback(({ action, value, onConfirm, onCancel }: PhonePreview) => {
    const copy = action === "copy";
    const type = state?.mode === "desktop";
    Dialog.confirm({
      title: copy
        ? gt`Copy from ${{ title }}?`
        : type
          ? gt`Type Text in ${{ title }}?`
          : gt`Paste into ${{ title }}?`,
      message: value,
      confirmText: copy ? gt`Copy to iPhone` : type ? gt`Type Text` : gt`Paste`,
      onConfirm,
      onCancel,
    });
  });
  const [session] = useState(() =>
    createBotComputerSession({
      publish: setView,
      ...(phone
        ? {
            phone: {
              viewer: phoneViewer,
              confirm: confirmText,
              failed: () =>
                Dialog.alert(
                  gt`Couldn’t Transfer Text`,
                  gt`Use up to 512 characters of plain text. Desktop apps require a single line.`,
                ),
            },
          }
        : {}),
      read: () => matterBotsRequest<ComputerState>(host, { method: "GET", path }),
      change: (body) => matterBotsRequest<ComputerState>(host, { method: "POST", path, body }),
      viewer: async (input, apps) => {
        const { ticket } = await matterBotsRequest<{ ticket: string }>(host, {
          method: "POST",
          path: "/api/auth/websocket-ticket/media",
        });
        return matterBotComputerViewerUrl(
          botComputerOrigin(host),
          botId,
          ticket,
          input,
          gt`Keyboard`,
          gt`Return`,
          {
            ...(phone && input && canUsePhoneText(host) ? { phoneText: "1" as const } : {}),
            fit: gt`Fit`,
            actual: gt`Actual size`,
            pan: gt`Pan`,
            trackpad: gt`Trackpad`,
            centerPointer: gt`Center pointer`,
            gestures: gt`Slide to move. Tap to click. Hold to right-click. Scroll with two fingers.`,
          },
          {
            back: gt`Back`,
            forward: gt`Forward`,
            reload: gt`Reload`,
            site: gt`Web address`,
            tabs: gt`Tabs`,
            mainChat: gt`Main`,
            topic: gt`Chat`,
            new: gt`New tab`,
            close: gt`Close tab`,
            problem: gt`Could not complete the action.`,
          },
          apps,
        );
      },
      onChangeError: (change, error) => {
        if (
          "awake" in change &&
          !change.awake &&
          isMatterBotsRequestError(error) &&
          error.status === 409
        ) {
          Dialog.alert(
            gt`Computer in Use`,
            gt`Finish signing in, give back control, and close any other viewers before putting the computer to sleep.`,
          );
        } else {
          Dialog.alert(gt`Couldn’t Update Computer`, describeBotError(error, gt));
        }
      },
    }),
  );
  const reconnect = useViewerLifecycle(session, focused);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Invalidate callbacks held by a native alert when access or the visible surface changes.
  useLayoutEffect(() => {
    if (!sessionId || !canTransfer) return;
    return () => session.text?.cancel();
  }, [session, sessionId, canTransfer]);

  const control =
    mine || (botInControl && (live || (pending && "take" in pending))) ? (
      <MButton
        title={mine ? gt`Give back` : gt`Take control`}
        variant="tinted"
        size="small"
        disabled={busy || !operate}
        loading={pending !== null && "take" in pending}
        onPress={() => void session.change({ take: !mine })}
      />
    ) : null;
  const menu: AppBarMenuItem[] = [
    {
      id: "retry",
      title: phase === "sleeping" ? gt`Refresh` : gt`Reconnect`,
      icon: "arrow.clockwise",
      disabled: pending !== null,
      onPress: reconnect,
    },
  ];
  if ((state?.desktopApps || state?.documents) && operate)
    menu.unshift({
      id: "documents",
      title: documents ? gt`Back to Computer` : gt`Documents`,
      icon: documents ? "chevron.backward" : "folder",
      disabled: pending !== null,
      onPress: () => {
        session.text?.cancel();
        Keyboard.dismiss();
        setShowDocuments(!documents);
      },
    });
  if (state?.desktopApps) {
    menu.unshift({
      id: "surface",
      title: view.apps ? gt`Show Browser` : gt`Show Desktop Apps`,
      icon: view.apps ? "globe" : "rectangle.on.rectangle",
      disabled: busy,
      subtitle: view.apps ? undefined : gt`Offline apps · Save files in Documents`,
      onPress: () => {
        setShowDocuments(false);
        void session.showApps(!view.apps);
      },
    });
  }
  const target = view.phoneTarget;
  if (canTransfer && target) {
    menu.unshift({
      id: "paste:" + target.revision,
      title: gt`Paste from iPhone…`,
      icon: "doc.on.clipboard",
      disabled: view.phoneBusy,
      onPress: () => void session.text?.start(target, "paste"),
    });
    if (target.mode === "browser") {
      menu.unshift({
        id: "copy:" + target.revision,
        title: gt`Copy Selection…`,
        icon: "doc.on.doc",
        disabled: view.phoneBusy,
        onPress: () => void session.text?.start(target, "copy"),
      });
    }
  }
  const recovery = state?.recoverControl;
  if (recovery && state?.controller === "another-device" && operate) {
    menu.push({
      id: "recover",
      title: gt`Take Control Here`,
      icon: "rectangle.on.rectangle",
      disabled: busy,
      onPress: () =>
        Dialog.confirm({
          title: gt`Take Control on This Device?`,
          message: gt`The other device disconnected. Your bot will stay paused until you give control back.`,
          confirmText: gt`Take Control`,
          onConfirm: () => void session.change({ recoverControl: recovery }),
        }),
    });
  }
  if (state && (state.peers.length > 0 || state.egress)) {
    menu.push({
      id: "route",
      title: gt`Route via`,
      subtitle: state.appsOpen ? gt`Sleep the computer to change routes` : undefined,
      icon: "network",
      items: [{ environmentId: null, label: gt`Bot host` }, ...state.peers].map((peer) => ({
        id: "route:" + (peer.environmentId ?? ""),
        title: peer.label,
        selected: peer.environmentId === state.egress,
        disabled: busy || !operate || !!state.appsOpen || state.controller === "another-device",
        onPress: () => {
          if (peer.environmentId !== state.egress)
            void session.change({ egress: peer.environmentId });
        },
      })),
    });
  }
  if (state?.awake) {
    const others = (state.viewers ?? 0) > (live ? 1 : 0);
    menu.push({
      id: "sleep",
      title: gt`Sleep Computer`,
      icon: "moon",
      disabled: busy || !operate || !botInControl || !!state.site || others,
      subtitle: state.site
        ? gt`Finish signing in first`
        : state.controller === "another-device"
          ? gt`Another device is in control`
          : !botInControl
            ? gt`Give back control first`
            : others
              ? gt`Another viewer is connected`
              : undefined,
      onPress: () => {
        if (!state.appsOpen && !view.apps) {
          void session.change({ awake: false });
          return;
        }
        Dialog.confirm({
          title: gt`Sleep Computer?`,
          message: gt`All apps will close. Only files saved in Documents will be kept.`,
          confirmText: gt`Sleep Computer`,
          onConfirm: () => void session.change({ awake: false, closeApps: true }),
        });
      },
    });
  }
  const failed = phase === "unavailable" || phase === "disconnected";
  return (
    <View style={[styles.sheet, { paddingBottom: typing ? keyboard : insets.bottom }]}>
      <View style={[styles.bar, { paddingHorizontal: margin }, typing && styles.typing]}>
        {!typing && (
          <HeaderDisc label={gt`Close`} onPress={() => navigation.goBack()}>
            <MSymbol name="xmark" size={17} weight="semibold" />
          </HeaderDisc>
        )}
        <View accessible accessibilityRole="header" style={styles.heading}>
          {!typing && (
            <MText variant="headline" numberOfLines={1} maxFontSizeMultiplier={1.35}>
              {title}
            </MText>
          )}
          <View style={styles.status}>
            <MStatusDot tone={live ? "running" : failed ? "failed" : "offline"} />
            <MText
              variant="footnote"
              color="secondaryInk"
              numberOfLines={2}
              maxFontSizeMultiplier={1.4}
              style={styles.shrink}
            >
              {status}
            </MText>
          </View>
        </View>
        {(!stack || typing) && control && <View style={styles.action}>{control}</View>}
        {!typing && (
          <TabletopCapsule>
            <TabletopMenu
              icon="ellipsis"
              label={gt`Computer Options`}
              title={state?.mode === "browser" ? gt`Private Browser` : title}
              items={menu}
            />
          </TabletopCapsule>
        )}
      </View>
      {stack && !typing && control && <View style={styles.stacked}>{control}</View>}
      {state?.site && !typing && !documents && (
        <View style={[styles.signIn, { paddingHorizontal: margin }]}>
          <MSymbol name="key" size={15} color="secondaryInk" />
          <MText variant="subheadline" numberOfLines={2} style={styles.shrink}>
            {gt`Sign in needed on ${{ site: state.site }}`}
          </MText>
        </View>
      )}
      {documents ? (
        <BotComputerDocuments
          host={host}
          botId={botId}
          allowUpload={!busy && state.controller !== "another-device"}
          apps={state.desktopApps === true}
          onClose={() => setShowDocuments(false)}
        />
      ) : null}
      {url ? (
        <View
          style={[styles.viewer, documents && styles.hidden]}
          accessibilityElementsHidden={documents}
          pointerEvents={live && !documents ? "auto" : "none"}
        >
          <WebView<object>
            key={url}
            ref={webView}
            source={{ uri: url }}
            hideKeyboardAccessoryView
            originWhitelist={["*"]}
            onShouldStartLoadWithRequest={(req) =>
              req.url === "about:blank" || req.url.split("#")[0] === url.split("#")[0]
            }
            onLoadStart={() => session.viewerEvent(url, "loading")}
            onLoad={() => session.viewerEvent(url, "loaded")}
            onMessage={({ nativeEvent }) => {
              const { data } = nativeEvent;
              if (data === "connected" || data === "disconnected") session.viewerEvent(url, data);
              else session.text?.message(url, nativeEvent.url, data);
            }}
            onHttpError={() => session.viewerEvent(url, "disconnected")}
            onError={() => session.viewerEvent(url, "disconnected")}
            onContentProcessDidTerminate={() => session.viewerEvent(url, "disconnected")}
            onRenderProcessGone={() => session.viewerEvent(url, "disconnected")}
            scrollEnabled={false}
          />
          {!live && <ActivityIndicator style={styles.loading} accessibilityLabel={status} />}
        </View>
      ) : documents ? null : phase === "sleeping" || failed || phase === "offline" ? (
        <NativeScrollView contentContainerStyle={styles.center}>
          {phase === "sleeping" ? (
            <MEmptyState
              symbol="moon.zzz"
              title={gt`Computer Asleep`}
              description={
                state?.mode === "browser"
                  ? gt`Wake the computer to open ${{ name }}’s private browser.`
                  : gt`Wake the computer to see ${{ name }}’s desktop.`
              }
            >
              <MButton
                title={gt`Wake Up`}
                size="small"
                disabled={!operate}
                onPress={() => void session.change({ awake: true })}
              />
            </MEmptyState>
          ) : phase === "offline" ? (
            <MEmptyState
              symbol="wifi.slash"
              title={gt`You’re Offline`}
              description={gt`The viewer will reconnect when the network returns.`}
            >
              <MButton title={gt`Try Again`} variant="tinted" size="small" onPress={reconnect} />
            </MEmptyState>
          ) : (
            <MEmptyState
              symbol={phase === "disconnected" ? "display" : "exclamationmark.triangle"}
              title={phase === "disconnected" ? gt`Viewer Disconnected` : gt`Computer Unavailable`}
              description={
                view.error
                  ? describeBotError(view.error, gt)
                  : mine
                    ? gt`You can reconnect or give control back to ${{ name }}.`
                    : gt`Reconnect to see the screen again.`
              }
            >
              <MButton title={gt`Reconnect`} variant="tinted" size="small" onPress={reconnect} />
            </MEmptyState>
          )}
        </NativeScrollView>
      ) : (
        <View style={styles.center}>
          <ActivityIndicator accessibilityLabel={status} />
        </View>
      )}
    </View>
  );
}

function computerStatus(view: ComputerView, gt: ReturnType<typeof useGT>) {
  const { pending, state } = view;
  if (pending && "awake" in pending) return pending.awake ? gt`Waking up…` : gt`Going to sleep…`;
  if (pending && "take" in pending)
    return pending.take ? gt`Taking control…` : gt`Giving back control…`;
  switch (view.phase) {
    case "connected":
      return state?.controller === "you"
        ? gt`You’re in control`
        : state?.controller === "another-device"
          ? gt`Another device is in control`
          : gt`Watching`;
    case "sleeping":
      return gt`Asleep`;
    case "reconnecting":
      return gt`Reconnecting…`;
    case "connecting":
      return gt`Connecting…`;
    case "offline":
      return gt`Offline`;
    case "disconnected":
      return gt`Viewer disconnected`;
    case "unavailable":
      return gt`Unavailable`;
  }
}

function useViewerLifecycle(
  session: ReturnType<typeof createBotComputerSession>,
  focused: boolean,
) {
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- A viewer's socket belongs to one foreground visit and network path.
  useEffect(() => {
    if (!focused) return;
    let foreground = AppState.currentState === "active";
    let network: Network.NetworkState | undefined;
    let visit = 0;
    const sync = (next: Network.NetworkState) => {
      if (!foreground) return;
      const previous = network;
      network = next;
      if (previous && previous.isConnected === next.isConnected && previous.type === next.type)
        return;
      if (next.isConnected === false) session.pause();
      else void session.resume();
    };
    const checkNetwork = () => {
      visit += 1;
      const current = visit;
      network = undefined;
      void Network.getNetworkStateAsync()
        .catch(() => ({}))
        .then((initial) => {
          if (current === visit && !network) sync(initial);
        });
    };
    const app = AppState.addEventListener("change", (state) => {
      if (state === "inactive") return;
      const active = state === "active";
      if (foreground === active) return;
      foreground = active;
      if (active) checkNetwork();
      else session.pause();
    });
    const path = Network.addNetworkStateListener(sync);
    if (foreground) checkNetwork();
    return () => {
      foreground = false;
      app.remove();
      path.remove();
      session.pause();
    };
  }, [focused, session]);
  return () => {
    if (focused && AppState.currentState === "active") void session.resume();
  };
}

function useKeyboardInset() {
  const [inset, setInset] = useState(0);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Keep the viewer's typing controls above the sheet keyboard.
  useEffect(() => {
    const change = Keyboard.addListener("keyboardWillChangeFrame", (event) => {
      Keyboard.scheduleLayoutAnimation(event);
      setInset(Math.max(0, Dimensions.get("screen").height - event.endCoordinates.screenY));
    });
    const hide = Keyboard.addListener("keyboardWillHide", () => setInset(0));
    return () => {
      change.remove();
      hide.remove();
    };
  }, []);
  return inset;
}

const styles = StyleSheet.create({
  sheet: { flex: 1, backgroundColor: MatterColors.groupedBackground },
  viewer: { flex: 1 },
  hidden: { display: "none" },
  loading: { ...StyleSheet.absoluteFill, backgroundColor: MatterColors.groupedBackground },
  bar: { flexDirection: "row", alignItems: "center", gap: 10, paddingTop: 16, paddingBottom: 10 },
  typing: { paddingTop: 10, paddingBottom: 2 },
  heading: { flex: 1, minWidth: 0 },
  status: { flexDirection: "row", alignItems: "center", gap: 6 },
  action: { maxWidth: "42%" },
  stacked: { alignItems: "center", paddingBottom: 12 },
  signIn: { flexDirection: "row", alignItems: "center", gap: 7, paddingBottom: 10 },
  shrink: { flexShrink: 1 },
  center: { flexGrow: 1, justifyContent: "center", paddingVertical: 24 },
});
