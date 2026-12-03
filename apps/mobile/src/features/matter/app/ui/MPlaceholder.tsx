import type { SFSymbol } from "expo-symbols";
import { useGT } from "gt-react-native";
import type { ReactNode } from "react";
import { StyleSheet, View } from "react-native";

import { setMatterInterface } from "../matterInterfaceStore";
import { MButton } from "./MButton";
import { MEmptyState } from "./MEmptyState";
import { MText } from "./MText";

/**
 * A screen the rebuild has not reached yet (phase 2) and that has nothing to show: it says so
 * and opens the classic interface, which still has the full feature.
 */
export function MPlaceholder(props: {
  readonly symbol: SFSymbol;
  readonly title: string;
  readonly description: string;
  readonly children?: ReactNode;
}) {
  return (
    <View style={styles.hero}>
      <MEmptyState symbol={props.symbol} title={props.title} description={props.description}>
        <OpenClassicButton />
      </MEmptyState>
      {props.children}
    </View>
  );
}

/** The same notice under real data, as a group footer, so the data leads. */
export function MPlaceholderNote(props: { readonly description: string }) {
  return (
    <View style={styles.note}>
      <MText variant="footnote" color="secondaryLabel" style={styles.noteText}>
        {props.description}
      </MText>
      <OpenClassicButton />
    </View>
  );
}

function OpenClassicButton() {
  const gt = useGT();
  return (
    <MButton
      variant="tinted"
      size="small"
      title={gt("Open in Classic Interface")}
      onPress={() => setMatterInterface("classic")}
    />
  );
}

const styles = StyleSheet.create({
  hero: { paddingVertical: 24, gap: 24 },
  note: { alignItems: "center", gap: 10, paddingHorizontal: 32, paddingTop: 8, paddingBottom: 20 },
  noteText: { textAlign: "center" },
});
