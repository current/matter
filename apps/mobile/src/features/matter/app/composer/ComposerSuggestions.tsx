import {
  resolveProviderSkillSourceKind,
  type ProviderSkillSourceKind,
} from "@t3tools/client-runtime/providerSkills";
import { formatProviderSkillDisplayName } from "@t3tools/shared/inlineSkills";
import type { ComposerTriggerKind } from "@t3tools/shared/composerTrigger";
import type { SFSymbol } from "expo-symbols";
import { msg, useMessages } from "gt-react-native";
import { use, useState } from "react";
import { Pressable, ScrollView, StyleSheet, View } from "react-native";
import Animated, {
  Easing,
  FadeIn,
  FadeOut,
  ReduceMotion,
  useReducedMotion,
} from "react-native-reanimated";
import { scheduleOnRN } from "react-native-worklets";

import { ENVIRONMENT_MACHINE_SYMBOLS } from "../../../../components/EnvironmentMachineSymbol";
import type { ComposerCommandItem } from "../../../threads/ComposerCommandPopover";
import { PullRequestGlyph } from "../../../pull-requests/pullRequestGlyphs";
import { GlassOpaqueContext } from "../ui/GlassSurface";
import { MSymbol } from "../ui/MSymbol";
import { MText } from "../ui/MText";
import { MatterColors } from "../ui/tokens";
import { selectionHaptic } from "../ui/haptics";
import { COMPOSER_HIT } from "./composerLogic";
import { COMPOSER_REDUCED_FADE_MS } from "./composerMotion";
import { ComposerSurface } from "./ComposerSurface";

const VISIBLE_ROWS = 5;

// Where a skill comes from, as the classic menu draws it.
const SKILL_SOURCE_SYMBOL: Record<ProviderSkillSourceKind, SFSymbol> = {
  app: "square.grid.2x2",
  repo: "folder",
  project: "folder",
  personal: "person.crop.circle",
  system: "gearshape",
  other: "cube",
};
const PANEL_RADIUS = 22;

function itemSymbol(item: ComposerCommandItem): SFSymbol {
  switch (item.type) {
    case "pull-request":
      return PullRequestGlyph.pullRequest;
    case "slash-command":
    case "provider-slash-command":
      return "command";
    case "skill":
      return SKILL_SOURCE_SYMBOL[resolveProviderSkillSourceKind(item.skill)];
    case "path":
      return item.kind === "directory" ? "folder" : "doc";
    case "model":
      return "cpu";
    case "thread":
      return "bubble.left.and.text.bubble.right";
    case "environment":
      return ENVIRONMENT_MACHINE_SYMBOLS[item.machine] as SFSymbol;
  }
}

function heading(kind: ComposerTriggerKind | null, items: ReadonlyArray<ComposerCommandItem>) {
  switch (kind) {
    case "pull-request":
      return msg("Pull Requests");
    case "slash-command":
      return msg("Commands");
    case "skill":
      return msg("Skills");
    case "path":
      return items.every((item) => item.type === "path") ? msg("Files") : msg("Mentions");
    default:
      return null;
  }
}

function emptyText(kind: ComposerTriggerKind | null, loading: boolean) {
  if (loading) return kind === "path" ? msg("Searching files…") : msg("Loading…");
  switch (kind) {
    case "pull-request":
      return msg("No matching pull requests");
    case "path":
      return msg("No matching files or chats");
    case "skill":
      return msg("No skills");
    case "slash-command":
      return msg("No matching commands");
    default:
      return msg("No results");
  }
}

/**
 * What `/`, `@` and `$` can insert, in a card floating above the composer: one 44pt row per
 * item with its symbol, name and a one-line description, about five rows before it scrolls.
 * It floats outside the composer's height, so showing it never moves the transcript.
 */
export function ComposerSuggestions(props: {
  readonly items: ReadonlyArray<ComposerCommandItem>;
  readonly triggerKind: ComposerTriggerKind | null;
  readonly isLoading: boolean;
  readonly error: string | null;
  readonly rowHeight: number;
  readonly onSelect: (item: ComposerCommandItem) => void;
}) {
  const m = useMessages();
  const reduced = useReducedMotion();
  const parentOpaque = use(GlassOpaqueContext);
  const [entered, setEntered] = useState(false);
  const title = heading(props.triggerKind, props.items);
  const rowHeight = Math.max(COMPOSER_HIT, props.rowHeight);
  const entering = FadeIn.duration(reduced ? COMPOSER_REDUCED_FADE_MS : 140)
    .easing(Easing.out(Easing.cubic))
    .reduceMotion(ReduceMotion.Never)
    .withCallback((finished) => {
      "worklet";
      if (finished) scheduleOnRN(setEntered, true);
    });
  const exiting = FadeOut.duration(reduced ? COMPOSER_REDUCED_FADE_MS : 100)
    .easing(Easing.out(Easing.cubic))
    .reduceMotion(ReduceMotion.Never);
  return (
    <Animated.View entering={entering} exiting={exiting}>
      <GlassOpaqueContext value={parentOpaque && entered}>
        <ComposerSurface radius={PANEL_RADIUS} clip>
          {title ? (
            <MText variant="footnote" weight="600" color="secondaryLabel" style={styles.heading}>
              {m(title)}
            </MText>
          ) : null}
          {props.items.length > 0 ? (
            <ScrollView
              keyboardShouldPersistTaps="always"
              showsVerticalScrollIndicator={props.items.length > VISIBLE_ROWS}
              style={{ maxHeight: rowHeight * VISIBLE_ROWS + rowHeight / 2 }}
              contentContainerStyle={styles.list}
            >
              {props.items.map((item, index) => (
                <Pressable
                  key={item.id}
                  accessibilityRole="button"
                  accessibilityLabel={
                    item.description ? `${item.label}, ${item.description}` : item.label
                  }
                  onPress={() => {
                    selectionHaptic();
                    props.onSelect(item);
                  }}
                  style={({ pressed }) => [
                    styles.row,
                    { minHeight: rowHeight },
                    pressed ? { backgroundColor: MatterColors.fill } : null,
                    index > 0 ? styles.rowDivider : null,
                  ]}
                >
                  <View style={styles.symbol}>
                    <MSymbol name={itemSymbol(item)} size={17} color="secondaryLabel" />
                  </View>
                  <View style={styles.text}>
                    <MText variant="callout" weight="500" numberOfLines={1}>
                      {props.triggerKind === "slash-command" && item.type === "skill"
                        ? `/${formatProviderSkillDisplayName(item.skill)}`
                        : item.label}
                    </MText>
                    {item.description ? (
                      <MText variant="footnote" color="secondaryLabel" numberOfLines={1}>
                        {item.description}
                      </MText>
                    ) : null}
                  </View>
                </Pressable>
              ))}
            </ScrollView>
          ) : (
            <MText variant="footnote" color="secondaryLabel" style={styles.empty}>
              {props.error ?? m(emptyText(props.triggerKind, props.isLoading))}
            </MText>
          )}
        </ComposerSurface>
      </GlassOpaqueContext>
    </Animated.View>
  );
}

const styles = StyleSheet.create({
  heading: { paddingHorizontal: 16, paddingTop: 12, paddingBottom: 4 },
  list: { paddingBottom: 6 },
  row: {
    flexDirection: "row",
    alignItems: "center",
    gap: 12,
    paddingHorizontal: 16,
    paddingVertical: 6,
  },
  rowDivider: {
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: MatterColors.separator,
  },
  symbol: { width: 22, alignItems: "center" },
  text: { flex: 1, minWidth: 0 },
  empty: { paddingHorizontal: 16, paddingVertical: 14 },
});
