import { useGT } from "gt-react-native";
import { StyleSheet, View } from "react-native";

import { MSymbol } from "../ui/MSymbol";
import { MText } from "../ui/MText";
import { useMatterGlyphScale, usePageMargins } from "../ui/tokens";

export interface MachineNote {
  readonly key: string;
  readonly text: string;
}

/**
 * What a list can't vouch for (a machine offline, unable to answer, or too old). It goes under the
 * list, so a machine that drops out or comes back never moves the rows.
 */
export function MachineNotes(props: { readonly notes: ReadonlyArray<MachineNote> }) {
  const gt = useGT();
  const margins = usePageMargins();
  const scale = useMatterGlyphScale();
  if (props.notes.length === 0) return null;
  return (
    <View style={[styles.notes, { marginLeft: margins.left, marginRight: margins.right }]}>
      {props.notes.map((note) => (
        <View
          key={note.key}
          accessible
          accessibilityLabel={gt`Warning: ${{ note: note.text }}`}
          style={styles.note}
        >
          <MSymbol name="exclamationmark.triangle.fill" size={14 * scale} color="orange" />
          <MText variant="footnote" color="secondaryLabel" style={styles.text}>
            {note.text}
          </MText>
        </View>
      ))}
    </View>
  );
}

const styles = StyleSheet.create({
  notes: { gap: 6, paddingHorizontal: 16, paddingBottom: 20 },
  note: { flexDirection: "row", alignItems: "flex-start", gap: 8 },
  text: { flex: 1, minWidth: 0 },
});
