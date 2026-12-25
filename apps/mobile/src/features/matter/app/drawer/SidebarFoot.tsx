import { Button, Host, Image, Menu, Section, Text, Toggle } from "@expo/ui/swift-ui";
import {
  accessibilityLabel,
  buttonBorderShape,
  buttonStyle,
  frame,
  menuOrder,
} from "@expo/ui/swift-ui/modifiers";
import type { MenuAction } from "@react-native-menu/menu";
import { useGT } from "gt-react-native";
import { Pressable, StyleSheet, useColorScheme, View } from "react-native";

import { useAccountFirstName } from "../homenav/accountName";
import { MachineTroubleBadge } from "../machines/MachineTroubleBadge";
import type { MachineTrouble } from "../machines/useMachineTrouble";
import { useGlassEffect } from "../ui/GlassSurface";
import { MSymbol } from "../ui/MSymbol";
import { MText } from "../ui/MText";
import { selectionHaptic } from "../ui/haptics";
import { MatterColors } from "../ui/tokens";
import type { SidebarNav } from "./SidebarRail";

/**
 * The Duo sidebar's foot: the account, which opens Settings, and one glass button holding the rest.
 * SwiftUI's own Menu on a glass button, so the button's glass grows into the menu.
 */
export function SidebarFoot(props: {
  readonly navs: readonly SidebarNav[];
  readonly filter: {
    readonly actions: readonly MenuAction[];
    readonly onPick: (id: string) => void;
  };
  readonly edge: number;
  /** Where the rows' words start, for the name to stand under them with its disc under the faces. */
  readonly words: number | undefined;
  readonly trailing: number;
  readonly bottom: number;
  /** What is wrong with a machine: the account wears a badge, and leads there. */
  readonly trouble: MachineTrouble | null;
  readonly onAccount: () => void;
}) {
  const gt = useGT();
  const name = useAccountFirstName();
  const notConnected = props.trouble?.kind === "not-connected";
  const dark = useColorScheme() === "dark";
  const glass = useGlassEffect();
  return (
    <View
      pointerEvents="box-none"
      style={[
        styles.foot,
        {
          paddingLeft: props.edge + (props.words ? 0 : 2),
          paddingRight: props.trailing,
          paddingBottom: props.bottom,
        },
      ]}
    >
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={[name, gt`Settings`, props.trouble?.text].filter(Boolean).join(", ")}
        onPress={() => {
          selectionHaptic();
          props.onAccount();
        }}
        style={({ pressed }) => [
          styles.account,
          props.words ? { gap: props.words - props.edge - DISC } : null,
          { opacity: pressed ? 0.55 : 1 },
        ]}
      >
        <View style={styles.disc}>
          {name ? (
            <MText
              weight="600"
              color="secondaryLabel"
              maxFontSizeMultiplier={1}
              style={styles.initial}
            >
              {name.charAt(0).toUpperCase()}
            </MText>
          ) : (
            <MSymbol name="person.fill" size={14} color="secondaryLabel" />
          )}
          {props.trouble ? <MachineTroubleBadge style={styles.alert} /> : null}
        </View>
        <MText numberOfLines={1} maxFontSizeMultiplier={1.4} style={styles.name}>
          {notConnected ? props.trouble.text : (name ?? gt`Settings`)}
        </MText>
      </Pressable>
      <Host key={glass.key} matchContents alignment="trailing" ignoreSafeArea="all">
        <Menu
          label={
            <Image
              systemName="square.grid.2x2"
              size={19}
              color={dark ? "#FFFFFF" : "#000000"}
              modifiers={[frame({ width: 30, height: 30 }), accessibilityLabel(gt`More`)]}
            />
          }
          modifiers={[
            buttonStyle("glass"),
            buttonBorderShape("circle"),
            menuOrder("fixed"),
            accessibilityLabel(gt`More`),
          ]}
        >
          <Section>
            {props.navs.map((nav) => (
              <Button
                key={nav.key}
                label={nav.title}
                systemImage={nav.icon}
                onPress={() => {
                  selectionHaptic();
                  nav.onPress();
                }}
              />
            ))}
          </Section>
          <Menu label={gt`Filter chats`} systemImage="slider.horizontal.3">
            {props.filter.actions.map((group) => (
              <Section key={group.id} title={group.title}>
                {(group.subactions ?? []).map((action) => (
                  <Toggle
                    key={action.id}
                    isOn={action.state === "on"}
                    onIsOnChange={() => props.filter.onPick(action.id ?? "")}
                  >
                    <Text>{action.title}</Text>
                    {action.subtitle ? <Text>{action.subtitle}</Text> : null}
                  </Toggle>
                ))}
              </Section>
            ))}
          </Menu>
        </Menu>
      </Host>
    </View>
  );
}

const DISC = 32;

const styles = StyleSheet.create({
  foot: { flexDirection: "row", alignItems: "center", gap: 12 },
  account: {
    flex: 1,
    minWidth: 0,
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
    minHeight: 44,
  },
  disc: {
    width: DISC,
    height: DISC,
    borderRadius: DISC / 2,
    backgroundColor: MatterColors.fill,
    alignItems: "center",
    justifyContent: "center",
  },
  alert: { position: "absolute", right: -4, bottom: -4 },
  initial: { fontSize: 13, lineHeight: 16 },
  name: { flexShrink: 1, fontSize: 17, color: MatterColors.label },
});
