import {
  EnvironmentId,
  matterBotComputerViewerUrl,
  type MatterBotComputerState,
} from "@t3tools/contracts";
import { useGT } from "gt-react-native";
import { useEffect, useEffectEvent, useState } from "react";
import { ActivityIndicator, AppState, Keyboard, Dimensions, Pressable, View } from "react-native";
import { WebView } from "react-native-webview";
import { matterBotsRequest, botComputerOrigin, useMachineBot } from "../api/matterBots";
import { useMatterRoute, type MatterRootParamList } from "../navigation/matterRoutes";
import { TaskMenuRow } from "../tasks/TaskMenuRow";
import { MText } from "../ui/MText";
import { MRow, MSection } from "../ui/MList";
import { MatterColors, useMatterTint } from "../ui/tokens";
import { useBotRequest } from "./useBotRequest";
import { describeBotError } from "./botErrors";

export function BotComputerSheet() {
  const gt = useGT();
  const tint = useMatterTint();
  const { params } = useMatterRoute<MatterRootParamList, "BotComputer">();
  const host = EnvironmentId.make(params.environmentId);
  const bot = useMachineBot(host, params.botId)?.bot;
  const [keyboardInset, setKeyboardInset] = useState(0);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Keep the streamed desktop and its controls above the iOS keyboard in a sheet.
  useEffect(() => {
    const change = Keyboard.addListener("keyboardWillChangeFrame", (event) => {
      Keyboard.scheduleLayoutAnimation(event);
      setKeyboardInset(Math.max(0, Dimensions.get("screen").height - event.endCoordinates.screenY));
    });
    const hide = Keyboard.addListener("keyboardWillHide", () => setKeyboardInset(0));
    return () => {
      change.remove();
      hide.remove();
    };
  }, []);
  const path = "/api/mattr/native-bots/" + encodeURIComponent(params.botId) + "/computer";
  const [pending, setPending] = useState(false);
  const [lost, setLost] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const [revision, refresh] = useState(0);
  const view = useBotRequest(
    async () => {
      const state = await matterBotsRequest<MatterBotComputerState>(host, { method: "GET", path });
      const { ticket } = await matterBotsRequest<{ ticket: string }>(host, {
        method: "POST",
        path: "/api/auth/websocket-ticket/media",
      });
      return {
        state,
        url: matterBotComputerViewerUrl(
          botComputerOrigin(host),
          params.botId,
          ticket,
          state.controller === "you",
          gt`Keyboard`,
          gt`Return`,
          { fit: gt`Fit`, actual: gt`Actual size`, pan: gt`Pan` },
        ),
      };
    },
    true,
    host + path + revision,
  );
  const reconnect = () => {
    setLost(false);
    setError(null);
    refresh((value) => value + 1);
  };
  const state = view.value?.state;
  const checkOwner = useEffectEvent(async () => {
    if (!state || pending || AppState.currentState !== "active") return;
    const latest = await matterBotsRequest<MatterBotComputerState>(host, {
      method: "GET",
      path,
    }).catch(() => null);
    if (
      latest &&
      (latest.controller !== state.controller ||
        latest.egress !== state.egress ||
        latest.site !== state.site)
    )
      reconnect();
  });
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- A second device can change the control lease while this viewer is open.
  useEffect(() => {
    const timer = setInterval(() => void checkOwner(), 5_000);
    return () => clearInterval(timer);
  }, []);
  const change = async (body: { take: boolean } | { egress: string | null }) => {
    setPending(true);
    try {
      await matterBotsRequest(host, { method: "POST", path, body });
      reconnect();
    } catch (cause) {
      setError(cause);
    }
    setPending(false);
  };
  return (
    <View
      style={{
        flex: 1,
        backgroundColor: MatterColors.groupedBackground,
        paddingBottom: keyboardInset,
      }}
    >
      {keyboardInset > 0 && state?.controller === "you" && (
        <MText
          variant="footnote"
          color="secondaryLabel"
          align="center"
          style={{ paddingTop: 14, paddingBottom: 4 }}
        >
          {gt`You’re in control`}
        </MText>
      )}
      <View style={keyboardInset > 0 ? { display: "none" } : undefined}>
        <View style={{ paddingTop: 22, paddingBottom: 12, alignItems: "center" }}>
          <MText variant="headline" accessibilityRole="header">{gt`Computer`}</MText>
        </View>
        <MSection>
          {state && (
            <MRow
              title={
                state.controller === "you"
                  ? gt`You’re in control`
                  : state.controller === "another-device"
                    ? gt`Another device is in control`
                    : gt`${{ name: bot?.name ?? state.botName ?? gt`Bot` }} is in control`
              }
              {...(state.site ? { subtitle: gt`Sign in needed on ${{ site: state.site }}` } : {})}
              accessory={
                state.controller === "another-device" ? (
                  <MText variant="subheadline" color="secondaryLabel">{gt`Watching`}</MText>
                ) : (
                  <Pressable
                    accessibilityRole="button"
                    disabled={pending}
                    style={({ pressed }) => ({
                      minHeight: 44,
                      justifyContent: "center",
                      paddingHorizontal: 6,
                      opacity: pressed || pending ? 0.5 : 1,
                    })}
                    onPress={() => void change({ take: state.controller === "bot" })}
                  >
                    <MText variant="subheadline" weight="600" style={{ color: tint }}>
                      {state.controller === "bot" ? gt`Take control` : gt`Give back`}
                    </MText>
                  </Pressable>
                )
              }
            />
          )}
          {lost || view.error || error ? (
            <MRow
              action
              title={gt`Reconnect`}
              subtitle={error ? describeBotError(error, gt) : gt`Computer disconnected`}
              onPress={reconnect}
            />
          ) : null}
        </MSection>
      </View>
      {view.value && !lost ? (
        <WebView
          key={view.value.url}
          source={{ uri: view.value.url }}
          originWhitelist={["*"]}
          onShouldStartLoadWithRequest={(req) =>
            req.url === "about:blank" || req.url.split("#")[0] === view.value?.url.split("#")[0]
          }
          onMessage={(event) => {
            if (event.nativeEvent.data === "disconnected") setLost(true);
          }}
          onHttpError={() => setLost(true)}
          onError={() => setLost(true)}
          onContentProcessDidTerminate={() => setLost(true)}
          onRenderProcessGone={() => setLost(true)}
          scrollEnabled={false}
        />
      ) : !view.error && !lost ? (
        <ActivityIndicator />
      ) : null}
      {keyboardInset === 0 && state && (state.peers.length > 0 || state.egress) ? (
        <MSection>
          <TaskMenuRow
            title={gt`Route via`}
            icon={{ name: "network", tile: MatterColors.secondaryLabel }}
            disabled={pending || state.controller === "another-device"}
            choices={[
              { value: "", label: gt`Bot host` },
              ...state.peers.map((p) => ({ value: p.environmentId, label: p.label })),
            ]}
            selected={state.egress ?? ""}
            onSelect={(value) => void change({ egress: value || null })}
          />
        </MSection>
      ) : null}
    </View>
  );
}
