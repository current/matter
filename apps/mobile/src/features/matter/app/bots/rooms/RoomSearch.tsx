import { useGT } from "gt-react-native";
import { Pressable, StyleSheet, TextInput, View } from "react-native";

import { GlassLayer } from "../../ui/GlassMaterial";
import { MButton } from "../../ui/MButton";
import { MSymbol } from "../../ui/MSymbol";
import { MText } from "../../ui/MText";
import { MatterColors, useMatterTint } from "../../ui/tokens";
import type { roomSearch } from "./roomText";

export function RoomSearch(props: {
  readonly query: string;
  readonly result: ReturnType<typeof roomSearch>;
  readonly partial: boolean;
  readonly hasMessages: boolean;
  readonly onQuery: (query: string) => void;
  readonly onSelect: (id: string) => void;
  readonly onStart: () => void;
  readonly onClose: () => void;
}) {
  const gt = useGT();
  const tint = useMatterTint();
  const { count, active, previous, next } = props.result;
  const status = count
    ? gt`${{ position: active + 1 }} of ${{ count }}`
    : props.query.trim()
      ? gt`No matches`
      : gt`Messages, authors, or files`;
  return (
    <GlassLayer radius={22} style={styles.card}>
      <View style={styles.row}>
        <MSymbol name="magnifyingglass" color="secondaryInk" />
        <TextInput
          autoFocus
          value={props.query}
          onChangeText={props.onQuery}
          accessibilityLabel={gt`Search Room`}
          placeholder={gt`Search Room`}
          placeholderTextColor={MatterColors.secondaryInk}
          autoCapitalize="none"
          autoCorrect={false}
          clearButtonMode="while-editing"
          returnKeyType="search"
          selectionColor={tint}
          style={styles.input}
        />
        <MButton title={gt`Done`} size="small" variant="plain" onPress={props.onClose} />
      </View>
      <View style={styles.row}>
        <View style={styles.status}>
          <MText variant="footnote" color="secondaryInk" tabular accessibilityLiveRegion="polite">
            {status}
          </MText>
          {props.result.hint ? (
            <MText variant="caption1" color="secondaryInk" numberOfLines={1}>
              {props.result.hint}
            </MText>
          ) : null}
          {props.partial ? (
            <MText
              variant="caption1"
              color="secondaryInk"
            >{gt`Searching loaded messages only`}</MText>
          ) : null}
        </View>
        {count ? (
          <>
            <Pressable
              style={styles.step}
              accessibilityRole="button"
              accessibilityLabel={gt`Previous Match`}
              disabled={count < 2}
              onPress={() => previous && props.onSelect(previous)}
            >
              <MSymbol
                name="chevron.up"
                weight="semibold"
                tintColor={count < 2 ? MatterColors.tertiaryLabel : tint}
              />
            </Pressable>
            <Pressable
              style={styles.step}
              accessibilityRole="button"
              accessibilityLabel={gt`Next Match`}
              disabled={count < 2}
              onPress={() => next && props.onSelect(next)}
            >
              <MSymbol
                name="chevron.down"
                weight="semibold"
                tintColor={count < 2 ? MatterColors.tertiaryLabel : tint}
              />
            </Pressable>
          </>
        ) : props.hasMessages ? (
          <MButton
            title={props.partial ? gt`Earliest Loaded` : gt`Go to Start`}
            size="small"
            variant="plain"
            onPress={props.onStart}
          />
        ) : null}
      </View>
    </GlassLayer>
  );
}

const styles = StyleSheet.create({
  card: { paddingLeft: 16, paddingRight: 6, paddingVertical: 2 },
  row: { flexDirection: "row", alignItems: "center", minHeight: 44, gap: 6 },
  status: { flex: 1 },
  input: { flex: 1, minHeight: 44, fontSize: 17, letterSpacing: -0.43, color: MatterColors.label },
  step: { height: 44, width: 44, alignItems: "center", justifyContent: "center" },
});
