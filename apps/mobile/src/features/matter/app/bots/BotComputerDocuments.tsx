import { StackActions, useIsFocused } from "@react-navigation/native";
import { AuthOrchestrationOperateScope, AuthOrchestrationReadScope } from "@t3tools/contracts/auth";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import {
  MATTER_DESKTOP_FILE_BYTES,
  type MatterDesktopFile,
} from "@t3tools/contracts/matterNativeBots";
import { formatBytes } from "@t3tools/shared/formatBytes";
import type { SFSymbol } from "expo-symbols";
import { useGT } from "gt-react-native";
import { useLayoutEffect, useRef, useState } from "react";
import { ActivityIndicator, Pressable, StyleSheet, View } from "react-native";

import * as Dialog from "../../../../components/ui/Dialog";
import { isAppActive, useAppActive } from "../../../../lib/appState";
import { useStableCallback } from "../../../../lib/useStableCallback";
import { NativeScrollView } from "../../../../native/NativeScrollViewMarker";
import { useEnvironmentServerConfig, useQuietThreadShell } from "../../../../state/entities";
import {
  readEnvironmentScope,
  useEnvironmentScope,
  useEnvironmentSessionId,
  usePreparedConnection,
} from "../../../../state/session";
import { botDocuments } from "../api/matterBotDocuments";
import {
  botComputerOrigin,
  isBotReadCurrent,
  isMatterBotsRequestError,
  isMatterBotsUnreachable,
  useBotConversationTarget,
  useMachineBot,
  useMatterBots,
} from "../api/matterBots";
import {
  useMatterNavigation,
  useMatterRoute,
  type MatterRootParamList,
} from "../navigation/matterRoutes";
import { TabletopMenu } from "../navigation/TabletopDeck";
import { preloadChat, useOpenChat } from "../navigation/useOpenChat";
import { successHaptic } from "../ui/haptics";
import { MEmptyState } from "../ui/MEmptyState";
import { MSkeletonSection } from "../ui/MSkeleton";
import { MRow, MSection } from "../ui/MList";
import { MSymbol } from "../ui/MSymbol";
import { MText } from "../ui/MText";
import {
  MatterColors,
  MatterSpace,
  readableColumn,
  useMatterTint,
  usePageMargins,
} from "../ui/tokens";
import { addBotDocumentToDraft } from "./botDocumentDraft";
import { BotDocumentArchive } from "./BotDocumentArchive";
import { describeBotError } from "./botErrors";
import { useBotRequest } from "./useBotRequest";

type Props = {
  readonly host: EnvironmentId;
  readonly botId: string;
  readonly allowUpload: boolean;
  /** Desktop apps share the folder. Without them it holds what the browser downloads. */
  readonly apps: boolean;
  readonly onClose: () => void;
};

export function BotComputerDocuments(props: Props) {
  const { params } = useMatterRoute<MatterRootParamList, "BotComputer">();
  const connection = usePreparedConnection(props.host);
  const session = useEnvironmentSessionId(props.host);
  const origin = connection._tag === "Some" ? connection.value.httpBaseUrl : null;
  return (
    <DocumentsPane
      key={JSON.stringify([props.host, props.botId, params.threadId, origin, session])}
      {...props}
      params={params}
      origin={origin}
      sessionId={session}
    />
  );
}

function documentError(error: unknown, gt: ReturnType<typeof useGT>) {
  if (isMatterBotsRequestError(error)) {
    switch (error.status) {
      case 401:
      case 403:
        return gt`This device no longer has access to these documents.`;
      case 404:
        return gt`The file or folder is no longer available. Refresh Documents and try again.`;
      case 409:
        return gt`That file name is taken or control of the computer changed. Check who’s in control or rename the file.`;
      case 413:
        return gt`Files must be 8 MB or smaller and fit in the computer’s available storage.`;
    }
  }
  return describeBotError(error, gt);
}

function DocumentsPane({
  host,
  botId,
  allowUpload,
  apps,
  onClose,
  origin,
  sessionId,
  params,
}: Props & {
  readonly origin: string | null;
  readonly sessionId: string | null;
  readonly params: MatterRootParamList["BotComputer"];
}) {
  const connected = origin !== null;
  const entry = useMachineBot(host, botId);
  const navigation = useMatterNavigation();
  const openChat = useOpenChat();
  const maxBytes =
    useEnvironmentServerConfig(host)?.environment.capabilities.fileAttachments?.maxUploadBytes;
  const target = useBotConversationTarget(entry, params.threadId);
  const topic = useQuietThreadShell(
    target && target.threadId !== entry?.bot.mainThreadId ? target : null,
  );
  const canAttach = useStableCallback(
    (limit: number) =>
      navigation.isFocused() &&
      target !== undefined &&
      entry?.bot.enabled === true &&
      entry.bot.grants.browser &&
      entry.bot.grants.desktopApps === true &&
      maxBytes === limit &&
      readEnvironmentScope(host, AuthOrchestrationOperateScope) &&
      readEnvironmentScope(host, AuthOrchestrationReadScope) &&
      botComputerOrigin(host) === origin,
  );
  const gt = useGT();
  const margins = usePageMargins();
  const modified = new Intl.DateTimeFormat(undefined, { dateStyle: "medium", timeStyle: "short" });
  const [revision, setRevision] = useState(0);
  const list = useBotRequest(() => botDocuments.list(host, botId), connected, String(revision));
  const [pending, setPending] = useState<"upload" | "archive" | MatterDesktopFile | null>(null);
  const active = useRef<{
    controller: AbortController;
    kind: "archive" | "upload" | "download" | "delete";
  } | null>(null);
  const loading = connected && !list.value && list.error === null;
  const busy = loading || pending !== null;
  const [selection, setSelection] = useState<readonly MatterDesktopFile[] | null>(null);
  const focused = useIsFocused();
  const foreground = useAppActive();
  const read = useEnvironmentScope(host, AuthOrchestrationReadScope);
  const operate = useEnvironmentScope(host, AuthOrchestrationOperateScope);
  const roster = useMatterBots();
  const canArchive =
    list.value?.canExportArchive === true &&
    allowUpload &&
    focused &&
    foreground &&
    read &&
    operate &&
    sessionId !== null &&
    origin !== null &&
    !roster.failedIds.includes(host) &&
    entry?.bot.enabled === true &&
    entry.bot.grants.browser &&
    entry.bot.grants.desktopApps === true &&
    (params.threadId === undefined || target !== undefined);
  if (selection && !canArchive) setSelection(null);

  const mounted = useRef(false);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Never present a late share sheet or send a picked file after leaving this computer.
  useLayoutEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      active.current?.controller.abort();
    };
  }, []);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Another device can take control while a picker or archive transfer is pending.
  useLayoutEffect(() => {
    const request = active.current;
    if (
      (request?.kind === "upload" && !allowUpload) ||
      (request?.kind === "archive" && !canArchive)
    ) {
      request.controller.abort();
    }
  }, [allowUpload, canArchive]);

  const refresh = () => setRevision((value) => value + 1);
  const currentReview = useStableCallback(
    (files: readonly MatterDesktopFile[]) =>
      mounted.current &&
      canArchive &&
      selection === files &&
      files.every((file) => list.value?.files.includes(file)) &&
      navigation.isFocused() &&
      isAppActive() &&
      sessionId !== null &&
      origin !== null &&
      isBotReadCurrent({ environmentId: host, botId }, { sessionId, origin }) &&
      readEnvironmentScope(host, AuthOrchestrationOperateScope),
  );
  const cancelReview = useStableCallback((files: readonly MatterDesktopFile[]) => {
    if (selection !== files) return;
    if (active.current?.kind === "archive") active.current.controller.abort();
    setSelection(null);
  });
  const share = async (files: readonly MatterDesktopFile[]) => {
    if (active.current || !currentReview(files)) return;
    const controller = new AbortController();
    active.current = { controller, kind: "archive" };
    setPending("archive");
    const allowed = () => !controller.signal.aborted && currentReview(files);
    const title = gt`Couldn’t Share ZIP`;
    const changed = () => {
      setSelection(null);
      Dialog.alert(title, gt`The files changed. Review the updated list and select files again.`);
      refresh();
    };
    try {
      const result = await botDocuments
        .shareArchive(host, botId, files, controller.signal, allowed)
        .finally(() => {
          active.current = null;
          if (mounted.current) setPending(null);
        });
      if (!allowed()) return;
      if (result === "unavailable") {
        Dialog.alert(title, gt`Saving and sharing files is unavailable on this device.`);
        return;
      }
      if (result === "changed") changed();
      else setSelection(null);
    } catch (error) {
      if (!allowed()) return;
      if (isMatterBotsRequestError(error) && (error.status === 409 || error.status === 404)) {
        changed();
      } else if (isMatterBotsRequestError(error) && error.status === 413) {
        Dialog.alert(title, gt`The ZIP is too large. Select fewer files and try again.`);
      } else {
        Dialog.alert(title, documentError(error, gt));
        if (isMatterBotsRequestError(error)) {
          setSelection(null);
          refresh();
        }
      }
    }
  };
  const attach = async (file: MatterDesktopFile, signal: AbortSignal) => {
    const title = gt`Couldn’t Add to Chat`;
    if (maxBytes === undefined) {
      Dialog.alert(title, gt`This server does not support file attachments.`);
      return;
    }
    if (!entry || !target || !canAttach(maxBytes)) {
      Dialog.alert(
        title,
        gt`Check that the bot’s chat is ready and you still have access on this machine.`,
      );
      return;
    }
    const bot = topic ? [entry.bot.name, topic.title].join(" · ") : entry.bot.name;
    const confirmed = await new Promise<boolean>((resolve) => {
      Dialog.confirm({
        title: gt`Add to Chat?`,
        message: gt`Add “${{ name: file.name }}” to your draft with ${{ bot }} on ${{ machine: entry.machineLabel }}? You can review it before sending.`,
        confirmText: gt`Add to Chat`,
        onConfirm: () => resolve(true),
        onCancel: () => resolve(false),
      });
    });
    if (!confirmed || signal.aborted) return;
    return addBotDocumentToDraft(target, botId, file, maxBytes, signal, () => canAttach(maxBytes));
  };
  const transfer = useStableCallback(async (file?: MatterDesktopFile, toChat = false) => {
    if (
      !mounted.current ||
      !navigation.isFocused() ||
      !isAppActive() ||
      !connected ||
      botComputerOrigin(host) !== origin ||
      !readEnvironmentScope(host, AuthOrchestrationOperateScope) ||
      selection ||
      active.current ||
      !list.value ||
      (file ? !list.value.files.includes(file) : !allowUpload)
    )
      return;
    const controller = new AbortController();
    const { signal } = controller;
    active.current = { controller, kind: file ? "download" : "upload" };
    setPending(file ?? "upload");
    const title = toChat
      ? gt`Couldn’t Add to Chat`
      : file
        ? gt`Couldn’t Download File`
        : gt`Couldn’t Upload File`;
    const request = file
      ? toChat
        ? attach(file, signal)
        : botDocuments.download(host, botId, file, signal)
      : botDocuments.upload(host, botId, signal);
    const result = await request.catch((error: unknown) => {
      if (signal.aborted) return;
      Dialog.alert(title, documentError(error, gt));
      if (isMatterBotsRequestError(error) || isMatterBotsUnreachable(error)) refresh();
    });
    active.current = null;
    if (!mounted.current) return;
    setPending(null);
    if (signal.aborted || !navigation.isFocused()) return;
    switch (result) {
      case "added": {
        if (!target || maxBytes === undefined || !canAttach(maxBytes)) return;
        successHaptic();
        preloadChat(target);
        if (params.placement === "pushed") navigation.dispatch(StackActions.popTo("Chat", target));
        else {
          navigation.goBack();
          openChat(target);
        }
        break;
      }
      case "cancelled":
        Dialog.alert(title, gt`The draft or your access changed. Open the chat and try again.`);
        break;
      case "duplicate":
        Dialog.alert(
          title,
          gt`Your draft already has a file with this name. Remove it or rename the document first.`,
        );
        break;
      case "size":
        Dialog.alert(title, gt`Choose a nonempty file within this chat’s attachment limit.`);
        break;
      case "full":
        Dialog.alert(title, gt`Remove an attachment or reference from your draft and try again.`);
        break;
      case "editing":
        Dialog.alert(
          title,
          gt`Finish editing the queued message before adding files to your draft.`,
        );
        break;
      case "uploaded":
        successHaptic();
        refresh();
        break;
      case "large":
        Dialog.alert(title, gt`Choose a file that’s 8 MB or smaller.`);
        break;
      case "unsupported":
        Dialog.alert(
          title,
          gt`Choose a document, spreadsheet, presentation, text file or image with a valid filename.`,
        );
        break;
      case "unavailable":
        Dialog.alert(title, gt`Saving and sharing files is unavailable on this device.`);
        break;
      case "changed":
        Dialog.alert(title, gt`The file changed. Check the updated list and try again.`);
        refresh();
        break;
    }
  });

  const remove = useStableCallback(async (file: MatterDesktopFile) => {
    const ready = () =>
      mounted.current &&
      connected &&
      allowUpload &&
      botComputerOrigin(host) === origin &&
      readEnvironmentScope(host, AuthOrchestrationOperateScope) &&
      !active.current;
    if (!ready()) return;
    const confirmed = await new Promise<boolean>((resolve) => {
      Dialog.confirm({
        title: gt`Delete “${{ name: file.name }}”?`,
        message: gt`It’s deleted from this bot’s computer. This can’t be undone.`,
        confirmText: gt`Delete`,
        destructive: true,
        onConfirm: () => resolve(true),
        onCancel: () => resolve(false),
      });
    });
    if (!confirmed || !ready()) return;
    active.current = { controller: new AbortController(), kind: "delete" };
    setPending(file);
    const title = gt`Couldn’t Delete File`;
    try {
      if ((await botDocuments.remove(host, botId, file)) === "deleted") successHaptic();
    } catch (error) {
      if (mounted.current)
        Dialog.alert(
          title,
          isMatterBotsRequestError(error) && error.status === 409
            ? gt`The file changed, or another device has control. Check the list and try again.`
            : documentError(error, gt),
        );
    }
    active.current = null;
    if (!mounted.current) return;
    setPending(null);
    refresh();
  });

  if (selection && canArchive && entry && list.value) {
    return (
      <BotDocumentArchive
        bot={entry.bot.name}
        machine={entry.machineLabel}
        documents={list.value}
        selection={selection}
        busy={pending === "archive"}
        onToggle={(file) => {
          if (active.current || !currentReview(selection) || !list.value?.files.includes(file))
            return;
          setSelection(
            selection.includes(file)
              ? selection.filter((item) => item !== file)
              : [...selection, file],
          );
        }}
        onCancel={() => cancelReview(selection)}
        onShare={() => void share(selection)}
      />
    );
  }
  const deleteItem = (file: MatterDesktopFile) =>
    list.value?.canDelete === true && file.revision && allowUpload
      ? [
          {
            id: "delete",
            title: gt`Delete`,
            icon: "trash" as const,
            destructive: true,
            onPress: () => void remove(file),
          },
        ]
      : [];
  return (
    <View style={{ flex: 1 }}>
      <View accessibilityRole="toolbar" style={[readableColumn(margins), styles.toolbar]}>
        <Tool
          icon="chevron.backward"
          label={gt`Back to Computer`}
          disabled={pending !== null}
          onPress={onClose}
        />
        <MText
          variant="headline"
          accessibilityRole="header"
          maxFontSizeMultiplier={1.2}
          style={{ flex: 1 }}
        >{gt`Documents`}</MText>
        {list.value?.canExportArchive === true && list.value.files.length > 0 ? (
          <Tool
            icon="doc.zipper"
            label={gt`Select Files for ZIP`}
            disabled={busy || !canArchive}
            onPress={() => {
              if (!active.current) setSelection((files) => files ?? []);
            }}
          />
        ) : null}
        <Tool
          icon="arrow.clockwise"
          label={gt`Refresh Documents`}
          disabled={busy || !connected}
          onPress={refresh}
        />
        {apps ? (
          <Tool
            icon="arrow.up.doc"
            label={gt`Upload File`}
            disabled={busy || !allowUpload || !list.value}
            loading={pending === "upload"}
            onPress={() => void transfer()}
          />
        ) : null}
      </View>
      <NativeScrollView
        style={{ flex: 1 }}
        contentInsetAdjustmentBehavior="never"
        contentContainerStyle={{ paddingTop: 8, paddingBottom: 24 }}
      >
        {!connected || list.error !== null ? (
          <MEmptyState
            symbol="exclamationmark.triangle"
            title={gt`Couldn’t Load Documents`}
            description={
              connected ? documentError(list.error, gt) : gt`The machine couldn’t be reached.`
            }
          />
        ) : !list.value ? (
          <MSkeletonSection rows={4} face={null} />
        ) : (
          <>
            {!allowUpload || list.value.truncated ? (
              <View style={[readableColumn(margins, 16), { paddingBottom: 12, gap: 4 }]}>
                {!allowUpload ? (
                  <MText variant="footnote" color="secondaryInk">
                    {!apps
                      ? gt`Wait for the computer to reconnect or for the other device to give back control before deleting.`
                      : list.value.canExportArchive === true
                        ? gt`Wait for the computer to reconnect or for the other device to give back control before uploading or sharing a ZIP.`
                        : gt`Wait for the computer to reconnect or for the other device to give back control before uploading.`}
                  </MText>
                ) : null}
                {list.value.truncated ? (
                  <MText
                    variant="footnote"
                    color="secondaryInk"
                  >{gt`Only some files are shown.`}</MText>
                ) : null}
              </View>
            ) : null}
            {list.value.files.length === 0 ? (
              <MEmptyState
                symbol="folder"
                title={gt`No Documents`}
                description={
                  apps
                    ? gt`Files saved in the computer’s Documents folder appear here.`
                    : gt`Files the bot downloads in its browser appear here.`
                }
              />
            ) : (
              <MSection>
                {list.value.files.map((file) => {
                  const tooLarge = file.bytes > MATTER_DESKTOP_FILE_BYTES;
                  const date = modified.format(new Date(file.updatedAt));
                  if (tooLarge) {
                    return (
                      <MRow
                        key={file.name}
                        title={file.name}
                        subtitle={[
                          formatBytes(file.bytes),
                          date,
                          gt`Over the 8 MB download limit`,
                        ].join(" · ")}
                        detailColor="secondaryInk"
                        accessory={
                          pending === file ? (
                            "spinner"
                          ) : busy || deleteItem(file).length === 0 ? (
                            "none"
                          ) : (
                            <TabletopMenu
                              icon="ellipsis.circle"
                              label={gt`Actions for ${{ name: file.name }}`}
                              title={file.name}
                              items={deleteItem(file)}
                            />
                          )
                        }
                      />
                    );
                  }
                  return (
                    <MRow
                      key={file.name}
                      title={file.name}
                      subtitle={[formatBytes(file.bytes), date].join(" · ")}
                      detailColor="secondaryInk"
                      disabled={busy}
                      accessibilityHint={gt`Downloads a copy to save or share.`}
                      accessory={
                        pending === file ? (
                          "spinner"
                        ) : busy ? (
                          "none"
                        ) : (
                          <TabletopMenu
                            icon="ellipsis.circle"
                            label={gt`Actions for ${{ name: file.name }}`}
                            title={file.name}
                            items={[
                              {
                                id: "save",
                                title: gt`Save or Share`,
                                icon: "square.and.arrow.up",
                                onPress: () => void transfer(file),
                              },
                              ...(apps && target && entry?.bot.enabled
                                ? [
                                    {
                                      id: "chat",
                                      title: gt`Add to Chat`,
                                      icon: "plus.bubble",
                                      onPress: () => void transfer(file, true),
                                    },
                                  ]
                                : []),
                              ...deleteItem(file),
                            ]}
                          />
                        )
                      }
                      onPress={() => void transfer(file)}
                    />
                  );
                })}
              </MSection>
            )}
          </>
        )}
      </NativeScrollView>
    </View>
  );
}

function Tool(props: {
  readonly icon: SFSymbol;
  readonly label: string;
  readonly disabled: boolean;
  readonly loading?: boolean;
  readonly onPress: () => void;
}) {
  const tint = useMatterTint();
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={props.label}
      accessibilityState={{ disabled: props.disabled, busy: !!props.loading }}
      accessibilityShowsLargeContentViewer
      accessibilityLargeContentTitle={props.label}
      disabled={props.disabled}
      onPress={props.onPress}
      style={({ pressed }) => [styles.tool, pressed ? { opacity: 0.45 } : null]}
    >
      {props.loading ? (
        <ActivityIndicator />
      ) : (
        <MSymbol
          name={props.icon}
          size={20}
          weight="medium"
          tintColor={props.disabled ? MatterColors.tertiaryLabel : tint}
        />
      )}
    </Pressable>
  );
}

const styles = StyleSheet.create({
  toolbar: { flexDirection: "row", alignItems: "center", paddingVertical: 4 },
  tool: {
    height: MatterSpace.hit,
    width: MatterSpace.hit,
    alignItems: "center",
    justifyContent: "center",
  },
});
