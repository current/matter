import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import type { ChatAttachment } from "@t3tools/contracts/chatAttachment";
import { useGT } from "gt-react-native";
import { ActivityIndicator, Pressable, ScrollView, StyleSheet, View } from "react-native";

import { ComposerAttachmentThumbnail } from "../../../../components/ComposerAttachmentStrip";
import { FilePreviewGallery } from "../../../../components/ui/FilePreviewGallery";
import type { FilePreviewSource } from "../../../../components/ui/FilePreviewModal";
import { composerImageGallery } from "../../../../lib/composerImageGallery";
import type {
  DraftComposerAttachment,
  DraftComposerFileAttachment,
} from "../../../../lib/composerImages";
import { MSymbol } from "../ui/MSymbol";
import { MText } from "../ui/MText";
import { MatterColors } from "../ui/tokens";

const TILE = 64;
const TILE_RADIUS = 14;
const STRIP_INSET = 8;
const BADGE = 22;
// The badge is 22pt; this reaches its target to 44pt.
const BADGE_SLOP = (44 - BADGE) / 2;

function RemoveBadge(props: { readonly name: string; readonly onPress: () => void }) {
  const gt = useGT();
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={gt`Remove ${{ name: props.name }}`}
      hitSlop={BADGE_SLOP}
      onPress={props.onPress}
      style={({ pressed }) => [styles.badge, { opacity: pressed ? 0.6 : 1 }]}
    >
      <MSymbol name="xmark" size={10} weight="bold" tintColor={MatterColors.white} />
    </Pressable>
  );
}

/**
 * The draft's photos, videos and files as tiles across the top of the card. Each tile opens
 * its preview; its badge removes it. Images still being converted show as spinners.
 */
export function ComposerAttachments(props: {
  readonly environmentId: EnvironmentId;
  readonly attachments: ReadonlyArray<DraftComposerAttachment>;
  readonly queuedAttachments: ReadonlyArray<ChatAttachment>;
  readonly pendingImageCount: number;
  readonly locked: boolean;
  readonly onRemove: (id: string) => void;
  readonly onRemoveQueued: (id: string) => void;
  readonly onPressPreview: (source: FilePreviewSource) => void;
  readonly onPressVideo: (
    attachment: DraftComposerFileAttachment,
    sourceIdentifier: string,
  ) => void;
  readonly onPressDocument?: (attachment: DraftComposerFileAttachment) => void;
}) {
  const gt = useGT();
  return (
    <FilePreviewGallery value={composerImageGallery(props.attachments)}>
      <ScrollView
        horizontal
        showsHorizontalScrollIndicator={false}
        keyboardShouldPersistTaps="always"
        contentContainerStyle={styles.strip}
      >
        {props.queuedAttachments.map((attachment) => (
          <View
            key={attachment.id}
            accessible
            accessibilityLabel={attachment.name}
            style={[styles.tile, styles.fileTile, { borderRadius: TILE_RADIUS }]}
          >
            <MSymbol
              name={attachment.mimeType.startsWith("image/") ? "photo" : "doc"}
              size={20}
              color="secondaryLabel"
            />
            <MText
              variant="caption2"
              color="secondaryLabel"
              numberOfLines={1}
              style={styles.fileName}
            >
              {attachment.name}
            </MText>
            {props.locked ? null : (
              <RemoveBadge
                name={attachment.name}
                onPress={() => props.onRemoveQueued(attachment.id)}
              />
            )}
          </View>
        ))}
        {props.attachments.map((attachment) => (
          <View key={attachment.id} style={styles.tile}>
            <ComposerAttachmentThumbnail
              environmentId={props.environmentId}
              attachment={attachment}
              size={TILE}
              borderRadius={TILE_RADIUS}
              onPressPreview={props.locked ? undefined : props.onPressPreview}
              onPressVideo={props.locked ? undefined : props.onPressVideo}
              onPressDocument={props.locked ? undefined : props.onPressDocument}
            />
            {props.locked ? null : (
              <RemoveBadge name={attachment.name} onPress={() => props.onRemove(attachment.id)} />
            )}
          </View>
        ))}
        {Array.from({ length: props.pendingImageCount }, (_, index) => (
          <View
            key={`pending-${index}`}
            accessible
            accessibilityLabel={gt`Preparing pasted image`}
            style={[styles.tile, styles.fileTile, { borderRadius: TILE_RADIUS }]}
          >
            <ActivityIndicator />
          </View>
        ))}
      </ScrollView>
    </FilePreviewGallery>
  );
}

const styles = StyleSheet.create({
  strip: {
    flexDirection: "row",
    gap: 8,
    paddingTop: STRIP_INSET,
    paddingHorizontal: STRIP_INSET,
  },
  tile: { width: TILE, height: TILE },
  fileTile: {
    alignItems: "center",
    justifyContent: "center",
    gap: 4,
    paddingHorizontal: 6,
    backgroundColor: MatterColors.secondaryFill,
    borderCurve: "continuous",
  },
  fileName: { maxWidth: TILE - 12 },
  badge: {
    position: "absolute",
    top: 4,
    right: 4,
    width: BADGE,
    height: BADGE,
    borderRadius: BADGE / 2,
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: "rgba(0, 0, 0, 0.55)",
  },
});
