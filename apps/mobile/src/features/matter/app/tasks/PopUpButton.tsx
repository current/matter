import type { MenuAction } from "@react-native-menu/menu";
import { useColorScheme, View, StyleSheet } from "react-native";

import { AccessibleMenuView } from "../ui/AccessibleMenuView";
import { selectionHaptic } from "../ui/haptics";
import { MSymbol } from "../ui/MSymbol";
import { MText } from "../ui/MText";
import { useMatterGlyphScale } from "../ui/tokens";

export interface PopUpChoice {
  readonly id: string;
  readonly label: string;
  readonly on: boolean;
}

/**
 * The pop-up button beside a section's title, as Health and Screen Time put a list's own choices
 * there: the current choice in words, with every group of choices in one native menu.
 */
export function PopUpButton(props: {
  readonly label: string;
  readonly value: string;
  readonly groups: readonly (readonly PopUpChoice[])[];
  readonly onSelect: (id: string) => void;
}) {
  const scheme = useColorScheme();
  const scale = useMatterGlyphScale();
  const toAction = (choice: PopUpChoice): MenuAction => ({
    id: choice.id,
    title: choice.label,
    state: choice.on ? "on" : "off",
  });
  const [only] = props.groups;
  return (
    <AccessibleMenuView
      accessible
      accessibilityRole="button"
      accessibilityLabel={props.label}
      accessibilityValue={{ text: props.value }}
      actions={
        props.groups.length === 1 && only
          ? only.map(toAction)
          : props.groups.map((group, index) => ({
              id: `group:${index}`,
              title: "",
              displayInline: true,
              subactions: group.map(toAction),
            }))
      }
      themeVariant={scheme === "dark" ? "dark" : "light"}
      shouldOpenOnLongPress={false}
      isAnchoredToRight
      hitSlop={HIT_SLOP}
      onPressAction={({ nativeEvent }) => {
        selectionHaptic();
        props.onSelect(nativeEvent.event);
      }}
    >
      <View style={styles.button}>
        <MText variant="subheadline" color="secondaryLabel">
          {props.value}
        </MText>
        <MSymbol
          name="chevron.up.chevron.down"
          size={12 * scale}
          weight="medium"
          color="secondaryLabel"
        />
      </View>
    </AccessibleMenuView>
  );
}

const HIT_SLOP = { top: 12, bottom: 12, left: 12, right: 12 };

const styles = StyleSheet.create({
  button: { flexDirection: "row", alignItems: "center", gap: 4 },
});
