import { T, useGT } from "gt-react-native";
import { StyleSheet, useWindowDimensions, View } from "react-native";

import { useControlTheme } from "../../../../../components/ui/useControlTheme";
import { BUBBLE_COLOR } from "../../chat/chatColors";
import {
  sentBubbleFill,
  setSentBubbleColor,
  useSentBubbleColorSetting,
  type SentBubbleColor,
} from "../../ui/messageBubbleColor";
import { MSection } from "../../ui/MList";
import { MText } from "../../ui/MText";
import { MCheckRow, MSegmentedRow, type MChoice } from "../kit/MSettingsRows";

/** The color of messages you send, saved on this device. */
export function SentBubbleColorSection() {
  const gt = useGT();
  const { loaded, value } = useSentBubbleColorSetting();
  const scheme = useControlTheme().colorScheme;
  const fill = sentBubbleFill(value, scheme);
  const choices: MChoice<SentBubbleColor>[] = [
    { value: "default", label: gt({ context: "sent message bubble color" })`Default` },
    { value: "blue", label: gt({ context: "sent message bubble color" })`Blue` },
    { value: "green", label: gt({ context: "sent message bubble color" })`Green` },
  ];
  // A segmented control can't grow with accessibility sizes, so it becomes a checklist there.
  const large = useWindowDimensions().fontScale >= 1.6;
  return (
    <MSection
      header={gt`Sent Messages`}
      footer={gt`The color of the messages you send. Blue and Green use white text.`}
    >
      <View
        style={styles.preview}
        accessibilityElementsHidden
        importantForAccessibility="no-hide-descendants"
      >
        <MText color="secondaryLabel">
          <T>Want me to run the tests?</T>
        </MText>
        <View style={[styles.bubble, { backgroundColor: fill ?? BUBBLE_COLOR }]}>
          <MText color={fill === null ? "label" : "white"}>
            <T>Yes, go ahead.</T>
          </MText>
        </View>
      </View>
      {large ? (
        choices.map((choice) => (
          <MCheckRow
            key={choice.value}
            title={choice.label}
            checked={value === choice.value}
            disabled={!loaded}
            onPress={() => setSentBubbleColor(choice.value)}
          />
        ))
      ) : (
        <MSegmentedRow
          choices={choices}
          selected={value}
          disabled={!loaded}
          onSelect={setSentBubbleColor}
        />
      )}
    </MSection>
  );
}

const styles = StyleSheet.create({
  preview: { gap: 8, paddingHorizontal: 16, paddingVertical: 12 },
  bubble: {
    alignSelf: "flex-end",
    maxWidth: "80%",
    borderRadius: 18,
    borderCurve: "continuous",
    paddingHorizontal: 12,
    paddingVertical: 7,
  },
});
