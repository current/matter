import type { EnvironmentProject } from "@t3tools/client-runtime/state/models";
import type { MatterTimelineRowState } from "@t3tools/client-runtime/matter/timeline-feed";
import { useMessages } from "gt-react-native";
import { memo } from "react";
import { PlatformColor, Pressable, StyleSheet, useWindowDimensions, View } from "react-native";

import { ProjectFavicon } from "../../../../components/ProjectFavicon";
import { ProviderIcon } from "../../../../components/ProviderIcon";
import { matterTimelineStateLabel } from "../../timeline/matterTimelineCopy";
import { MText } from "../ui/MText";
import { MatterColors, type MatterColorName } from "../ui/tokens";
import type { ChatsListEntry } from "./chatsTimeline";

type ChatEntry = Extract<ChatsListEntry, { type: "chat" }>;

const STATE_COLOR: Record<MatterTimelineRowState["tone"], MatterColorName> = {
  needs: "orange",
  running: "green",
  background: "secondaryLabel",
  failed: "red",
  idle: "secondaryLabel",
};

function stateTime(state: MatterTimelineRowState): string {
  return "elapsed" in state ? state.elapsed : state.age;
}

/**
 * A chat in the list: project icon, title, and on line two the provider, project and branch.
 * The trailing edge names what it waits on, how long it has run, or how old it is. Older chats
 * take one line, as the Timeline files them.
 */
export const ChatRow = memo(function ChatRow(props: {
  readonly entry: ChatEntry;
  readonly project: EnvironmentProject | undefined;
  readonly selected: boolean;
  readonly margin: number;
  readonly onOpen: (entry: ChatEntry) => void;
}) {
  const m = useMessages();
  // Accessibility text sizes stack the time under a wrapping title, as Mail does.
  const stacked = useWindowDimensions().fontScale >= 1.6;
  const { item, state, compact } = props.entry;
  const label = matterTimelineStateLabel(
    { tone: state.tone, needsKind: state.tone === "needs" ? state.kind : null },
    m,
  );
  const time = stateTime(state);
  const trailing = label ? `${label} ${time}`.trim() : time;
  const iconSize = compact ? 22 : 30;
  const leading = props.project ? (
    <ProjectFavicon
      environmentId={props.project.environmentId}
      faviconPath={props.project.faviconPath}
      projectIcon={props.project.projectIcon}
      projectTitle={props.project.title}
      workspaceRoot={props.project.workspaceRoot}
      size={iconSize}
    />
  ) : (
    <ProviderIcon provider={item.driver ?? undefined} size={iconSize} />
  );
  const quiet = item.settled || item.snoozed;
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={[item.title, label, props.entry.detail].filter(Boolean).join(", ")}
      accessibilityState={{ selected: props.selected }}
      onPress={() => props.onOpen(props.entry)}
      style={({ pressed }) => [
        styles.row,
        { paddingLeft: props.margin, minHeight: compact ? 44 : 66 },
        pressed || props.selected ? { backgroundColor: PlatformColor("systemGray5") } : null,
      ]}
    >
      {item.unread ? <View style={[styles.unread, { left: props.margin / 2 - 4 }]} /> : null}
      <View
        style={[
          styles.leading,
          stacked ? styles.leadingTop : null,
          { width: iconSize, opacity: quiet ? 0.5 : 1 },
        ]}
      >
        {leading}
      </View>
      <View
        style={[
          styles.body,
          { paddingRight: props.margin },
          props.entry.last ? null : styles.separator,
        ]}
      >
        <View style={stacked ? null : styles.line}>
          <MText
            numberOfLines={stacked ? 3 : 1}
            weight={item.unread ? "600" : undefined}
            color={quiet ? "secondaryLabel" : "label"}
            style={styles.title}
          >
            {item.title}
          </MText>
          <MText variant="subheadline" color={STATE_COLOR[state.tone]} tabular>
            {trailing}
          </MText>
        </View>
        {compact || props.entry.detail.length === 0 ? null : (
          <MText variant="subheadline" color="secondaryLabel" numberOfLines={stacked ? 2 : 1}>
            {props.entry.detail}
          </MText>
        )}
      </View>
    </Pressable>
  );
});

const styles = StyleSheet.create({
  row: { flexDirection: "row", alignItems: "stretch", gap: 12 },
  unread: {
    position: "absolute",
    top: "50%",
    marginTop: -4,
    width: 8,
    height: 8,
    borderRadius: 4,
    backgroundColor: MatterColors.blue,
  },
  leading: { alignItems: "center", justifyContent: "center" },
  leadingTop: { justifyContent: "flex-start", paddingTop: 14 },
  body: { flex: 1, minWidth: 0, justifyContent: "center", paddingVertical: 10, gap: 2 },
  separator: {
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: MatterColors.separator,
  },
  line: { flexDirection: "row", alignItems: "baseline", gap: 8 },
  title: { flex: 1, minWidth: 0 },
});
