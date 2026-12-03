import { formatAttachmentSize } from "@t3tools/client-runtime/state/attachments";
import type { ChatAttachment, EnvironmentId } from "@t3tools/contracts";
import { imageMimeType } from "@t3tools/shared/image";
import { Image as ExpoImage } from "expo-image";
import { useGT, useMessages } from "gt-react-native";
import { useRef } from "react";
import { ActivityIndicator, Pressable, StyleSheet, View } from "react-native";

import type {
  FilePreviewItem,
  FilePreviewSource,
} from "../../../../components/ui/FilePreviewModal.types";
import type { MediaActionsSource } from "../../../../lib/mediaActionsSource";
import { PresentationSource } from "../../../../components/ui/NativePresentation";
import { assetImageSource } from "../../../../lib/assetImageSource";
import { isPdfFile } from "../../../../lib/filePreview";
import {
  filePreviewSourceIdentifier,
  remoteAttachmentImageSource,
} from "../../../../lib/filePreviewGallery";
import { useAssetUrl, useRefreshAssetUrl } from "../../../../state/assets";
import { useMediaActions } from "../../../../state/mediaActions";
import { ChatMessageMenu, type ChatMessageMenuItem } from "./ChatMessageMenu";
import { selectionHaptic } from "../ui/haptics";
import { MSymbol } from "../ui/MSymbol";
import { MText } from "../ui/MText";
import { MatterColors } from "../ui/tokens";

const THUMB_GAP = 4;
const SINGLE_IMAGE_ASPECT = 4 / 3;

function isImage(attachment: ChatAttachment): boolean {
  return attachment.type === "image" || imageMimeType(attachment) !== null;
}

/**
 * A message's images, then its files. Images open in the system viewer, paged through the
 * message's other images; files open in Quick Look. Touch and hold lifts one over Reply, Save
 * Image and Share.
 */
export function ChatAttachments(props: {
  readonly environmentId: EnvironmentId;
  readonly attachments: ReadonlyArray<ChatAttachment>;
  /** The widest the images may draw; a lone image fills it. */
  readonly width: number;
  readonly align: "leading" | "trailing";
  readonly onPreview: (source: FilePreviewSource) => void;
  /** The message's Reply, offered on its attachments too. */
  readonly reply: ChatMessageMenuItem | null;
}) {
  const images = props.attachments.filter(isImage);
  const files = props.attachments.filter((attachment) => !isImage(attachment));
  if (props.attachments.length === 0) return null;
  const gallery: FilePreviewItem[] = images.map((image) =>
    remoteAttachmentImageSource(props.environmentId, image.id, image),
  );
  const single = images.length === 1;
  const thumb = single
    ? { width: props.width, height: Math.round(props.width / SINGLE_IMAGE_ASPECT) }
    : {
        width: Math.floor((props.width - THUMB_GAP) / 2),
        height: Math.floor((props.width - THUMB_GAP) / 2),
      };
  return (
    <View style={[styles.stack, props.align === "trailing" ? styles.trailing : styles.leading]}>
      {images.length > 0 ? (
        <View
          style={[
            styles.grid,
            {
              width: props.width,
              justifyContent: props.align === "trailing" ? "flex-end" : "flex-start",
            },
          ]}
        >
          {images.map((image, index) => (
            <ChatAttachmentImage
              key={image.id}
              environmentId={props.environmentId}
              item={gallery[index]!}
              name={image.name}
              size={thumb}
              reply={props.reply}
              onPress={(item) => props.onPreview({ ...item, gallery })}
            />
          ))}
        </View>
      ) : null}
      {files.map((file) => (
        <ChatAttachmentFile
          key={file.id}
          environmentId={props.environmentId}
          attachment={file}
          width={props.width}
          reply={props.reply}
          onPreview={props.onPreview}
        />
      ))}
    </View>
  );
}

function ChatAttachmentImage(props: {
  readonly environmentId: EnvironmentId;
  readonly item: FilePreviewItem;
  readonly name: string;
  readonly size: { readonly width: number; readonly height: number };
  readonly reply: ChatMessageMenuItem | null;
  readonly onPress: (item: FilePreviewItem) => void;
}) {
  const gt = useGT();
  const menu = useAttachmentMenu(props.item.actionsSource, props.reply);
  const resource = "resource" in props.item ? props.item.resource : null;
  const uri = useAssetUrl(props.environmentId, resource);
  const refresh = useRefreshAssetUrl(props.environmentId, resource);
  const retried = useRef(false);
  const identifier = filePreviewSourceIdentifier(props.item);
  return (
    <ChatMessageMenu items={menu} style={props.size}>
      <Pressable
        accessibilityRole="imagebutton"
        accessibilityLabel={gt("Open {name}", { name: props.name })}
        accessibilityActions={menu.map((item) => ({ name: item.id, label: item.title }))}
        onAccessibilityAction={(event) =>
          menu.find((item) => item.id === event.nativeEvent.actionName)?.onPress()
        }
        disabled={uri === null}
        onPress={() => {
          selectionHaptic();
          props.onPress({ ...props.item, sourceIdentifier: identifier });
        }}
        style={({ pressed }) => [styles.thumb, props.size, { opacity: pressed ? 0.8 : 1 }]}
      >
        {uri === null || resource === null ? (
          <View style={styles.thumbLoading}>
            <ActivityIndicator />
          </View>
        ) : (
          <PresentationSource identifier={identifier} style={StyleSheet.absoluteFill}>
            <ExpoImage
              source={assetImageSource(props.environmentId, resource, uri)}
              contentFit="cover"
              cachePolicy="memory-disk"
              transition={120}
              recyclingKey={identifier}
              style={styles.thumbImage}
              onLoad={() => {
                retried.current = false;
              }}
              onError={() => {
                if (retried.current) return;
                retried.current = true;
                void refresh();
              }}
            />
          </PresentationSource>
        )}
      </Pressable>
    </ChatMessageMenu>
  );
}

function ChatAttachmentFile(props: {
  readonly environmentId: EnvironmentId;
  readonly attachment: ChatAttachment;
  readonly width: number;
  readonly reply: ChatMessageMenuItem | null;
  readonly onPreview: (source: FilePreviewSource) => void;
}) {
  const gt = useGT();
  const messages = useMessages();
  const { attachment } = props;
  const pdf = isPdfFile(attachment);
  const mimeType = pdf ? "application/pdf" : attachment.mimeType;
  const resource = {
    _tag: "attachment" as const,
    attachmentId: attachment.id,
    fileName: attachment.name,
    mimeType,
    disposition: "inline" as const,
  };
  const menu = useAttachmentMenu(
    { name: attachment.name, mimeType, environmentId: props.environmentId, resource },
    props.reply,
  );
  const extension = attachment.name.match(/\.([a-z0-9]{1,8})$/i)?.[1]?.toUpperCase();
  const detail = [
    pdf ? "PDF" : (extension ?? gt("File", { $context: "generic file type label" })),
    formatAttachmentSize(attachment.sizeBytes, messages),
  ].join(" · ");
  return (
    <ChatMessageMenu items={menu} style={{ maxWidth: props.width }}>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={gt("Open {name}", { name: attachment.name })}
        accessibilityHint={detail}
        accessibilityActions={menu.map((item) => ({ name: item.id, label: item.title }))}
        onAccessibilityAction={(event) =>
          menu.find((item) => item.id === event.nativeEvent.actionName)?.onPress()
        }
        onPress={() => {
          selectionHaptic();
          props.onPreview({
            kind: pdf ? "pdf" : "document",
            name: attachment.name,
            mimeType,
            environmentId: props.environmentId,
            resource,
          });
        }}
        style={({ pressed }) => [
          styles.file,
          { maxWidth: props.width, opacity: pressed ? 0.7 : 1 },
        ]}
      >
        <View style={styles.fileGlyph}>
          <MSymbol name={pdf ? "doc.richtext" : "doc"} size={20} color="secondaryLabel" />
        </View>
        <View style={styles.fileText}>
          <MText variant="subheadline" weight="500" numberOfLines={2}>
            {attachment.name}
          </MText>
          <MText variant="footnote" color="secondaryLabel" numberOfLines={1}>
            {detail}
          </MText>
        </View>
      </Pressable>
    </ChatMessageMenu>
  );
}

const MEDIA_SYMBOLS = {
  "save-image": "square.and.arrow.down",
  save: "square.and.arrow.up",
} as const;

/** Reply, then the viewer's own Save Image and Share for one attachment. */
function useAttachmentMenu(
  source: MediaActionsSource | undefined,
  reply: ChatMessageMenuItem | null,
): ChatMessageMenuItem[] {
  const media = useMediaActions(source);
  const items: ChatMessageMenuItem[] = [];
  for (const action of media.actions) {
    if (action.disabled || !(action.id in MEDIA_SYMBOLS)) continue;
    items.push({
      id: action.id,
      title: action.title,
      symbol: MEDIA_SYMBOLS[action.id as keyof typeof MEDIA_SYMBOLS],
      onPress: action.run,
    });
  }
  return reply === null ? items : [reply, ...items];
}

const styles = StyleSheet.create({
  stack: { gap: 6 },
  leading: { alignItems: "flex-start" },
  trailing: { alignItems: "flex-end" },
  grid: { flexDirection: "row", flexWrap: "wrap", gap: THUMB_GAP },
  thumb: {
    borderRadius: 18,
    borderCurve: "continuous",
    overflow: "hidden",
    backgroundColor: MatterColors.secondaryFill,
  },
  // The image viewer's zoom takes its corners from the image, not from the button around it.
  thumbImage: { ...StyleSheet.absoluteFill, borderRadius: 18, borderCurve: "continuous" },
  thumbLoading: { flex: 1, alignItems: "center", justifyContent: "center" },
  file: {
    flexDirection: "row",
    alignItems: "center",
    gap: 12,
    minHeight: 56,
    paddingVertical: 10,
    paddingLeft: 12,
    paddingRight: 16,
    borderRadius: 18,
    borderCurve: "continuous",
    backgroundColor: MatterColors.secondaryFill,
  },
  fileGlyph: {
    width: 36,
    height: 36,
    borderRadius: 9,
    borderCurve: "continuous",
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: MatterColors.fill,
  },
  fileText: { flexShrink: 1, gap: 1 },
});
