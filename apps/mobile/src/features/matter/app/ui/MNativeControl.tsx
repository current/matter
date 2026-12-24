import { Host, Picker, Text as SwiftText } from "@expo/ui/swift-ui";
import { pickerStyle, tag } from "@expo/ui/swift-ui/modifiers";
import type { ReactNode } from "react";
import { StyleSheet, View } from "react-native";

import { selectionHaptic } from "./haptics";
import { useMatterTint } from "./tokens";

/** UIKit's sizes for the controls, replaced by the largest each one has shown at. */
const ROOM = {
  segmented: { width: 0, height: 32 },
  slider: { width: 0, height: 34 },
  stepper: { width: 94, height: 32 },
  time: { width: 86, height: 34 },
  date: { width: 130, height: 34 },
  dateTime: { width: 220, height: 34 },
};

/**
 * A SwiftUI control in a React Native page. SwiftUI reports its size after the page's first frame,
 * so the control's room is kept for it from the start and nothing around it moves.
 */
export function MNativeControl(props: {
  readonly kind: keyof typeof ROOM;
  readonly seedColor?: Parameters<typeof Host>[0]["seedColor"];
  readonly children: ReactNode;
}) {
  const room = ROOM[props.kind];
  const hugs = room.width > 0;
  const tint = useMatterTint();
  return (
    <View
      onLayout={({ nativeEvent: { layout } }) => {
        ROOM[props.kind] = {
          width: hugs ? Math.max(room.width, layout.width) : 0,
          height: Math.max(room.height, layout.height),
        };
      }}
      style={[
        styles.room,
        { minHeight: room.height },
        hugs ? { minWidth: room.width, alignItems: "flex-end" } : styles.stretch,
      ]}
    >
      <Host
        matchContents={hugs ? true : { vertical: true }}
        seedColor={props.seedColor ?? tint}
        style={hugs ? undefined : styles.host}
      >
        {props.children}
      </Host>
    </View>
  );
}

/** UIKit's segmented control, for two to four short choices. */
export function MSegmented<Value extends string>(props: {
  readonly label?: string;
  readonly choices: ReadonlyArray<{ readonly value: Value; readonly label: string }>;
  readonly selected: Value | undefined;
  readonly disabled?: boolean;
  readonly onSelect: (value: Value) => void;
}) {
  return (
    <MNativeControl kind="segmented">
      <Picker
        label={props.label}
        selection={props.selected ?? null}
        onSelectionChange={(value: Value | null) => {
          if (value === null || props.disabled) return;
          selectionHaptic();
          props.onSelect(value);
        }}
        modifiers={[pickerStyle("segmented")]}
      >
        {props.choices.map((choice) => (
          <SwiftText key={choice.value} modifiers={[tag(choice.value)]}>
            {choice.label}
          </SwiftText>
        ))}
      </Picker>
    </MNativeControl>
  );
}

const styles = StyleSheet.create({
  room: { justifyContent: "center" },
  stretch: { alignSelf: "stretch" },
  host: { alignSelf: "stretch" },
});
