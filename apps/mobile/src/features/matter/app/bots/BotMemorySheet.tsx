import type { NativeStackHeaderItem } from "@react-navigation/native-stack";
import type { EnvironmentId, MatterBotMemoryFile } from "@t3tools/contracts";
import { useGT } from "gt-react-native";
import { useLayoutEffect, useState } from "react";
import { ActivityIndicator, StyleSheet, TextInput, View } from "react-native";
import { NativeScrollView } from "../../../../native/NativeScrollViewMarker";

import * as Dialog from "../../../../components/ui/Dialog";
import { useStableCallback } from "../../../../lib/useStableCallback";
import { isMemoryConflict, matterBotsActions, useMachineBot } from "../api/matterBots";
import {
  useMatterNavigation,
  useMatterRoute,
  type MatterRootParamList,
} from "../navigation/matterRoutes";
import { errorHaptic, successHaptic } from "../ui/haptics";
import { MEmptyState } from "../ui/MEmptyState";
import { MRow, MSection } from "../ui/MList";
import { MGroupedScreen } from "../ui/MScreen";
import { MatterColors, useMatterTint, useMatterTintFill } from "../ui/tokens";
import { describeBotError } from "./botErrors";
import { BotMemorySearch } from "./BotMemorySearch";
import { useBotRequest } from "./useBotRequest";

type Navigation = ReturnType<typeof useMatterNavigation>;

/**
 * A bot's memory, as Notes lists a folder: its files, newest first, and a file opens as plain
 * text in the same sheet. A save names the version it edited, so a change the bot made meanwhile
 * is never overwritten; the draft stays until it is saved or thrown away.
 */
export function BotMemorySheet() {
  const navigation = useMatterNavigation();
  const { params } = useMatterRoute<MatterRootParamList, "BotMemory">();
  const entry = useMachineBot(params.environmentId, params.botId);
  const [open, setOpen] = useState<string | null>(null);
  const files = useBotRequest(
    () => matterBotsActions.memoryList(entry!.environmentId, params.botId),
    entry !== null && open === null,
    `${params.environmentId}:${params.botId}:${open ?? ""}`,
  );
  if (entry === null) return <MGroupedScreen>{null}</MGroupedScreen>;
  if (open !== null) {
    return (
      <MemoryFileEditor
        navigation={navigation}
        entry={entry}
        path={open}
        onClose={() => setOpen(null)}
      />
    );
  }
  return (
    <MemoryFileList
      navigation={navigation}
      environmentId={entry.environmentId}
      botId={params.botId}
      refresh={files.reload}
      name={entry.bot.name}
      files={files.value}
      error={files.error}
      onOpen={setOpen}
    />
  );
}

function MemoryFileList(props: {
  readonly navigation: Navigation;
  readonly name: string;
  readonly environmentId: EnvironmentId;
  readonly botId: string;
  readonly refresh: () => void;
  readonly files: ReadonlyArray<MatterBotMemoryFile> | null;
  readonly error: unknown;
  readonly onOpen: (path: string) => void;
}) {
  const gt = useGT();
  const { navigation } = props;
  const tintFill = useMatterTintFill();
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Done is a native bar item; the title names the sheet again once a file closes
  useLayoutEffect(() => {
    navigation.setOptions({
      title: gt({ context: "title of a bot's memory files" })`Memory`,
      unstable_headerLeftItems: () => [],
      unstable_headerRightItems: (): NativeStackHeaderItem[] => [
        {
          type: "button",
          label: gt`Done`,
          variant: "done",
          tintColor: tintFill,
          onPress: () => navigation.goBack(),
        },
      ],
    });
  }, [navigation, gt, tintFill]);
  if (props.error !== null) {
    return (
      <MGroupedScreen>
        <MEmptyState
          symbol="exclamationmark.triangle"
          title={gt`Couldn’t Load Memory`}
          description={describeBotError(props.error, gt)}
        />
      </MGroupedScreen>
    );
  }
  if (props.files === null) {
    return (
      <View style={styles.loading}>
        <ActivityIndicator color={MatterColors.secondaryLabel} />
      </View>
    );
  }
  if (props.files.length === 0) {
    return (
      <MGroupedScreen>
        <MEmptyState
          symbol="brain"
          title={gt`Nothing Remembered Yet`}
          description={gt`${{ name: props.name }} writes down what it learns here as it works.`}
        />
      </MGroupedScreen>
    );
  }
  const sorted = [...props.files].sort((left, right) =>
    right.updatedAt.localeCompare(left.updatedAt),
  );
  return (
    <MGroupedScreen keyboard>
      <BotMemorySearch
        onOpenFile={props.onOpen}
        environmentId={props.environmentId}
        botId={props.botId}
        refresh={props.refresh}
      />
      <MSection
        footer={gt`${{ name: props.name }} reads these at the start of every run. Edits here are its memory too.`}
      >
        {sorted.map((file) => (
          <MRow
            key={file.path}
            title={file.path}
            subtitle={new Date(file.updatedAt).toLocaleString([], {
              month: "short",
              day: "numeric",
              hour: "numeric",
              minute: "2-digit",
            })}
            icon={{ name: "doc.text.fill", tile: MatterColors.gray }}
            onPress={() => props.onOpen(file.path)}
          />
        ))}
      </MSection>
    </MGroupedScreen>
  );
}

function MemoryFileEditor(props: {
  readonly navigation: Navigation;
  readonly entry: NonNullable<ReturnType<typeof useMachineBot>>;
  readonly path: string;
  readonly onClose: () => void;
}) {
  const gt = useGT();
  const tint = useMatterTint();
  const tintFill = useMatterTintFill();
  const { navigation, entry, path } = props;
  const file = useBotRequest(
    () => matterBotsActions.memoryRead(entry.environmentId, entry.bot.id, path),
    true,
    `${entry.environmentId}:${entry.bot.id}:${path}`,
  );
  // The version this draft edits: the one read, then each one saved.
  const [base, setBase] = useState<{ readonly sha256: string; readonly content: string } | null>(
    null,
  );
  const [draft, setDraft] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const loaded = file.value
    ? (base ?? { sha256: file.value.file.sha256, content: file.value.content })
    : null;
  const text = draft ?? loaded?.content ?? "";
  const dirty = loaded !== null && draft !== null && draft !== loaded.content;

  const reloadTheirs = () => {
    setBase(null);
    setDraft(null);
    file.reload();
  };
  const save = useStableCallback(() => {
    if (!dirty || loaded === null || saving) return;
    setSaving(true);
    matterBotsActions
      .memoryWrite(entry.environmentId, entry.bot.id, {
        path,
        content: text,
        expectedSha256: loaded.sha256,
      })
      .then(
        (saved) => {
          setSaving(false);
          setBase({ sha256: saved.sha256, content: text });
          setDraft(null);
          successHaptic();
        },
        (error: unknown) => {
          setSaving(false);
          errorHaptic();
          if (isMemoryConflict(error)) {
            Dialog.confirm({
              title: gt`Changed Since You Opened It`,
              message: gt`${{ name: entry.bot.name }} saved a newer version of this file. Your edits are still here.`,
              cancelText: gt`Keep My Edits`,
              confirmText: gt`Load Newer Version`,
              destructive: true,
              onConfirm: reloadTheirs,
            });
            return;
          }
          Dialog.alert(gt`Couldn’t Save the File`, describeBotError(error, gt));
        },
      );
  });
  const close = useStableCallback(() => {
    if (!dirty) return props.onClose();
    Dialog.confirm({
      title: gt`Discard Your Edits?`,
      message: path,
      cancelText: gt`Keep Editing`,
      confirmText: gt({ context: "throw away unsaved edits" })`Discard`,
      destructive: true,
      onConfirm: props.onClose,
    });
  });
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Back and Save are native bar items
  useLayoutEffect(() => {
    navigation.setOptions({
      title: path,
      unstable_headerLeftItems: (): NativeStackHeaderItem[] => [
        {
          type: "button",
          label: gt({ context: "back to a bot's memory files" })`Memory`,
          icon: { type: "sfSymbol", name: "chevron.backward" },
          onPress: () => close(),
        },
      ],
      unstable_headerRightItems: (): NativeStackHeaderItem[] => [
        {
          type: "button",
          label: gt({ context: "save a memory file" })`Save`,
          variant: dirty ? "done" : "plain",
          tintColor: dirty ? tintFill : undefined,
          disabled: !dirty || saving,
          onPress: () => save(),
        },
      ],
    });
  }, [navigation, gt, path, dirty, saving, save, close, tintFill]);

  if (file.error !== null && loaded === null) {
    return (
      <MGroupedScreen>
        <MEmptyState
          symbol="exclamationmark.triangle"
          title={gt`Couldn’t Open the File`}
          description={describeBotError(file.error, gt)}
        />
      </MGroupedScreen>
    );
  }
  if (loaded === null) {
    return (
      <View style={styles.loading}>
        <ActivityIndicator color={MatterColors.secondaryLabel} />
      </View>
    );
  }
  return (
    <NativeScrollView
      style={styles.editor}
      contentInsetAdjustmentBehavior="automatic"
      automaticallyAdjustKeyboardInsets
      keyboardDismissMode="interactive"
    >
      <TextInput
        accessibilityLabel={path}
        multiline
        autoCorrect={false}
        autoCapitalize="none"
        selectionColor={tint}
        value={text}
        onChangeText={setDraft}
        textAlignVertical="top"
        scrollEnabled={false}
        style={styles.input}
      />
    </NativeScrollView>
  );
}

const styles = StyleSheet.create({
  loading: {
    flex: 1,
    paddingTop: 96,
    alignItems: "center",
    backgroundColor: MatterColors.groupedBackground,
  },
  editor: { flex: 1, backgroundColor: MatterColors.background },
  input: {
    minHeight: 320,
    paddingHorizontal: 20,
    paddingTop: 12,
    paddingBottom: 24,
    fontSize: 17,
    lineHeight: 24,
    letterSpacing: -0.43,
    color: MatterColors.label,
  },
});
