import { useGT } from "gt-react-native";
import { Modal, ScrollView, StyleSheet, View } from "react-native";
import { useClosesForLinks } from "../../../../native/presentedRoutes";
import { MButton } from "../ui/MButton";
import { MText } from "../ui/MText";
import { MatterColors } from "../ui/tokens";

export function BotActionConfirmation(props: {
  title: string;
  message: string;
  confirmText: string;
  destructive?: boolean;
  onCancel: () => void;
  onConfirm: () => void;
}) {
  const gt = useGT();
  useClosesForLinks(true, props.onCancel);
  return (
    <Modal transparent animationType="fade" onRequestClose={props.onCancel}>
      <View style={styles.scrim}>
        <View accessibilityViewIsModal onAccessibilityEscape={props.onCancel} style={styles.card}>
          <ScrollView bounces={false} contentContainerStyle={styles.content}>
            <MText accessibilityRole="header" variant="headline" align="center">
              {props.title}
            </MText>
            <MText align="center" variant="callout">
              {props.message}
            </MText>
            <View style={styles.actions}>
              <MButton variant="plain" title={gt`Cancel`} onPress={props.onCancel} />
              <MButton
                variant="plain"
                destructive={props.destructive}
                title={props.confirmText}
                onPress={props.onConfirm}
              />
            </View>
          </ScrollView>
        </View>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  scrim: {
    flex: 1,
    padding: 24,
    justifyContent: "center",
    alignItems: "center",
    backgroundColor: "rgba(0,0,0,0.42)",
  },
  card: {
    width: "100%",
    maxWidth: 360,
    maxHeight: "85%",
    borderRadius: 24,
    borderCurve: "continuous",
    overflow: "hidden",
    backgroundColor: MatterColors.groupedCell,
  },
  content: { paddingHorizontal: 16, paddingTop: 22, paddingBottom: 8, gap: 10 },
  actions: {
    flexDirection: "row",
    flexWrap: "wrap",
    justifyContent: "space-evenly",
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: MatterColors.separator,
    paddingTop: 4,
  },
});
