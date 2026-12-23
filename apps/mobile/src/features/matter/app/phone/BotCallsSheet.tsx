import type { NativeStackHeaderItem } from "@react-navigation/native-stack";
import { useGT } from "gt-react-native";
import { useLayoutEffect } from "react";
import { ActivityIndicator, PlatformColor, Pressable, StyleSheet, View } from "react-native";

import { useMachineBot } from "../api/matterBots";
import { useMatterPhone } from "../api/matterPhone";
import { useComposerQuietInk } from "../composer/ComposerRow";
import {
  useMatterNavigation,
  useMatterRoute,
  type MatterRootParamList,
} from "../navigation/matterRoutes";
import { MEmptyState } from "../ui/MEmptyState";
import { MChevron, MSection, useMatterRowTextEdge } from "../ui/MList";
import { MText } from "../ui/MText";
import { MGroupedScreen } from "../ui/MScreen";
import { MatterColors, useAccessibilityTextSize, useMatterTintFill } from "../ui/tokens";
import { CallDisc, CallQuietText, useOutcomeWords, useStandingWords } from "./CallParts";
import {
  callLengthMs,
  callStanding,
  callsForBot,
  formatCallClock,
  isCallOnLine,
  type MachineCall,
} from "./phoneCalls";

/**
 * A bot's phone calls, as the Phone app lists Recents: who was called, when and how it went, with
 * the summary under it. A call opens with its transcript and recording.
 */
export function BotCallsSheet() {
  const gt = useGT();
  const navigation = useMatterNavigation();
  const tintFill = useMatterTintFill();
  const { params } = useMatterRoute<MatterRootParamList, "BotCalls">();
  const entry = useMachineBot(params.environmentId, params.botId);
  const phone = useMatterPhone();
  const captionInk = useComposerQuietInk();
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Done is a native bar item
  useLayoutEffect(() => {
    navigation.setOptions({
      unstable_headerRightItems: (): NativeStackHeaderItem[] => [
        {
          type: "button",
          label: gt`Done`,
          variant: "done",
          tintColor: tintFill,
          onPress: () => navigation.goBack(),
        },
      ],
    });
  }, [navigation, gt, tintFill]);
  const name = entry?.bot.name ?? "";
  const on = phone.machines.some((id) => id === params.environmentId);
  // Off is what the machine said of its add-ons, never what a slow or failed answer looks like.
  if (!on && phone.answered.has(params.environmentId)) {
    return (
      <MGroupedScreen>
        <MEmptyState
          symbol="phone"
          title={gt`Phone Calls Is Off`}
          description={gt`Turn on Phone Calls in Settings → Bots and add-ons on the machine that runs ${{ name }}.`}
        />
      </MGroupedScreen>
    );
  }
  const loaded = phone.loaded.has(params.environmentId);
  if ((!on && !phone.asking) || (on && !loaded && phone.unreachable.has(params.environmentId))) {
    return (
      <MGroupedScreen>
        <MEmptyState
          symbol="wifi.slash"
          title={gt`Couldn’t Load Calls`}
          description={gt`Matter couldn’t reach the machine that runs ${{ name }}. Check its connection and open Calls again.`}
        />
      </MGroupedScreen>
    );
  }
  if (!on || !loaded) {
    return (
      <View style={styles.loading}>
        <ActivityIndicator color={MatterColors.secondaryLabel} />
      </View>
    );
  }
  const calls = callsForBot(phone.calls.values(), params);
  if (calls.length === 0) {
    return (
      <MGroupedScreen>
        <MEmptyState
          symbol="phone"
          title={gt`No Calls Yet`}
          description={gt`Calls ${{ name }} makes will appear here.`}
        />
      </MGroupedScreen>
    );
  }
  return (
    <MGroupedScreen>
      <MSection
        captionInk={captionInk}
        footer={gt`${{ name }} asks for your approval in its chat before every call.`}
      >
        {calls.map((item) => (
          <CallListRow
            key={item.call.id}
            entry={item}
            onPress={() =>
              navigation.navigate("PhoneCall", {
                environmentId: item.environmentId,
                callId: item.call.id,
              })
            }
          />
        ))}
      </MSection>
    </MGroupedScreen>
  );
}

/**
 * Recents' row: who, with the day trailing; then how it went in label ink, so the outcome is what
 * the eye lands on; then what the call reached.
 */
function CallListRow(props: { readonly entry: MachineCall; readonly onPress: () => void }) {
  const standing = useStandingWords();
  const outcome = useOutcomeWords();
  const onTextLayout = useMatterRowTextEdge();
  // At the accessibility sizes the name takes the row's width and a second line; the day joins the time.
  const largeText = useAccessibilityTextSize();
  const { call } = props.entry;
  const onLine = isCallOnLine(call);
  const placed = new Date(call.createdAt);
  const day = placed.toLocaleDateString([], { month: "short", day: "numeric" });
  const time = placed.toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
  const length = callLengthMs(call);
  const state = onLine ? standing(callStanding(call)) : outcome(call);
  const facts = [time, length === null ? null : formatCallClock(length)]
    .filter(Boolean)
    .join(" · ");
  const detail = call.summary ?? call.error;
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={[call.recipientName, state, `${day}, ${facts}`, detail]
        .filter(Boolean)
        .join(". ")}
      onPress={props.onPress}
      style={({ pressed }) => [styles.row, pressed ? { backgroundColor: PRESSED } : null]}
    >
      <CallDisc call={call} size={29} />
      <View style={styles.text} onLayout={onTextLayout}>
        <View style={styles.titleLine}>
          <MText numberOfLines={largeText ? 2 : 1} style={styles.name}>
            {call.recipientName}
          </MText>
          {largeText ? null : (
            <CallQuietText variant="subheadline" numberOfLines={1}>
              {day}
            </CallQuietText>
          )}
        </View>
        <MText variant="subheadline">
          <MText variant="subheadline" weight="600">
            {state}
          </MText>
          <CallQuietText variant="subheadline">
            {`  ${largeText ? `${day}, ${facts}` : facts}`}
          </CallQuietText>
        </MText>
        {detail ? (
          <CallQuietText variant="subheadline" numberOfLines={2}>
            {detail}
          </CallQuietText>
        ) : null}
      </View>
      <MChevron />
    </Pressable>
  );
}

const PRESSED = PlatformColor("systemGray4");

const styles = StyleSheet.create({
  row: {
    flexDirection: "row",
    alignItems: "center",
    gap: 12,
    paddingHorizontal: 16,
    paddingVertical: 11,
  },
  text: { flex: 1, minWidth: 0, gap: 2 },
  titleLine: { flexDirection: "row", alignItems: "baseline", gap: 8 },
  name: { flex: 1, minWidth: 0 },
  loading: {
    flex: 1,
    paddingTop: 96,
    alignItems: "center",
    backgroundColor: MatterColors.groupedBackground,
  },
});
