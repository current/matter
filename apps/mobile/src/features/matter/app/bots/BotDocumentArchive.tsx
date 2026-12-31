import {
  MATTER_DESKTOP_FILE_BYTES,
  type MatterDesktopDocuments,
  type MatterDesktopFile,
} from "@t3tools/contracts/matterNativeBots";
import { formatBytes } from "@t3tools/shared/formatBytes";
import {
  DOCUMENT_ARCHIVE_MAX_BYTES,
  DOCUMENT_ARCHIVE_MAX_FILES,
  documentArchiveSelection,
  documentArchiveSize,
  exportableDocument,
} from "@t3tools/shared/matterDocumentArchive";
import { useGT } from "gt-react-native";
import { Pressable, StyleSheet, View } from "react-native";

import { NativeScrollView } from "../../../../native/NativeScrollViewMarker";
import { selectionHaptic } from "../ui/haptics";
import { MButton } from "../ui/MButton";
import { MRow, MSection } from "../ui/MList";
import { MSymbol } from "../ui/MSymbol";
import { MText } from "../ui/MText";
import {
  MatterColors,
  MatterSpace,
  readableColumn,
  useAccessibilityTextSize,
  useMatterTint,
  usePageMargins,
} from "../ui/tokens";

export function BotDocumentArchive(props: {
  readonly bot: string;
  readonly machine: string;
  readonly documents: MatterDesktopDocuments;
  readonly selection: readonly MatterDesktopFile[];
  readonly busy: boolean;
  readonly onCancel: () => void;
  readonly onToggle: (file: MatterDesktopFile) => void;
  readonly onShare: () => void;
}) {
  const gt = useGT();
  const margins = usePageMargins();
  const tint = useMatterTint();
  const stack = useAccessibilityTextSize();
  const { selection, documents, busy } = props;
  const count = selection.length;
  const { bytes, valid } = documentArchiveSelection(selection);
  const size = documentArchiveSize(bytes, formatBytes);
  const maxFiles = DOCUMENT_ARCHIVE_MAX_FILES;
  const totalLimit = formatBytes(DOCUMENT_ARCHIVE_MAX_BYTES);
  const fileLimit = formatBytes(MATTER_DESKTOP_FILE_BYTES);
  const issue =
    !count || valid
      ? null
      : count > maxFiles || bytes > DOCUMENT_ARCHIVE_MAX_BYTES
        ? gt`Select up to ${{ maxFiles }} files totaling ${{ totalLimit }} or less.`
        : gt`Some names are too similar. Select only one file with each name.`;

  const summary = (
    <MText
      variant="subheadline"
      weight="600"
      align="center"
      style={stack ? readableColumn(margins) : { flex: 1 }}
      maxFontSizeMultiplier={1.3}
    >
      {gt`${{ count }} selected · ${{ size }}`}
    </MText>
  );
  return (
    <View style={{ flex: 1 }}>
      <View accessibilityRole="toolbar" style={[readableColumn(margins), styles.toolbar]}>
        <MButton title={gt`Cancel`} size="small" variant="plain" onPress={props.onCancel} />
        {stack ? null : summary}
        <MButton
          title={gt`Share ZIP`}
          size="small"
          disabled={!valid}
          loading={busy}
          onPress={props.onShare}
        />
      </View>
      {stack ? summary : null}
      {issue ? (
        <MText
          variant="footnote"
          color="errorInk"
          accessibilityRole="alert"
          style={[readableColumn(margins, 16), { paddingVertical: 4 }]}
        >
          {issue}
        </MText>
      ) : null}
      <NativeScrollView
        style={{ flex: 1 }}
        contentInsetAdjustmentBehavior="never"
        contentContainerStyle={{ paddingTop: 8, paddingBottom: 24 }}
      >
        <View style={[readableColumn(margins, 16), styles.description]}>
          <MText
            variant="headline"
            accessibilityRole="header"
          >{gt`${{ bot: props.bot }} on ${{ machine: props.machine }}`}</MText>
          <MText variant="footnote" color="secondaryInk">
            {gt`Choose up to ${{ maxFiles }} files, ${{ fileLimit }} each and ${{ totalLimit }} total.`}
          </MText>
          {documents.truncated ? (
            <MText variant="footnote" color="secondaryInk">{gt`Only some files are shown.`}</MText>
          ) : null}
        </View>
        <MSection>
          {documents.files.map((file) => {
            const fileSize = formatBytes(file.bytes);
            if (!exportableDocument(file)) {
              const reason =
                file.bytes > MATTER_DESKTOP_FILE_BYTES
                  ? gt`Over the 8 MB download limit`
                  : gt`Unavailable for ZIP`;
              return (
                <MRow
                  key={file.name}
                  title={file.name}
                  subtitle={[fileSize, reason].join(" · ")}
                  detailColor="secondaryInk"
                />
              );
            }
            const checked = selection.includes(file);
            return (
              <Pressable
                key={file.name}
                accessibilityRole="checkbox"
                accessibilityState={{ checked, disabled: busy }}
                accessibilityLabel={[file.name, fileSize].join(", ")}
                disabled={busy}
                onPress={() => {
                  selectionHaptic();
                  props.onToggle(file);
                }}
                style={({ pressed }) => [
                  styles.row,
                  pressed && { backgroundColor: MatterColors.fill },
                ]}
              >
                <View style={{ flex: 1 }}>
                  <MText>{file.name}</MText>
                  <MText variant="footnote" color="secondaryInk">
                    {fileSize}
                  </MText>
                </View>
                <MSymbol
                  name={checked ? "checkmark.circle.fill" : "circle"}
                  size={22}
                  tintColor={checked ? tint : MatterColors.secondaryInk}
                />
              </Pressable>
            );
          })}
        </MSection>
      </NativeScrollView>
    </View>
  );
}

const styles = StyleSheet.create({
  toolbar: {
    flexDirection: "row",
    flexWrap: "wrap",
    justifyContent: "space-between",
    alignItems: "center",
    minHeight: MatterSpace.hit,
    gap: 6,
    paddingVertical: 5,
  },
  description: { gap: 4, paddingBottom: 12 },
  row: {
    minHeight: MatterSpace.rowMinHeight,
    paddingHorizontal: 16,
    paddingVertical: MatterSpace.rowVertical,
    flexDirection: "row",
    alignItems: "center",
    gap: 12,
  },
});
