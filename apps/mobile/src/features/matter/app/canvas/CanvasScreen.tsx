import { LegendList } from "@legendapp/list/react-native";
import { useFocusEffect } from "@react-navigation/native";
import type { CanvasWorkSummary } from "@t3tools/contracts/matterDesign/canvasLibrary";
import { part, plural, useGT, useMessages } from "gt-react-native";
import { useRef, useState } from "react";
import { ActivityIndicator, StyleSheet, View } from "react-native";

import { RefreshControl } from "../../../../components/ui/RefreshControl";
import { relativeTime } from "../../relativeTime";
import { NativeScrollView } from "../../../../native/NativeScrollViewMarker";
import { useDesignLibrary } from "../api/matterDesign";
import { useMatterNavigation } from "../navigation/matterRoutes";
import { MachinesAway, useNoMachineConnected } from "../tasks/MachinesAway";
import { MEmptyState } from "../ui/MEmptyState";
import { MSymbol } from "../ui/MSymbol";
import { MText } from "../ui/MText";
import { MatterColors, useUnderBarReach } from "../ui/tokens";
import {
  CanvasCard,
  CanvasGridHeader,
  CanvasGridRow,
  gridRows,
  useCanvasGridColumns,
} from "./CanvasGrid";
import { DesignFrameThumbnail } from "./DesignFrameWebView";
import type { MatterCanvasStackParamList } from "./routes";

type Item =
  | {
      readonly type: "header";
      readonly key: string;
      readonly title: string;
      readonly note: string | null;
    }
  | {
      readonly type: "row";
      readonly key: string;
      readonly environmentId: string;
      readonly works: ReadonlyArray<CanvasWorkSummary>;
    }
  | { readonly type: "note"; readonly key: string; readonly text: string };

/** Every design machine's works as a grid, newest first, one section per machine. */
export function CanvasScreen() {
  const gt = useGT();
  const reach = useUnderBarReach();
  const navigation = useMatterNavigation<MatterCanvasStackParamList>();
  const [reloadKey, setReloadKey] = useState(0);
  const [pulled, setPulled] = useState(false);
  const library = useDesignLibrary(reloadKey);
  const away = useNoMachineConnected();
  const { columns, cardWidth } = useCanvasGridColumns();
  const previewHeight = Math.round(cardWidth * 0.72);
  // Reads again on coming back, since the phone doesn't follow the canvas live.
  const focusedOnce = useRef(false);
  useFocusEffect(() => {
    if (focusedOnce.current) setReloadKey((key) => key + 1);
    focusedOnce.current = true;
  });
  if (pulled && !library.refreshing) setPulled(false);

  const several = library.machines.length > 1;
  const items = library.machines.flatMap((machine): Item[] => {
    const header: Item[] = several
      ? [{ type: "header", key: `h:${machine.environmentId}`, title: machine.label, note: null }]
      : [];
    // A lone machine with nothing to show leaves the list empty, for its ContentUnavailableView.
    if (machine.works.length === 0 && !several && !machine.error) return [];
    if (machine.works.length === 0)
      return [
        ...header,
        {
          type: "note",
          key: `n:${machine.environmentId}`,
          text: machine.error
            ? gt`Couldn’t read this machine’s designs: ${{ error: machine.error }}`
            : gt`No designs on ${{ machine: machine.label }} yet. Ask an agent to design something, or start one on that machine.`,
        },
      ];
    return [
      ...header,
      ...(machine.error
        ? [
            {
              type: "note" as const,
              key: `e:${machine.environmentId}`,
              text: gt`Showing the last list read. ${{ error: machine.error }}`,
            },
          ]
        : []),
      ...gridRows(machine.works, columns).map((works, index) => ({
        type: "row" as const,
        key: `r:${machine.environmentId}:${index}:${columns}`,
        environmentId: machine.environmentId,
        works,
      })),
    ];
  });

  const open = (machine: string, work: CanvasWorkSummary) =>
    navigation.navigate("CanvasWork", {
      environmentId: machine,
      workId: work.id,
      title: work.title,
    });

  const renderItem = ({ item }: { readonly item: Item }) => {
    if (item.type === "header") return <CanvasGridHeader title={item.title} note={item.note} />;
    if (item.type === "note")
      return (
        <MText variant="footnote" color="secondaryLabel" style={styles.note}>
          {item.text}
        </MText>
      );
    return (
      <CanvasGridRow>
        {item.works.map((work) => (
          <WorkCard
            key={work.id}
            environmentId={item.environmentId}
            work={work}
            width={cardWidth}
            previewHeight={previewHeight}
            onPress={() => open(item.environmentId, work)}
          />
        ))}
      </CanvasGridRow>
    );
  };

  const empty = library.loading ? (
    <View style={styles.loading}>
      <ActivityIndicator />
    </View>
  ) : !library.hasDesignMachine && away ? (
    <MachinesAway
      none={gt`Connect a machine to see the designs on it.`}
      offline={gt`It may be asleep. Your designs are safe there.`}
    />
  ) : !library.hasDesignMachine ? (
    <MEmptyState
      page
      symbol="square.on.square.dashed"
      title={gt`Matter Design Is Off`}
      description={gt`Turn on Matter Design in Settings → Bots and add-ons on your machine, then come back to browse and comment on its designs here.`}
    />
  ) : (
    <MEmptyState
      page
      symbol="square.on.square.dashed"
      title={gt`No Designs Yet`}
      description={gt`Designs your agents make in Matter Design show up here.`}
    />
  );

  return (
    <LegendList
      renderScrollComponent={NativeScrollView}
      data={items.length > 0 ? items : []}
      keyExtractor={(item) => item.key}
      getItemType={(item) => item.type}
      renderItem={renderItem}
      estimatedItemSize={previewHeight + 70}
      // Rows hold WebViews: a recycled row would show another work's frame until it reloads.
      recycleItems={false}
      drawDistance={previewHeight}
      contentInsetAdjustmentBehavior="automatic"
      refreshControl={
        <RefreshControl
          refreshing={pulled}
          onRefresh={() => {
            setPulled(true);
            setReloadKey((key) => key + 1);
          }}
        />
      }
      ListEmptyComponent={empty}
      style={[styles.list, reach.frame]}
      contentContainerStyle={[styles.content, reach.content]}
    />
  );
}

function WorkCard(props: {
  readonly environmentId: string;
  readonly work: CanvasWorkSummary;
  readonly width: number;
  readonly previewHeight: number;
  readonly onPress: () => void;
}) {
  const gt = useGT();
  const m = useMessages();
  const { work } = props;
  const frames = gt`${plural(
    { count: work.frameCount },
    {
      one: part`${{ count: work.frameCount }} frame`,
      other: part`${{ count: work.frameCount }} frames`,
    },
  )}`;
  const detail = gt({ context: "a design's frame count, then how long ago it changed" })`${{
    frames,
  }} · ${{ time: relativeTime(work.updatedAt, undefined, m) }}`;
  const preview = work.preview;
  return (
    <CanvasCard
      width={props.width}
      previewHeight={props.previewHeight}
      title={work.title}
      detail={detail}
      accessibilityLabel={gt`${{ title: work.title }}, ${{ detail }}`}
      onPress={props.onPress}
      preview={
        preview ? (
          <DesignFrameThumbnail
            environmentId={props.environmentId}
            // The preview's tokens are baked into its style by the server.
            work={{
              id: work.id,
              assets: work.previewAssets ?? [],
              tokens: [],
              tokenLibraries: [],
              tokenModes: undefined,
            }}
            frame={preview}
            mode="light"
            dark={false}
            width={props.width - 16}
            height={props.previewHeight - 16}
          />
        ) : (
          <MSymbol name="square.on.square.dashed" size={28} color="tertiaryLabel" />
        )
      }
    />
  );
}

const styles = StyleSheet.create({
  list: { flex: 1, backgroundColor: MatterColors.groupedBackground },
  content: { paddingTop: 8, paddingBottom: 24 },
  loading: { paddingTop: 80, alignItems: "center" },
  note: { paddingHorizontal: 20, paddingBottom: 16 },
});
