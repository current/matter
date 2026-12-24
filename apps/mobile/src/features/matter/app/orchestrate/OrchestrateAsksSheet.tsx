import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import {
  groupMatterAsks,
  matterAskFirstLine,
} from "@t3tools/client-runtime/matter/orchestrator-asks";
import type {
  EnvironmentId,
  MatterOrchestratorAsk,
  MatterOrchestratorAskState,
  ThreadId,
} from "@t3tools/contracts";
import type { NativeStackHeaderItem } from "@react-navigation/native-stack";
import type { SFSymbol } from "expo-symbols";
import { part, plural, useGT } from "gt-react-native";
import { useLayoutEffect, useState } from "react";
import { ActivityIndicator, PlatformColor, Pressable, StyleSheet, View } from "react-native";

import { useComposerQuietInk } from "../composer/ComposerRow";
import {
  useMatterNavigation,
  useMatterRoute,
  type MatterRootParamList,
} from "../navigation/matterRoutes";
import { useOpenLinkedChat } from "../navigation/useOpenChat";
import { MEmptyState } from "../ui/MEmptyState";
import { MChevron, MSection, useMatterRowTextEdge } from "../ui/MList";
import { MSymbol } from "../ui/MSymbol";
import { MText } from "../ui/MText";
import { MGroupedScreen } from "../ui/MScreen";
import { MatterColors, useMatterGlyphScale, useMatterTint, useMatterTintFill } from "../ui/tokens";
import { useOrchestrateNeedsInk } from "./OrchestrateMark";
import { useMatterOrchestratorThread } from "./orchestratorStore";

/**
 * What the user asked an Orchestrate lead, as the Mac lists it: one list with a glyph per state,
 * what waits on the user first, and what finished folded under it. A delegated ask opens the chat holding it.
 */
export function OrchestrateAsksSheet() {
  const gt = useGT();
  const navigation = useMatterNavigation();
  const tintFill = useMatterTintFill();
  const captionInk = useComposerQuietInk();
  const { params } = useMatterRoute<MatterRootParamList, "OrchestrateAsks">();
  const openLinkedChat = useOpenLinkedChat();
  const [showFinished, setShowFinished] = useState(false);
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
  // The lead files asks mid-turn; while the sheet is open it reads them every few seconds.
  const state = useMatterOrchestratorThread(
    scopeThreadRef(params.environmentId as EnvironmentId, params.threadId as ThreadId),
    { live: true },
  );
  if (state === null) {
    return (
      <View style={styles.loading}>
        <ActivityIndicator color={MatterColors.secondaryLabel} />
      </View>
    );
  }
  const { open, closed } = groupMatterAsks(state.asks);
  if (open.length === 0 && closed.length === 0) {
    return (
      <MGroupedScreen>
        <MEmptyState
          symbol="checklist"
          title={gt`No Asks Yet`}
          description={gt`What you ask the lead shows here, with where each ask stands.`}
        />
      </MGroupedScreen>
    );
  }
  const openChild = (ask: MatterOrchestratorAsk) => {
    if (ask.childThreadId === null) return;
    const child = { environmentId: params.environmentId, threadId: ask.childThreadId };
    navigation.goBack();
    openLinkedChat(child);
  };
  const row = (ask: MatterOrchestratorAsk) => (
    <AskRow key={ask.messageId} ask={ask} onOpenChild={() => openChild(ask)} />
  );
  return (
    <MGroupedScreen>
      <MSection captionInk={captionInk}>
        {open.map(row)}
        {closed.length > 0 ? (
          <FinishedToggle
            key="toggle"
            count={closed.length}
            expanded={showFinished}
            onToggle={() => setShowFinished((value) => !value)}
          />
        ) : null}
        {showFinished ? closed.map(row) : null}
      </MSection>
    </MGroupedScreen>
  );
}

function useStateWord(): (state: MatterOrchestratorAskState) => string {
  const gt = useGT();
  return (state) => {
    switch (state) {
      case "open":
        return gt({ context: "an Orchestrate ask the lead hasn't started" })`Not started`;
      case "planned":
        return gt({ context: "an Orchestrate ask the lead has planned" })`Planned`;
      case "delegated":
        return gt({ context: "an Orchestrate ask handed to a subagent" })`Delegated`;
      case "waiting_on_user":
        return gt({
          context: "an Orchestrate ask waiting on the user's answer",
        })`Needs your answer`;
      case "done":
        return gt({ context: "an Orchestrate ask that is finished" })`Done`;
      case "dropped":
        return gt({ context: "an Orchestrate ask the lead dropped" })`Dropped`;
    }
  };
}

const ASK_LOOK: Readonly<
  Record<
    MatterOrchestratorAskState,
    { readonly symbol: SFSymbol; readonly color: "secondaryLabel" | "orange" }
  >
> = {
  open: { symbol: "circle.dashed", color: "secondaryLabel" },
  planned: { symbol: "clock", color: "secondaryLabel" },
  delegated: { symbol: "person.2", color: "secondaryLabel" },
  waiting_on_user: { symbol: "questionmark.circle", color: "orange" },
  done: { symbol: "checkmark.circle", color: "secondaryLabel" },
  dropped: { symbol: "circle.slash", color: "secondaryLabel" },
};

/** The ask's state glyph and first line; under it where it stands and the lead's note. */
function AskRow(props: { readonly ask: MatterOrchestratorAsk; readonly onOpenChild: () => void }) {
  const gt = useGT();
  const word = useStateWord();
  const needsInk = useOrchestrateNeedsInk();
  const quietInk = useComposerQuietInk();
  const scale = useMatterGlyphScale();
  const onTextLayout = useMatterRowTextEdge();
  const { ask } = props;
  const waiting = ask.state === "waiting_on_user";
  const opens = ask.state === "delegated" && ask.childThreadId !== null;
  const title = matterAskFirstLine(ask.text);
  const state = word(ask.state);
  const label = [title, state, ask.note].filter(Boolean).join(". ");
  const look = ASK_LOOK[ask.state];
  const body = (
    <>
      <View style={[styles.glyph, { width: 22 * scale, paddingTop: 2 * scale }]}>
        <MSymbol name={look.symbol} size={18 * scale} color={look.color} />
      </View>
      <View style={styles.text} onLayout={onTextLayout}>
        <MText numberOfLines={2}>{title}</MText>
        <MText variant="subheadline" style={{ color: waiting ? needsInk : quietInk }}>
          {state}
          {ask.note ? (
            // The question the lead waits on is the user's to answer: label ink, not the quiet one.
            <MText variant="subheadline" style={waiting ? null : { color: quietInk }}>
              {`\u00a0· ${ask.note}`}
            </MText>
          ) : null}
        </MText>
      </View>
    </>
  );
  if (!opens) {
    return (
      <View accessible accessibilityLabel={label} style={styles.row}>
        {body}
      </View>
    );
  }
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityHint={gt`Opens the chat working on it`}
      onPress={props.onOpenChild}
      style={({ pressed }) => [styles.row, pressed ? { backgroundColor: PRESSED } : null]}
    >
      {body}
      <MChevron />
    </Pressable>
  );
}

/** "N finished": done and dropped asks stay folded until asked for, as Reminders hides completed. */
function FinishedToggle(props: {
  readonly count: number;
  readonly expanded: boolean;
  readonly onToggle: () => void;
}) {
  const gt = useGT();
  const scale = useMatterGlyphScale();
  const onTextLayout = useMatterRowTextEdge();
  const tint = useMatterTint();
  const count = props.count;
  const finished = gt`${plural(
    { count },
    {
      one: part`${{ count }} finished`,
      other: part`${{ count }} finished`,
    },
  )}`;
  const label = props.expanded ? gt`Hide Finished` : finished;
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityState={{ expanded: props.expanded }}
      accessibilityLabel={label}
      onPress={props.onToggle}
      style={({ pressed }) => [styles.row, pressed ? { backgroundColor: PRESSED } : null]}
    >
      <View style={styles.text} onLayout={onTextLayout}>
        <MText style={{ color: tint }}>{label}</MText>
      </View>
      <MSymbol
        name={props.expanded ? "chevron.down" : "chevron.forward"}
        size={14 * scale}
        weight="semibold"
        color="tertiaryLabel"
      />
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
    minHeight: 44,
  },
  glyph: { alignSelf: "flex-start", alignItems: "center" },
  text: { flex: 1, minWidth: 0, gap: 2 },
  loading: {
    flex: 1,
    paddingTop: 96,
    alignItems: "center",
    backgroundColor: MatterColors.groupedBackground,
  },
});
