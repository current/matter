import { getProviderAttachmentLimitError, MATTER_ROOM_FILE_LIMIT } from "@t3tools/contracts";
import { useGT } from "gt-react-native";
import { useEffect, useRef, useState } from "react";
import {
  ActivityIndicator,
  Pressable,
  ScrollView,
  StyleSheet,
  useColorScheme,
  View,
} from "react-native";
import * as Dialog from "../../../../../components/ui/Dialog";
import {
  pickComposerFiles,
  pickComposerMedia,
  removePersistedComposerAttachmentFile,
  type DraftComposerAttachment,
} from "../../../../../lib/composerImages";
import { SYSTEM_CAMERA_SOURCE } from "../../composer/composerCamera";
import { AccessibleMenuView } from "../../ui/AccessibleMenuView";
import { MText } from "../../ui/MText";
import { MSymbol } from "../../ui/MSymbol";
import { MatterColors } from "../../ui/tokens";

export function discardRoomFiles(files: readonly DraftComposerAttachment[]) {
  for (const file of files)
    if (file.fileUri) void removePersistedComposerAttachmentFile(file.fileUri);
}

export function useRoomFiles(initial: readonly DraftComposerAttachment[] = []) {
  const gt = useGT();
  const [files, setFiles] = useState<readonly DraftComposerAttachment[]>(initial);
  const [picking, setPicking] = useState(false);
  const local = useRef<readonly DraftComposerAttachment[]>(initial);
  const mounted = useRef(false);
  const inFlight = useRef(false);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- The picker owns local cache copies until a send or the room closes.
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      if (!inFlight.current) discardRoomFiles(local.current);
    };
  }, []);
  const select = (selected: readonly DraftComposerAttachment[]) => {
    local.current = selected;
    setFiles(selected);
  };
  const pick = async (id: string) => {
    const input = { existingCount: files.length, acceptSelection: () => mounted.current };
    const result =
      id === "files"
        ? await pickComposerFiles(input)
        : await pickComposerMedia({
            ...input,
            source: id === "camera" ? SYSTEM_CAMERA_SOURCE : "library",
          });
    const added = "files" in result ? result.files : result.attachments;
    const next = [...files, ...added];
    if (!mounted.current || inFlight.current) {
      discardRoomFiles(added);
      return;
    }
    if (next.length > MATTER_ROOM_FILE_LIMIT || getProviderAttachmentLimitError(next)) {
      discardRoomFiles(added);
      Dialog.alert(
        gt`Couldn’t Attach Files`,
        next.length > MATTER_ROOM_FILE_LIMIT
          ? gt`Attach up to ${{ count: MATTER_ROOM_FILE_LIMIT }} files per message.`
          : gt`Use smaller images or send fewer at once.`,
      );
      return;
    }
    select(next);
    if (result.error) Dialog.alert(gt`Couldn’t Attach Files`, result.error);
  };
  return {
    files,
    picking,
    park: () => {
      if (inFlight.current || picking) return null;
      // The enclosing room now owns these copies until this discussion is opened again.
      local.current = [];
      return files;
    },
    pick: (id: string) => {
      if (picking || inFlight.current) return;
      setPicking(true);
      void pick(id)
        .catch(() => {
          if (mounted.current)
            Dialog.alert(gt`Couldn’t Attach Files`, gt`Try choosing the files again.`);
        })
        .finally(() => setPicking(false));
    },
    remove: (file: DraftComposerAttachment) => {
      if (inFlight.current || picking) return;
      discardRoomFiles([file]);
      select(files.filter((item) => item.id !== file.id));
    },
    start: () => {
      inFlight.current = true;
    },
    finish: (result: "sent" | "failed" | "unconfirmed") => {
      inFlight.current = false;
      if (result !== "failed" || !mounted.current) {
        // An unconfirmed message keeps its exact local copies until checked or dismissed.
        if (result !== "unconfirmed" || !mounted.current) discardRoomFiles(files);
        select([]);
      }
    },
  };
}

export function RoomFileButton(props: {
  readonly disabled: boolean;
  readonly picking: boolean;
  readonly onPick: (id: string) => void;
}) {
  const gt = useGT();
  const dark = useColorScheme() === "dark";
  const imageColor = dark ? "#FFFFFF" : "#000000";
  return (
    <AccessibleMenuView
      accessible
      accessibilityRole="button"
      accessibilityLabel={gt`Attach files`}
      accessibilityState={{ disabled: props.disabled, busy: props.picking }}
      themeVariant={dark ? "dark" : "light"}
      shouldOpenOnLongPress={false}
      actions={
        props.disabled
          ? []
          : [
              { id: "camera", title: gt`Camera`, image: "camera", imageColor },
              { id: "photos", title: gt`Photos`, image: "photo.on.rectangle", imageColor },
              { id: "files", title: gt`Files`, image: "folder", imageColor },
            ]
      }
      style={styles.button}
      onPressAction={({ nativeEvent }) => {
        if (!props.disabled) props.onPick(nativeEvent.event);
      }}
    >
      <View style={styles.icon}>
        {props.picking ? (
          <ActivityIndicator />
        ) : (
          <MSymbol
            name="plus"
            size={19}
            weight="medium"
            color={props.disabled ? "secondaryLabel" : "label"}
          />
        )}
      </View>
    </AccessibleMenuView>
  );
}

export function RoomFileStrip(props: {
  readonly files: readonly DraftComposerAttachment[];
  readonly locked: boolean;
  readonly onRemove: (file: DraftComposerAttachment) => void;
}) {
  const gt = useGT();
  return (
    <ScrollView
      horizontal
      showsHorizontalScrollIndicator={false}
      style={styles.strip}
      contentContainerStyle={styles.stripContent}
      keyboardShouldPersistTaps="always"
    >
      {props.files.map((item) => (
        <Pressable
          key={item.id}
          accessibilityRole="button"
          disabled={props.locked}
          accessibilityLabel={gt`Remove ${{ name: item.name }}`}
          style={styles.chip}
          onPress={() => props.onRemove(item)}
        >
          <MSymbol
            name={item.type === "image" ? "photo" : "doc"}
            size={15}
            color="secondaryLabel"
          />
          <MText variant="footnote" style={styles.name} numberOfLines={1} ellipsizeMode="middle">
            {item.name}
          </MText>
          <MSymbol name="xmark.circle.fill" size={16} color="secondaryLabel" />
        </Pressable>
      ))}
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  button: { marginLeft: -12, marginRight: -6, marginVertical: -6 },
  icon: { width: 44, height: 44, alignItems: "center", justifyContent: "center" },
  strip: { flexGrow: 0 },
  stripContent: { gap: 6, paddingRight: 8, paddingVertical: 2 },
  chip: {
    flexDirection: "row",
    gap: 7,
    alignItems: "center",
    minHeight: 40,
    paddingHorizontal: 10,
    borderRadius: 12,
    backgroundColor: MatterColors.fill,
  },
  name: { maxWidth: 150 },
});
