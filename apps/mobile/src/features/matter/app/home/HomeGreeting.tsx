import { useIsFocused } from "@react-navigation/native";
import { useGT } from "gt-react-native";
import { useState } from "react";
import { StyleSheet, View, type LayoutChangeEvent } from "react-native";

import { T3Wordmark } from "../../../../components/T3Wordmark";
import { useAccountFirstName } from "../homenav/accountName";
import { useShellPalette } from "../navigation/shellPalette";
import { MText } from "../ui/MText";

/**
 * The Matter mark over "Hey <first name>," and the question, as Sleeve's Home greets you. Words on
 * screen never change: a name learned or lost meanwhile shows the next time Home does.
 */
export function HomeGreeting(props: { readonly onLayout?: (event: LayoutChangeEvent) => void }) {
  const gt = useGT();
  const known = useAccountFirstName();
  const focused = useIsFocused();
  const [name, setName] = useState(known);
  if (!focused && name !== known) setName(known);
  const palette = useShellPalette();
  const hello = name ? gt`Hey ${{ name }},` : gt`Hey there,`;
  const question = gt`how can I help you today?`;
  return (
    <View
      style={styles.block}
      onLayout={props.onLayout}
      accessible
      accessibilityRole="header"
      accessibilityLabel={`${hello} ${question}`}
    >
      <T3Wordmark height={38.5} color={palette.ink} />
      <View style={styles.lines}>
        <MText
          variant="title1"
          weight="400"
          align="center"
          style={[styles.line, { color: palette.ink }]}
        >
          {hello}
        </MText>
        <MText
          variant="title1"
          weight="400"
          align="center"
          style={[styles.line, { color: palette.secondaryInk }]}
        >
          {question}
        </MText>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  // The bottom padding lifts the block a little above the room's centre, as the reference sits.
  block: { alignItems: "center", gap: 8, paddingHorizontal: 24, paddingBottom: 8 },
  lines: { alignItems: "center" },
  line: { lineHeight: 32, letterSpacing: 0 },
});
