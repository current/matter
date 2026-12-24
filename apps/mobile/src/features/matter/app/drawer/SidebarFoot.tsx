import { Button, Host, HStack, Image, Menu, Section, Text, Toggle } from "@expo/ui/swift-ui";
import {
  accessibilityElement,
  accessibilityLabel,
  background,
  buttonBorderShape,
  buttonStyle,
  clipShape,
  frame,
  menuOrder,
  padding,
} from "@expo/ui/swift-ui/modifiers";
import type { MenuAction } from "@react-native-menu/menu";
import type { SFSymbol } from "expo-symbols";
import { useGT } from "gt-react-native";
import { type ColorValue, Pressable, StyleSheet, useColorScheme, View } from "react-native";

import { useAccountFirstName } from "../homenav/accountName";
import { MachineTroubleBadge } from "../machines/MachineTroubleBadge";
import type { MachineTrouble } from "../machines/useMachineTrouble";
import { useGlassEffect } from "../ui/GlassSurface";
import { MSymbol } from "../ui/MSymbol";
import { MText } from "../ui/MText";
import { selectionHaptic } from "../ui/haptics";
import { MatterColors, MatterTile } from "../ui/tokens";
import type { SidebarNav } from "./SidebarRail";

/** How a destination looks as a small app icon, in Settings' hues; the rest wear their own symbol on grey. */
const TILES: Readonly<Record<string, { readonly fill: ColorValue; readonly symbol: SFSymbol }>> = {
  BotsTab: { fill: MatterTile.amber, symbol: "person.2.fill" },
  AsideTab: { fill: MatterTile.violet, symbol: "globe" },
  CanvasTab: { fill: MatterTile.graphite, symbol: "square.on.square.dashed" },
  UsageTab: { fill: MatterTile.green, symbol: "gauge.with.dots.needle.33percent" },
  ArchivedTab: { fill: MatterTile.gray, symbol: "archivebox.fill" },
  TasksTab: { fill: MatterTile.blue, symbol: "list.bullet.clipboard.fill" },
};
const TILE = 17;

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
        { paddingLeft: props.edge + 2, paddingRight: props.trailing, paddingBottom: props.bottom },
      ]}
    >
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={[name, gt`Settings`, props.trouble?.text].filter(Boolean).join(", ")}
        onPress={() => {
          selectionHaptic();
          props.onAccount();
        }}
        style={({ pressed }) => [styles.account, { opacity: pressed ? 0.55 : 1 }]}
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
            <HStack
              spacing={-5}
              modifiers={[
                padding({ horizontal: 0.7, vertical: 3.8 }),
                accessibilityElement("ignore"),
                accessibilityLabel(gt`More`),
              ]}
            >
              {props.navs.slice(0, 3).map(({ key, icon }) => (
                <Tile
                  key={key}
                  ink="#FFFFFF"
                  {...(TILES[key] ?? { fill: MatterTile.gray, symbol: icon })}
                />
              ))}
              <Tile
                symbol="ellipsis"
                ink={dark ? "#EBEBF5" : "#636366"}
                fill={dark ? "#48484A" : "#FFFFFF"}
              />
            </HStack>
          }
          modifiers={[
            buttonStyle("glass"),
            buttonBorderShape("capsule"),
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

/** A destination as a small app icon, overlapping the one before it. */
function Tile(props: {
  readonly symbol: SFSymbol;
  readonly ink: string;
  readonly fill: ColorValue;
}) {
  return (
    <Image
      systemName={props.symbol}
      size={8.5}
      color={props.ink}
      modifiers={[
        frame({ width: TILE, height: TILE }),
        background(props.fill),
        clipShape("roundedRectangle", 4.5),
      ]}
    />
  );
}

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
    width: 32,
    height: 32,
    borderRadius: 16,
    backgroundColor: MatterColors.fill,
    alignItems: "center",
    justifyContent: "center",
  },
  alert: { position: "absolute", right: -4, bottom: -4 },
  initial: { fontSize: 13, lineHeight: 16 },
  name: { flexShrink: 1, fontSize: 17, color: MatterColors.label },
});
