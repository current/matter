import { useAtomValue } from "@effect/atom-react";
import { useIsFocused } from "@react-navigation/native";
import type { NativeStackHeaderItem } from "@react-navigation/native-stack";
import { formatAttachmentSize } from "@t3tools/client-runtime/state/attachments";
import {
  AuthFilesystemReadScope,
  AuthOrchestrationOperateScope,
  AuthOrchestrationReadScope,
  EnvironmentId,
  matterBotMainThreadId,
  type ScopedThreadRef,
} from "@t3tools/contracts";
import { useGT, useMessages } from "gt-react-native";
import { useLayoutEffect, useRef, useState } from "react";
import { ActivityIndicator, Pressable, View } from "react-native";

import * as Dialog from "../../../../components/ui/Dialog";
import { useFormattingLocale } from "../../../../i18n/formattingLocale";
import { downloadAttachmentForPreview } from "../../../../lib/attachmentDownload";
import { scopedThreadKey } from "../../../../lib/scopedEntities";
import { useStableCallback } from "../../../../lib/useStableCallback";
import { refreshAssetUrl } from "../../../../state/assets";
import {
  useEnvironmentServerConfig,
  useProject,
  useQuietThreadShell,
} from "../../../../state/entities";
import { useEnvironmentPresentation } from "../../../../state/presentation";
import {
  environmentSession,
  readEnvironmentScope,
  useEnvironmentScope,
  useEnvironmentScopeDenied,
  useEnvironmentSessionId,
} from "../../../../state/session";
import { environmentThreadDetails, threadEnvironment } from "../../../../state/threads";
import { useAtomCommand } from "../../../../state/use-atom-command";
import { useQuietThreadStructure } from "../../../../state/use-thread-detail";
import { requestThreadMessageJump } from "../../../threads/threadMessageJump";
import { botArtifacts, isArtifactsUnavailable } from "../api/matterBotArtifacts";
import { botDocuments } from "../api/matterBotDocuments";
import {
  botComputerOrigin,
  isMatterBotsRequestError,
  useBotConversationTarget,
  useMachineBot,
  type MachineBot,
} from "../api/matterBots";
import { TabletopMenu } from "../navigation/TabletopDeck";
import {
  useMatterNavigation,
  useMatterRoute,
  type MatterRootParamList,
} from "../navigation/matterRoutes";
import { preloadChat, useOpenChat } from "../navigation/useOpenChat";
import { successHaptic } from "../ui/haptics";
import { MButton } from "../ui/MButton";
import { MEmptyState } from "../ui/MEmptyState";
import { MRow, MSection, type MRowProps } from "../ui/MList";
import { MGroupedScreen } from "../ui/MScreen";
import { MSymbol } from "../ui/MSymbol";
import { MText } from "../ui/MText";
import {
  MatterColors,
  readableColumn,
  useMatterGlyphScale,
  useMatterTint,
  usePageMargins,
} from "../ui/tokens";
import { artifactIcons } from "./artifactIcons";
import {
  botArtifactReferences,
  botConversationArtifacts,
  botConversationFiles,
  type BotConversationFile,
} from "./botConversationFiles";
import { pickBotDraftFiles } from "./botDocumentDraft";
import { useBotRequest } from "./useBotRequest";

type Filter = "all" | "bot" | "uploads" | "artifacts";

export function BotConversationFilesSheet() {
  const route = useMatterRoute<MatterRootParamList, "BotConversationFiles">();
  const { environmentId, botId } = route.params;
  const entry = useMachineBot(environmentId, botId);
  const target = useBotConversationTarget(entry, route.params.threadId);
  const threadId =
    route.params.threadId === undefined && entry?.bot.mainThreadId === null
      ? null
      : target?.threadId;
  const session = useEnvironmentSessionId(EnvironmentId.make(environmentId));
  return (
    <FilesSheet
      key={JSON.stringify([environmentId, botId, threadId, session])}
      environmentId={EnvironmentId.make(environmentId)}
      threadId={threadId}
      entry={entry}
    />
  );
}

function FilesSheet({
  environmentId,
  threadId,
  entry,
}: {
  environmentId: EnvironmentId;
  threadId: ScopedThreadRef["threadId"] | null | undefined;
  entry: MachineBot | null;
}) {
  const gt = useGT();
  const navigation = useMatterNavigation();
  const tint = useMatterTint();
  const [query, setQuery] = useState("");
  const [filter, setFilter] = useState<Filter>("all");
  const { presentation, isReady } = useEnvironmentPresentation(environmentId);
  const phase = presentation?.connection.phase;
  const connected = phase === "connected";
  const checkingAccess = useAtomValue(
    environmentSession.sessionStateAtom(environmentId),
    (result) => result._tag === "Initial",
  );
  const canRead = useEnvironmentScope(environmentId, AuthOrchestrationReadScope);
  const denied = useEnvironmentScopeDenied(environmentId, AuthOrchestrationReadScope);
  const available = connected && canRead && !!threadId;
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- UIKit owns the search field, filter menu and Done button
  useLayoutEffect(() => {
    navigation.setOptions({
      title: gt`Files`,
      unstable_headerLeftItems: (): NativeStackHeaderItem[] => [
        { type: "button", label: gt`Done`, onPress: () => navigation.goBack() },
      ],
      headerSearchBarOptions: available
        ? {
            placeholder: gt`Search Files`,
            hideWhenScrolling: false,
            autoCapitalize: "none",
            onChangeText: (event) => setQuery(event.nativeEvent.text),
            onCancelButtonPress: () => setQuery(""),
          }
        : undefined,
      unstable_headerRightItems: (): NativeStackHeaderItem[] =>
        available
          ? [
              {
                type: "menu",
                label: gt`Filter Files`,
                icon: {
                  type: "sfSymbol",
                  name:
                    filter === "all"
                      ? "line.3.horizontal.decrease.circle"
                      : "line.3.horizontal.decrease.circle.fill",
                },
                tintColor: filter === "all" ? undefined : tint,
                menu: {
                  items: (
                    [
                      ["all", gt`All Files`],
                      ["bot", gt`From Bot`],
                      ["uploads", gt`Uploads`],
                      ["artifacts", gt`Artifacts`],
                    ] as const
                  ).map(([source, label]) => ({
                    type: "action",
                    label,
                    state: filter === source ? "on" : "off",
                    onPress: () => setFilter(source),
                  })),
                },
              },
            ]
          : [],
    });
  }, [available, filter, gt, navigation, tint]);

  if (available && entry) {
    return (
      <ThreadFiles
        thread={{ environmentId, threadId }}
        entry={entry}
        query={query}
        filter={filter}
      />
    );
  }
  return (
    <MGroupedScreen>
      {!isReady || phase === "connecting" || (connected && checkingAccess) ? (
        <ActivityIndicator style={{ marginTop: 64 }} />
      ) : !connected ? (
        <MEmptyState
          page
          symbol="wifi.slash"
          title={gt`Machine Offline`}
          description={gt`Reconnect to the bot’s machine to see its files.`}
        />
      ) : !canRead ? (
        <MEmptyState
          page
          symbol="lock"
          title={gt`Files Unavailable`}
          description={
            denied
              ? gt`This device doesn’t have permission to read this chat.`
              : gt`Couldn’t verify access to this chat.`
          }
        />
      ) : threadId === null ? (
        <MEmptyState
          page
          symbol="doc.on.doc"
          title={gt`No Files Yet`}
          description={gt`Files you upload and files the bot shares or edits appear here.`}
        />
      ) : (
        <MEmptyState
          page
          symbol="exclamationmark.triangle"
          title={gt`Bot Unavailable`}
          description={gt`This bot’s chat is unavailable on this machine.`}
        />
      )}
    </MGroupedScreen>
  );
}

function ThreadFiles({
  thread,
  entry,
  query,
  filter,
}: {
  thread: ScopedThreadRef;
  entry: MachineBot;
  query: string;
  filter: Filter;
}) {
  const gt = useGT();
  const messages = useMessages();
  const locale = useFormattingLocale();
  const margins = usePageMargins();
  const scale = useMatterGlyphScale();
  const tint = useMatterTint();
  const { environmentId, threadId } = thread;
  const structure = useQuietThreadStructure(thread);
  const projection =
    structure?.environmentId === environmentId && structure.projection.thread.id === threadId
      ? structure.projection
      : undefined;
  const rows = useAtomValue(environmentThreadDetails.timelineVisibleTurnItemsAtom(thread));
  const history = useAtomValue(environmentThreadDetails.historyAtom(thread));
  const status = useAtomValue(environmentThreadDetails.statusAtom(thread));
  const error = useAtomValue(environmentThreadDetails.errorAtom(thread));
  const project = useProject(
    projection ? { environmentId, projectId: projection.thread.projectId } : null,
  );
  const cwd = projection?.thread.worktreePath ?? project?.workspaceRoot;
  const shell = useQuietThreadShell(thread);
  const { files, replies, workAnchorId } = botConversationFiles(
    thread,
    rows,
    cwd,
    projection?.checkpointScopes ?? [],
    shell?.runtime?.activeRunId,
  );
  const focused = useIsFocused();
  const navigation = useMatterNavigation();
  const openChat = useOpenChat();
  const owner = { environmentId, threadId, botId: entry.bot.id };
  const hasReplies = replies.size > 0 && !!projection && status !== "deleted";
  const references = useBotRequest(
    async () => botArtifactReferences(owner.botId, await botArtifacts.list(owner)),
    focused && hasReplies,
    JSON.stringify([environmentId, owner.botId, threadId, shell?.latestRun?.completedAt]),
  );
  const canReadFiles = useEnvironmentScope(environmentId, AuthFilesystemReadScope);
  const operate = useEnvironmentScope(environmentId, AuthOrchestrationOperateScope);
  const { params } = useMatterRoute<MatterRootParamList, "BotConversationFiles">();
  const maxBytes =
    useEnvironmentServerConfig(environmentId)?.environment.capabilities.fileAttachments
      ?.maxUploadBytes;
  const uploadLimit =
    params.threadId === threadId && operate && entry.bot.enabled && status === "live" && projection
      ? maxBytes
      : undefined;
  const { transfer, pending, pick } = useFileActions(
    entry,
    thread,
    status === "deleted" || !projection ? [] : files,
    uploadLimit,
  );
  const [limit, setLimit] = useState(50);
  const [load, setLoad] = useState<"idle" | "loading" | "failed">("idle");
  const loadEarlier = useAtomCommand(threadEnvironment.loadEarlierHistory, {
    reportFailure: false,
  });
  const gap = history.gaps?.at(-1);
  const hasEarlier = history.hasMoreHistory || !!gap || !!workAnchorId;
  const loading = load === "loading" || history.loading;
  const failed = load === "failed" || !!history.error;
  const loadMore = async () => {
    setLoad("loading");
    const result = await loadEarlier({
      environmentId,
      input: {
        threadId,
        ...(gap
          ? { gapSeamItemId: gap.seamItemId }
          : !history.hasMoreHistory && workAnchorId
            ? { workAnchorId }
            : {}),
      },
    });
    setLoad(result._tag === "Failure" || result.value._tag === "error" ? "failed" : "idle");
  };

  if (status === "deleted" || !projection) {
    return (
      <MGroupedScreen>
        {status === "deleted" || error ? (
          <MEmptyState
            page
            symbol="exclamationmark.triangle"
            title={status === "deleted" ? gt`Chat Unavailable` : gt`Couldn’t Sync Messages`}
          />
        ) : (
          <ActivityIndicator style={{ marginTop: 64 }} />
        )}
      </MGroupedScreen>
    );
  }

  const sources = {
    upload: gt`Uploaded file`,
    routine: gt`Routine input`,
    attachment: gt`From bot`,
    created: gt`Created by bot`,
    changed: gt`Workspace change`,
    linked: gt`Linked by bot`,
  };
  const kinds = {
    doc: gt`Document`,
    html: gt`HTML Page`,
    react: gt`React App`,
    ui: gt`Interactive UI`,
  };
  const artifacts = botConversationArtifacts(replies, references.value ?? []).map((artifact) => ({
    ...artifact,
    detail: [kinds[artifact.kind], gt`Version ${{ version: artifact.version }}`].join(" · "),
  }));
  const entries = [...files, ...artifacts].sort((a, b) => b.at - a.at);
  const terms = query.normalize("NFC").toLocaleLowerCase(locale).match(/\S+/g);
  const matches = entries.filter((file) => {
    if (filter === "artifacts" && file.source !== "artifact") return false;
    if (filter === "uploads" && file.source !== "upload") return false;
    if (filter === "bot" && file.source === "upload") return false;
    if (!terms) return true;
    const fields =
      file.source === "artifact"
        ? [file.name, gt`Artifacts`, file.detail]
        : [file.name, file.location, sources[file.source]];
    const text = fields.join(" ").normalize("NFC").toLocaleLowerCase(locale);
    return terms.every((word) => text.includes(word));
  });
  const formatter = new Intl.DateTimeFormat(locale, { dateStyle: "medium", timeStyle: "short" });
  const notice = error
    ? gt`Couldn’t sync messages.`
    : status !== "live"
      ? gt`Syncing messages…`
      : !canReadFiles &&
          matches.some((file) => file.source !== "artifact" && file.resource._tag === "media-file")
        ? gt`This device doesn’t have permission to read files on the bot’s machine.`
        : null;

  const canAdd = uploadLimit !== undefined && !terms && (filter === "all" || filter === "uploads");
  const unavailable =
    isArtifactsUnavailable(references.error) ||
    (isMatterBotsRequestError(references.error) && [404, 405].includes(references.error.status));
  const missingArtifacts =
    hasReplies &&
    references.value === null &&
    filter !== "uploads" &&
    (!unavailable || filter === "artifacts");
  return (
    <MGroupedScreen keyboard>
      {canAdd ? (
        <MSection>
          <MRow
            title={gt`Add Files to Draft`}
            action
            disabled={pending !== null}
            accessory={pending === "pick" ? "spinner" : "none"}
            onPress={() => void pick()}
          />
        </MSection>
      ) : null}
      {notice ? (
        <MText
          variant="footnote"
          color="secondaryInk"
          style={[readableColumn(margins, 16), { paddingBottom: 12 }]}
        >
          {notice}
        </MText>
      ) : null}
      {missingArtifacts && references.error !== null ? (
        <MSection>
          <MRow
            title={unavailable ? gt`Artifacts Unavailable` : gt`Couldn’t Load Artifacts`}
            subtitle={
              unavailable ? gt`Update Matter on the bot’s computer to use artifacts.` : null
            }
            accessory={
              unavailable ? (
                "none"
              ) : (
                <MButton
                  title={gt`Try Again`}
                  size="small"
                  variant="tinted"
                  onPress={references.reload}
                />
              )
            }
          />
        </MSection>
      ) : null}
      {matches.length === 0 && missingArtifacts ? (
        references.error === null ? (
          <ActivityIndicator style={{ marginTop: 24 }} />
        ) : null
      ) : entries.length === 0 ? (
        <MEmptyState
          page={!hasEarlier && !canAdd && !notice}
          symbol="doc.on.doc"
          title={hasEarlier ? gt`No Files in Recent Messages` : gt`No Files Yet`}
          description={gt`Files you upload and files the bot shares or edits appear here.`}
        />
      ) : matches.length === 0 ? (
        <MEmptyState
          symbol="magnifyingglass"
          title={gt`No Matching Files`}
          description={gt`Try another name or file source.`}
        />
      ) : (
        <MSection
          header={threadId === entry.bot.mainThreadId ? entry.bot.name : projection.thread.title}
          iconInset
          captionInk={MatterColors.secondaryInk}
        >
          {matches.slice(0, limit).map((file) => {
            if (file.source === "artifact") {
              const { id, kind, version, messageId } = file;
              const allowed = () =>
                pending === null &&
                navigation.isFocused() &&
                readEnvironmentScope(environmentId, AuthOrchestrationReadScope);
              return (
                <MRow
                  key={file.key}
                  title={file.name}
                  icon={artifactIcons[kind]}
                  subtitle={[file.detail, formatter.format(file.at)].join(" · ")}
                  detailColor="secondaryInk"
                  disabled={pending !== null}
                  accessibilityHint={gt`Opens this saved version of the artifact.`}
                  onPress={() => {
                    if (!allowed()) return;
                    navigation.push("BotArtifacts", {
                      ...owner,
                      screen: "Artifact",
                      initial: false,
                      params: { owner, id, kind, version },
                    });
                  }}
                  accessory={
                    <Pressable
                      accessibilityRole="button"
                      accessibilityLabel={[gt`Go to Message`, file.name, file.detail].join(", ")}
                      disabled={pending !== null}
                      accessibilityState={{ disabled: pending !== null }}
                      hitSlop={13}
                      onPress={() => {
                        if (!allowed()) return;
                        requestThreadMessageJump(
                          scopedThreadKey(environmentId, threadId),
                          messageId,
                        );
                        navigation.goBack();
                        if (params.threadId === undefined) {
                          preloadChat(thread);
                          openChat(thread);
                        }
                      }}
                    >
                      <MSymbol
                        name="bubble.left"
                        size={18 * scale}
                        tintColor={pending ? MatterColors.secondaryLabel : tint}
                      />
                    </Pressable>
                  }
                />
              );
            }
            const locked = file.resource._tag === "media-file" && !canReadFiles;
            const onShare = () => void transfer(file, "share");
            const details = [
              sources[file.source],
              file.sizeBytes > 0 ? formatAttachmentSize(file.sizeBytes, messages, locale) : null,
              formatter.format(file.at),
            ]
              .filter(Boolean)
              .join(" · ");
            return (
              <MRow
                key={file.key}
                title={file.name}
                icon={fileIcon(file.mimeType)}
                subtitle={
                  file.location && file.location !== file.name
                    ? details + "\n" + file.location
                    : details
                }
                subtitleLines={3}
                detailColor="secondaryInk"
                disabled={locked || pending !== null}
                accessory={
                  pending === file.key ? (
                    "spinner"
                  ) : !locked &&
                    operate &&
                    entry.bot.enabled &&
                    entry.bot.grants.browser &&
                    entry.bot.grants.desktopApps === true &&
                    !pending ? (
                    <TabletopMenu
                      icon="ellipsis.circle"
                      label={gt`Actions for ${{ name: file.name }}`}
                      title={file.name}
                      items={[
                        {
                          id: "share",
                          title: gt`Share`,
                          icon: "square.and.arrow.up",
                          onPress: onShare,
                        },
                        {
                          id: "copy",
                          title: gt`Copy to Computer`,
                          icon: "desktopcomputer",
                          onPress: () => void transfer(file, "copy"),
                        },
                      ]}
                    />
                  ) : (
                    <Pressable
                      accessible={false}
                      hitSlop={12}
                      onPress={onShare}
                      disabled={locked || pending !== null}
                    >
                      <MSymbol
                        name={locked ? "lock" : "square.and.arrow.up"}
                        size={18 * scale}
                        tintColor={locked || pending ? MatterColors.secondaryLabel : tint}
                      />
                    </Pressable>
                  )
                }
                accessibilityHint={
                  locked
                    ? gt`Requires file access on the bot’s machine.`
                    : gt`Opens the share sheet.`
                }
                onPress={onShare}
              />
            );
          })}
          {matches.length > limit ? (
            <MRow
              title={gt`Show More`}
              action
              accessory="none"
              onPress={() => setLimit(limit + 50)}
            />
          ) : null}
        </MSection>
      )}
      {hasEarlier ? (
        <View style={{ alignItems: "center", gap: 8, paddingVertical: 12 }}>
          {failed ? (
            <MText variant="footnote" color="errorInk">{gt`Couldn’t load earlier activity.`}</MText>
          ) : null}
          <MButton
            variant="tinted"
            size="small"
            title={failed ? gt`Try Again` : gt`Load Earlier Activity`}
            loading={loading}
            onPress={() => void loadMore()}
          />
        </View>
      ) : null}
      <View style={{ height: 52 }} />
    </MGroupedScreen>
  );
}

function fileIcon(mimeType: string): MRowProps["icon"] {
  if (mimeType.startsWith("image/")) return { name: "photo.fill", tile: MatterColors.green };
  if (mimeType.startsWith("video/")) return { name: "video.fill", tile: MatterColors.indigo };
  if (mimeType.startsWith("audio/")) return { name: "waveform", tile: MatterColors.orange };
  if (mimeType === "application/pdf") return { name: "doc.richtext.fill", tile: MatterColors.red };
  return { name: "doc.text.fill", tile: MatterColors.blue };
}

async function shareCopy(file: BotConversationFile, signal: AbortSignal, allowed: () => boolean) {
  if (!allowed()) return;
  const url = await refreshAssetUrl(file.environmentId, file.resource, signal);
  if (!allowed()) return;
  if (!url) throw new Error("Asset unavailable");
  const copy = await downloadAttachmentForPreview({ url, attachment: file, signal });
  try {
    if (copy && allowed()) await copy.share(signal);
  } finally {
    copy?.dispose();
  }
}

async function copyToComputer(
  entry: MachineBot,
  thread: ScopedThreadRef,
  file: BotConversationFile,
  signal: AbortSignal,
  visible: () => boolean,
  allowed: () => boolean,
  gt: ReturnType<typeof useGT>,
) {
  const { bot, machineLabel, environmentId } = entry;
  const title = gt`Couldn’t Copy File`;
  const unavailable = gt`Check that the bot is running and has browser and desktop app access on this machine.`;
  try {
    if (!allowed()) return Dialog.alert(title, unavailable);
    const origin = botComputerOrigin(environmentId);
    const source = file.resource._tag === "media-file" ? file.resource.path : file.name;
    const confirmed = await new Promise<boolean>((resolve) => {
      Dialog.confirm({
        title: gt`Copy to Computer?`,
        message: gt`Copy “${{ source }}” to ${{ bot: bot.name }}’s Documents folder on ${{ machine: machineLabel }}? Existing files won’t be replaced.`,
        confirmText: gt`Copy`,
        onConfirm: () => resolve(true),
        onCancel: () => resolve(false),
      });
    });
    if (!confirmed || !visible()) return;
    const result = await botDocuments.copyFromChat(
      thread,
      bot.id,
      file,
      signal,
      () => allowed() && botComputerOrigin(environmentId) === origin,
    );
    if (!visible()) return;
    switch (result) {
      case "uploaded":
        successHaptic();
        return Dialog.alert(
          gt`Copied to Computer`,
          gt`Find “${{ name: file.name }}” in Computer → Documents on ${{ machine: machineLabel }}.`,
        );
      case "unconfirmed":
        return Dialog.alert(
          gt`Check Documents`,
          gt`Your connection or access changed. Look in Computer → Documents on ${{ machine: machineLabel }} before trying again.`,
        );
      case "controlled":
        return Dialog.alert(title, gt`Have the other device give back control, then try again.`);
      case "unavailable":
        return Dialog.alert(title, unavailable);
      case "changed":
        return Dialog.alert(
          title,
          gt`The file or your access changed. Reopen Files and try again.`,
        );
      case "large":
        return Dialog.alert(title, gt`Choose a file that’s 8 MB or smaller.`);
      case "unsupported":
        return Dialog.alert(
          title,
          gt`Choose a document, spreadsheet, presentation, text file or image with a valid filename.`,
        );
    }
  } catch (error) {
    if (!visible()) return;
    const status = isMatterBotsRequestError(error) ? error.status : null;
    Dialog.alert(
      title,
      status === 409
        ? gt`That file name is taken or control of the computer changed. Check who’s in control or rename the file.`
        : status === 413
          ? gt`Files must be 8 MB or smaller and fit in the computer’s available storage.`
          : status === 401 || status === 403
            ? unavailable
            : gt`Check your connection and look in Computer → Documents before trying again.`,
    );
  }
}

function useFileActions(
  entry: MachineBot,
  thread: ScopedThreadRef,
  files: readonly BotConversationFile[],
  uploadLimit: number | undefined,
) {
  const gt = useGT();
  const navigation = useMatterNavigation();
  const { bot, environmentId } = entry;
  const listed = useStableCallback(
    (file: BotConversationFile) =>
      file.environmentId === thread.environmentId &&
      file.threadId === thread.threadId &&
      files.some((item) => item.key === file.key && item.name === file.name && item.at === file.at),
  );
  const granted = useStableCallback(
    () =>
      bot.mainThreadId === matterBotMainThreadId(bot.id) &&
      bot.enabled &&
      bot.grants.browser &&
      bot.grants.desktopApps === true &&
      readEnvironmentScope(environmentId, AuthOrchestrationOperateScope),
  );
  const active = useRef<AbortController | null>(null);
  const [pending, setPending] = useState<string | null>(null);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- cancel pending native dialogs and downloads when the owning conversation goes away
  useLayoutEffect(() => () => active.current?.abort(), []);

  const canPick = useStableCallback(
    (limit: number) =>
      navigation.isFocused() &&
      uploadLimit === limit &&
      readEnvironmentScope(environmentId, AuthOrchestrationReadScope) &&
      readEnvironmentScope(environmentId, AuthOrchestrationOperateScope),
  );
  const pick = async () => {
    if (active.current || uploadLimit === undefined || !canPick(uploadLimit)) return;
    const controller = new AbortController();
    active.current = controller;
    setPending("pick");
    const allowed = () => !controller.signal.aborted && canPick(uploadLimit);
    const result = await pickBotDraftFiles(thread, uploadLimit, allowed).catch(() => ({
      error: gt`The draft or your access changed. Open the chat and try again.`,
    }));
    active.current = null;
    if (controller.signal.aborted) return;
    setPending(null);
    if (!allowed() || !result) return;
    if (result === "added") {
      successHaptic();
      navigation.goBack();
      return;
    }
    Dialog.alert(
      gt`Couldn’t Attach Files`,
      result === "editing"
        ? gt`Finish editing the queued message before adding files to your draft.`
        : result === "full"
          ? gt`Remove an attachment or reference from your draft and try again.`
          : result.error,
    );
  };
  const transfer = async (file: BotConversationFile, action: "share" | "copy") => {
    if (active.current || !navigation.isFocused()) return;
    const controller = new AbortController();
    active.current = controller;
    const { signal } = controller;
    const visible = () => !signal.aborted && navigation.isFocused();
    const allowed = () =>
      visible() &&
      listed(file) &&
      readEnvironmentScope(environmentId, AuthOrchestrationReadScope) &&
      (file.resource._tag === "attachment" ||
        readEnvironmentScope(environmentId, AuthFilesystemReadScope));
    setPending(file.key);
    if (action === "share") {
      await shareCopy(file, signal, allowed).catch(() => {
        if (allowed())
          Dialog.alert(
            gt`Couldn’t Share File`,
            gt`Check your connection and make sure the file still exists.`,
          );
      });
    } else {
      await copyToComputer(entry, thread, file, signal, visible, () => allowed() && granted(), gt);
    }
    active.current = null;
    if (!signal.aborted) setPending(null);
  };
  return { transfer, pending, pick };
}
