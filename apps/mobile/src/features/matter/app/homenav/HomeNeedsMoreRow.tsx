import { part, plural, useGT } from "gt-react-native";
import { Pressable, StyleSheet } from "react-native";

import { setMatterTimelineFold } from "../../timeline/matterTimelineFolds";
import { DisclosureChevron } from "../chat/DisclosureChevron";
import { chatRowTextInset } from "../chats/ChatRow";
import { selectionHaptic } from "../ui/haptics";
import { MATTER_STATE_INK } from "../ui/MStateMark";
import { MText } from "../ui/MText";
import { MatterSpace, type PageMargins } from "../ui/tokens";
import { HOME_NEEDS_FOLD } from "./homeList";

/**
 * The rest of the chats that need you, behind one disclosure row. It keeps its place under the
 * three that show, so the tap that opened it folds it again.
 */
export function HomeNeedsMoreRow(props: {
  readonly count: number;
  readonly open: boolean;
  readonly margins: PageMargins;
}) {
  const gt = useGT();
  const { count, open, margins } = props;
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityState={{ expanded: open }}
      onPress={() => {
        selectionHaptic();
        setMatterTimelineFold(HOME_NEEDS_FOLD, !open);
      }}
      style={({ pressed }) => [
        styles.row,
        {
          paddingLeft: chatRowTextInset(margins.left),
          paddingRight: margins.right,
          opacity: pressed ? 0.6 : 1,
        },
      ]}
    >
      <MText variant="subheadline" weight="500" color={MATTER_STATE_INK.needs} style={styles.words}>
        {gt`${plural(
          { count },
          {
            one: part`${{ count }} more needs you`,
            other: part`${{ count }} more need you`,
          },
        )}`}
      </MText>
      <DisclosureChevron open={open} />
    </Pressable>
  );
}

const styles = StyleSheet.create({
  row: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    minHeight: MatterSpace.hit,
    paddingVertical: 11,
  },
  words: { flex: 1 },
});
