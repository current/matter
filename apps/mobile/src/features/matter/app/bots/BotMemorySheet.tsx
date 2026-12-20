import { usePreventRemove } from "@react-navigation/native";
import type { NativeStackHeaderItem } from "@react-navigation/native-stack";
import {
  AuthOrchestrationOperateScope,
  AuthOrchestrationReadScope,
  isDeletableSharedMemoryDocument,
  type EnvironmentId,
  type MatterBotMemoryFile,
  type MatterBotMemoryOwnerScope,
} from "@t3tools/contracts";
import { replaceThreadLinks } from "@t3tools/shared/threadLinks";
import { useGT } from "gt-react-native";
import { useLayoutEffect, useState } from "react";
import { ActivityIndicator, StyleSheet, TextInput, View } from "react-native";
import { NativeScrollView } from "../../../../native/NativeScrollViewMarker";

import * as Dialog from "../../../../components/ui/Dialog";
import { useStableCallback } from "../../../../lib/useStableCallback";
import { useEnvironmentScope } from "../../../../state/session";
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
import { BotSharedMemorySection } from "./BotSharedMemorySection";
import { useBotRequest } from "./useBotRequest";

type Navigation = ReturnType<typeof useMatterNavigation>;

// Journals append a line per run. Other files have no per-line history, so show a current excerpt.
function memoryExcerpt(content: string): string {
  const lines = content.replace(/<!--[\s\S]*?-->/g, "").split(/\r?\n/);
  const line = lines.findLast((value) => value.trim() && !/^\s*#/.test(value));
  if (!line) return "";
  const text = replaceThreadLinks(line.trim().replace(/^[-*+] +/, ""), (_, label) => label ?? "");
  return text.length > 140 ? text.slice(0, 139) + "…" : text;
}

function recentFiles(files: readonly MatterBotMemoryFile[]) {
  const latest = new Map<string, MatterBotMemoryFile>();
  for (const file of files) {
    if (file.path === "IDENTITY.md" || !file.bytes || !Number.isFinite(Date.parse(file.updatedAt)))
      continue;
    const kind = file.path.startsWith("journal/") ? "journal" : "note";
    const previous = latest.get(kind);
    if (!previous || file.updatedAt > previous.updatedAt) latest.set(kind, file);
  }
  return [...latest.values()].sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
}

function RecentMemoryFile({
  file,
  environmentId,
  botId,
  onOpen,
}: {
  file: MatterBotMemoryFile;
  environmentId: EnvironmentId;
  botId: string;
  onOpen: (path: string) => void;
}) {
  const preview = useBotRequest(
    () => matterBotsActions.memoryRead(environmentId, botId, file.path),
    file.bytes <= 64 * 1024,
    JSON.stringify([environmentId, botId, file.path, file.sha256]),
  );
  const excerpt =
    preview.value?.file.sha256 === file.sha256 ? memoryExcerpt(preview.value.content) : "";
  const date = new Date(file.updatedAt).toLocaleString([], {
    month: "short",
    day: "numeric",
    year: "numeric",
    hour: "numeric",
    minute: "2-digit",
  });
  return (
    <MRow
      title={file.path}
      subtitle={excerpt ? date + "\n" + excerpt : date}
      subtitleLines={3}
      detailColor="secondaryInk"
      onPress={() => onOpen(file.path)}
    />
  );
}

/**
 * A bot's memory, as Notes lists a folder: its files, newest first, and a file opens as plain
 * text in the same sheet. A save names the version it edited, so a change the bot made meanwhile
 * is never overwritten; the draft stays until it is saved or thrown away.
 */
export function BotMemorySheet() {
  const navigation = useMatterNavigation();
  const { params } = useMatterRoute<MatterRootParamList, "BotMemory">();
  const entry = useMachineBot(params.environmentId, params.botId);
  const canRead = useEnvironmentScope(entry?.environmentId ?? null, AuthOrchestrationReadScope);
  const canEdit = useEnvironmentScope(entry?.environmentId ?? null, AuthOrchestrationOperateScope);
  const [open, setOpen] = useState<{
    readonly path: string;
    readonly scope: MatterBotMemoryOwnerScope;
  } | null>(null);
  if (entry === null) return <MGroupedScreen>{null}</MGroupedScreen>;
  if (open !== null) {
    return (
      <MemoryFileEditor
        navigation={navigation}
        entry={entry}
        canRead={canRead}
        canEdit={canEdit && canRead}
        path={open.path}
        scope={open.scope}
        onClose={() => setOpen(null)}
      />
    );
  }
  return (
    <MemoryFileList
      navigation={navigation}
      environmentId={entry.environmentId}
      botId={params.botId}
      canRead={canRead}
      canEdit={canEdit}
      name={entry.bot.name}
      onOpen={(path, scope = "personal") => setOpen({ path, scope })}
    />
  );
}

function MemoryFileList(props: {
  readonly navigation: Navigation;
  readonly name: string;
  readonly environmentId: EnvironmentId;
  readonly botId: string;
  readonly canRead: boolean;
  readonly canEdit: boolean;
  readonly onOpen: (path: string, scope?: MatterBotMemoryOwnerScope) => void;
}) {
  const gt = useGT();
  const { navigation } = props;
  const tintFill = useMatterTintFill();
  const [sharedReloadKey, setSharedReloadKey] = useState(0);
  const files = useBotRequest(
    () => matterBotsActions.memoryList(props.environmentId, props.botId),
    props.canRead,
    JSON.stringify([props.environmentId, props.botId]),
  );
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
  if (!props.canRead || files.error !== null) {
    return (
      <MGroupedScreen>
        <MEmptyState
          symbol="exclamationmark.triangle"
          title={gt`Couldn’t Load Memory`}
          description={
            props.canRead
              ? describeBotError(files.error, gt)
              : gt`This device can’t read bots on this machine.`
          }
        />
      </MGroupedScreen>
    );
  }
  if (files.value === null) {
    return (
      <View style={styles.loading}>
        <ActivityIndicator color={MatterColors.secondaryLabel} />
      </View>
    );
  }
  if (files.value.length === 0) {
    return (
      <MGroupedScreen>
        <MEmptyState
          symbol="brain"
          title={gt`Nothing Remembered Yet`}
          description={gt`${{ name: props.name }} writes down what it learns here as it works.`}
        />
        <BotSharedMemorySection
          environmentId={props.environmentId}
          canRead={props.canRead}
          reloadKey={sharedReloadKey}
          onOpen={(path) => props.onOpen(path, "shared")}
        />
      </MGroupedScreen>
    );
  }
  const recent = recentFiles(files.value);
  const sorted = files.value
    .filter((file) => !recent.includes(file))
    .sort((left, right) => right.updatedAt.localeCompare(left.updatedAt));
  return (
    <MGroupedScreen keyboard>
      {props.canEdit ? (
        <BotMemorySearch
          onOpenFile={props.onOpen}
          environmentId={props.environmentId}
          botId={props.botId}
          refresh={() => {
            files.reload();
            setSharedReloadKey((n) => n + 1);
          }}
        />
      ) : null}
      {recent.length > 0 ? (
        <MSection header={gt`Recent changes`} captionInk={MatterColors.secondaryInk}>
          {recent.map((file) => (
            <RecentMemoryFile
              key={file.path}
              file={file}
              environmentId={props.environmentId}
              botId={props.botId}
              onOpen={(path) => props.onOpen(path, "personal")}
            />
          ))}
        </MSection>
      ) : null}
      {sorted.length > 0 ? (
        <MSection header={gt`Files`} iconInset>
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
              onPress={() => props.onOpen(file.path, "personal")}
            />
          ))}
        </MSection>
      ) : null}
      <BotSharedMemorySection
        environmentId={props.environmentId}
        canRead={props.canRead}
        reloadKey={sharedReloadKey}
        onOpen={(path) => props.onOpen(path, "shared")}
      />
    </MGroupedScreen>
  );
}

function MemoryFileEditor(props: {
  readonly navigation: Navigation;
  readonly entry: NonNullable<ReturnType<typeof useMachineBot>>;
  readonly canRead: boolean;
  readonly canEdit: boolean;
  readonly path: string;
  readonly scope: MatterBotMemoryOwnerScope;
  readonly onClose: () => void;
}) {
  const gt = useGT();
  const tint = useMatterTint();
  const tintFill = useMatterTintFill();
  const { navigation, entry, path, scope } = props;
  const isShared = scope === "shared";
  const file = useBotRequest(
    () =>
      isShared
        ? matterBotsActions.sharedMemoryRead(entry.environmentId, path)
        : matterBotsActions.memoryRead(entry.environmentId, entry.bot.id, path),
    props.canRead,
    `${entry.environmentId}:${isShared ? "shared" : entry.bot.id}:${path}`,
  );
  // The version this draft edits: the one read, then each one saved.
  const [base, setBase] = useState<{
    readonly sha256: string;
    readonly revision: number | null;
    readonly content: string;
  } | null>(null);
  const [draft, setDraft] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const loaded =
    base ??
    (file.value
      ? {
          sha256: file.value.file.sha256,
          revision: file.value.file.revision ?? null,
          content: file.value.content,
        }
      : null);
  const text = draft ?? loaded?.content ?? "";
  const dirty = loaded !== null && draft !== null && draft !== loaded.content;
  const canDelete =
    isShared && props.canEdit && loaded !== null && isDeletableSharedMemoryDocument(path);

  const reloadTheirs = () => {
    setBase(null);
    setDraft(null);
    file.reload();
  };
  const save = useStableCallback(() => {
    if (!props.canEdit || !dirty || loaded === null || saving) return;
    setSaving(true);
    const payload = {
      path,
      content: text,
      expectedSha256: loaded.sha256,
      ...(loaded.revision !== null ? { expectedRevision: loaded.revision } : {}),
      scope,
    };
    (isShared
      ? matterBotsActions.sharedMemoryWrite(entry.environmentId, payload)
      : matterBotsActions.memoryWrite(entry.environmentId, entry.bot.id, payload)
    ).then(
      (saved) => {
        setSaving(false);
        setBase({ sha256: saved.sha256, revision: saved.revision ?? null, content: text });
        setDraft(null);
        successHaptic();
      },
      (error: unknown) => {
        setSaving(false);
        errorHaptic();
        if (isMemoryConflict(error)) {
          Dialog.confirm({
            title: gt`Changed Since You Opened It`,
            message: gt`A newer version of this file was saved. Your edits are still here.`,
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
  const remove = useStableCallback(() => {
    if (!canDelete || loaded === null || saving) return;
    Dialog.confirm({
      title: gt`Delete Shared File?`,
      message: path,
      cancelText: gt`Cancel`,
      confirmText: gt`Delete`,
      destructive: true,
      onConfirm: () => {
        setSaving(true);
        matterBotsActions
          .sharedMemoryDelete(entry.environmentId, path, {
            ...(loaded.revision !== null ? { expectedRevision: loaded.revision } : {}),
            expectedSha256: loaded.sha256,
          })
          .then(
            () => {
              setSaving(false);
              successHaptic();
              props.onClose();
            },
            (error: unknown) => {
              setSaving(false);
              errorHaptic();
              Dialog.alert(gt`Couldn’t Delete the File`, describeBotError(error, gt));
            },
          );
      },
    });
  });
  const close = useStableCallback((onClose: () => void) => {
    if (saving) return;
    if (!dirty) return onClose();
    Dialog.confirm({
      title: gt`Discard Your Edits?`,
      message: path,
      cancelText: gt`Keep Editing`,
      confirmText: gt({ context: "throw away unsaved edits" })`Discard`,
      destructive: true,
      onConfirm: onClose,
    });
  });
  usePreventRemove(dirty || saving, ({ data }) => close(() => navigation.dispatch(data.action)));
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Back and Save are native bar items
  useLayoutEffect(() => {
    navigation.setOptions({
      title: isShared ? gt`Shared · ${{ path }}` : path,
      unstable_headerLeftItems: (): NativeStackHeaderItem[] => [
        {
          type: "button",
          label: gt({ context: "back to a bot's memory files" })`Memory`,
          icon: { type: "sfSymbol", name: "chevron.backward" },
          disabled: saving,
          onPress: () => close(props.onClose),
        },
      ],
      unstable_headerRightItems: (): NativeStackHeaderItem[] => {
        if (!props.canEdit) return [];
        const items: NativeStackHeaderItem[] = [];
        if (canDelete) {
          items.push({
            type: "button",
            label: gt`Delete`,
            icon: { type: "sfSymbol", name: "trash" },
            disabled: saving,
            onPress: () => remove(),
          });
        }
        items.push({
          type: "button",
          label: gt({ context: "save a memory file" })`Save`,
          variant: dirty ? "done" : "plain",
          tintColor: dirty ? tintFill : undefined,
          disabled: !dirty || saving,
          onPress: () => save(),
        });
        return items;
      },
    });
  }, [
    navigation,
    gt,
    path,
    isShared,
    dirty,
    saving,
    save,
    remove,
    canDelete,
    close,
    tintFill,
    props.canEdit,
    props.onClose,
  ]);

  if (!props.canRead || (file.error !== null && loaded === null)) {
    return (
      <MGroupedScreen>
        <MEmptyState
          symbol="exclamationmark.triangle"
          title={gt`Couldn’t Open the File`}
          description={
            props.canRead
              ? describeBotError(file.error, gt)
              : gt`This device can’t read bots on this machine.`
          }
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
        editable={props.canEdit && !saving}
        multiline
        autoCorrect={false}
        autoCapitalize="none"
        selectionColor={tint}
        value={text}
        onChangeText={(next) => {
          setBase(loaded);
          setDraft(next);
        }}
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
