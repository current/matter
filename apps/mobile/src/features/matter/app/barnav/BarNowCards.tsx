import { ChatTile } from "../drawer/DrawerRows";
import type { EnvironmentProject } from "@t3tools/client-runtime/state/models";
import { useGT, useMessages } from "gt-react-native";
import { useState } from "react";
import { PlatformColor, Pressable, StyleSheet, useColorScheme, View } from "react-native";

import { matterTimelineStateLabel } from "../../timeline/matterTimelineCopy";
import type { ChatsListEntry } from "../chats/chatsTimeline";
import { useLatestReplies } from "../drawer/latestReplies";
import { projectTileTint } from "../drawer/projectTile";
import { OrchestrateMark, useOrchestrateLabel } from "../orchestrate/OrchestrateMark";
import { tapHaptic } from "../ui/haptics";
import { MText } from "../ui/MText";
import { MatterColors, type PageMargins } from "../ui/tokens";

type ChatEntry = Extract<ChatsListEntry, { type: "chat" }>;

/** The Glass Bar's card family: the crew's gallery shares these. */
export const BAR_CARD = { radius: 26, gap: 12, pad: 16, glyph: 44, dot: 8 } as const;

/** A UIKit system colour by name, outside render so the compiler sees no component call. */
function systemColor(name: string) {
  return PlatformColor(name);
}

function columnsFor(width: number) {
  return width >= 900 ? 4 : width >= 600 ? 3 : 2;
}

/**
 * What is alive right now (chats that need you, then the ones running) as big cards washed in
 * their project's colour, the way the reference leads with its boards.
 */
export function BarNowCards(props: {
  readonly entries: ReadonlyArray<ChatEntry>;
  readonly projectByKey: ReadonlyMap<string, EnvironmentProject>;
  readonly margins: PageMargins;
  readonly onOpen: (entry: ChatEntry) => void;
}) {
  const gt = useGT();
  const [width, setWidth] = useState(0);
  const count = columnsFor(width);
  const inner = width - props.margins.left - props.margins.right;
  const cardWidth = width > 0 ? (inner - BAR_CARD.gap * (count - 1)) / count : 0;
  if (props.entries.length === 0) return null;
  const needs = props.entries.filter((entry) => entry.state.tone === "needs").length;
  return (
    <View onLayout={(event) => setWidth(event.nativeEvent.layout.width)} style={styles.block}>
      <MText
        variant="title3"
        weight="700"
        accessibilityRole="header"
        style={{ paddingLeft: props.margins.left, paddingRight: props.margins.right }}
      >
        {needs > 0 ? gt`Needs You` : gt({ context: "chats running right now" })`Now`}
      </MText>
      {cardWidth > 0 ? (
        <View
          style={[
            styles.grid,
            { paddingLeft: props.margins.left, paddingRight: props.margins.right },
          ]}
        >
          {props.entries.map((entry) => (
            <NowCard
              key={entry.key}
              entry={entry}
              width={cardWidth}
              project={
                entry.item.projectKey ? props.projectByKey.get(entry.item.projectKey) : undefined
              }
              onOpen={props.onOpen}
            />
          ))}
        </View>
      ) : null}
    </View>
  );
}

function NowCard(props: {
  readonly entry: ChatEntry;
  readonly width: number;
  readonly project: EnvironmentProject | undefined;
  readonly onOpen: (entry: ChatEntry) => void;
}) {
  const m = useMessages();
  const orchestrate = useOrchestrateLabel();
  const dark = useColorScheme() === "dark";
  const replies = useLatestReplies();
  const { item, state } = props.entry;
  const label = matterTimelineStateLabel(
    { tone: state.tone, needsKind: state.tone === "needs" ? state.kind : null },
    m,
  );
  const needs = state.tone === "needs";
  const reply = replies.get(item.key)?.text.replace(/\s+/g, " ").trim() || null;
  const tint = props.project ? projectTileTint(props.project) : "systemGray";
  const name = [item.projectName, item.providerName].filter(Boolean).join(" · ");
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={[
        item.title,
        item.orchestrator === true ? orchestrate : null,
        label,
        name,
        reply,
      ]
        .filter(Boolean)
        .join(", ")}
      onPress={() => {
        tapHaptic();
        props.onOpen(props.entry);
      }}
      style={({ pressed }) => [
        styles.card,
        { width: props.width, transform: [{ scale: pressed ? 0.97 : 1 }] },
      ]}
    >
      <View
        pointerEvents="none"
        style={[
          StyleSheet.absoluteFill,
          { backgroundColor: systemColor(tint), opacity: dark ? 0.26 : 0.14 },
        ]}
      />
      <View style={styles.top}>
        <ChatTile project={props.project} size={BAR_CARD.glyph} />
        {item.orchestrator === true ? (
          <View style={styles.mark}>
            <OrchestrateMark size={15} />
          </View>
        ) : null}
      </View>
      <View style={styles.text}>
        <MText variant="headline" numberOfLines={2}>
          {item.title}
        </MText>
        {name ? (
          <MText variant="footnote" color="secondaryInk" numberOfLines={1}>
            {name}
          </MText>
        ) : null}
        <View style={styles.state}>
          <View
            style={[
              styles.dot,
              {
                backgroundColor: needs
                  ? MatterColors.orange
                  : state.tone === "failed"
                    ? MatterColors.red
                    : MatterColors.green,
              },
            ]}
          />
          <MText variant="subheadline" weight="600" numberOfLines={1} style={styles.fill}>
            {label}
          </MText>
        </View>
        {reply ? (
          <MText variant="footnote" color="secondaryInk" numberOfLines={3}>
            {reply}
          </MText>
        ) : null}
      </View>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  fill: { flex: 1 },
  block: { gap: 10, paddingTop: 4, paddingBottom: 18 },
  grid: { flexDirection: "row", flexWrap: "wrap", gap: BAR_CARD.gap },
  card: {
    padding: BAR_CARD.pad,
    // The last line box hangs about 5pt below its baseline, so its ink sits 16pt off the foot.
    paddingBottom: BAR_CARD.pad - 5,
    gap: 14,
    borderRadius: BAR_CARD.radius,
    borderCurve: "continuous",
    overflow: "hidden",
    backgroundColor: MatterColors.groupedCell,
  },
  top: { flexDirection: "row" },
  mark: { flex: 1, alignItems: "flex-end" },
  text: { gap: 3 },
  state: { flexDirection: "row", alignItems: "center", gap: 6, marginTop: 4 },
  dot: { width: BAR_CARD.dot, height: BAR_CARD.dot, borderRadius: BAR_CARD.dot / 2 },
});
