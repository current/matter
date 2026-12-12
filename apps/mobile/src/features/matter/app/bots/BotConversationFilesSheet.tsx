import { useAtomValue } from "@effect/atom-react";
import type { NativeStackHeaderItem } from "@react-navigation/native-stack";
import { formatAttachmentSize } from "@t3tools/client-runtime/state/attachments";
import {
  AuthFilesystemReadScope,
  AuthOrchestrationReadScope,
  EnvironmentId,
  type ScopedThreadRef,
} from "@t3tools/contracts";
import { useGT, useMessages } from "gt-react-native";
import { useLayoutEffect, useRef, useState } from "react";
import { ActivityIndicator, Pressable, View } from "react-native";

import * as Dialog from "../../../../components/ui/Dialog";
import { useFormattingLocale } from "../../../../i18n/formattingLocale";
import { downloadAttachmentForPreview } from "../../../../lib/attachmentDownload";
import { useStableCallback } from "../../../../lib/useStableCallback";
import { refreshAssetUrl } from "../../../../state/assets";
import { useProject } from "../../../../state/entities";
import { useEnvironmentPresentation } from "../../../../state/presentation";
import {
  environmentSession,
  readEnvironmentScope,
  useEnvironmentScope,
  useEnvironmentScopeDenied,
} from "../../../../state/session";
import { environmentThreadDetails, threadEnvironment } from "../../../../state/threads";
import { useAtomCommand } from "../../../../state/use-atom-command";
import { useQuietThreadStructure } from "../../../../state/use-thread-detail";
import { useMachineBot } from "../api/matterBots";
import {
  useMatterNavigation,
  useMatterRoute,
  type MatterRootParamList,
} from "../navigation/matterRoutes";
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
import { botConversationFiles, type BotConversationFile } from "./botConversationFiles";

type Filter = "all" | "bot" | "uploads";

export function BotConversationFilesSheet() {
  const route = useMatterRoute<MatterRootParamList, "BotConversationFiles">();
  const { environmentId, botId } = route.params;
  const entry = useMachineBot(environmentId, botId);
  const threadId = entry?.bot.mainThreadId;
  return (
    <FilesSheet
      key={JSON.stringify([environmentId, botId, threadId])}
      environmentId={EnvironmentId.make(environmentId)}
      threadId={threadId}
      name={entry?.bot.name}
    />
  );
}

function FilesSheet({
  environmentId,
  threadId,
  name,
}: {
  environmentId: EnvironmentId;
  threadId: ScopedThreadRef["threadId"] | null | undefined;
  name: string | undefined;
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
                  items: (["all", "bot", "uploads"] as const).map((source) => ({
                    type: "action",
                    label:
                      source === "all"
                        ? gt`All Files`
                        : source === "bot"
                          ? gt`From Bot`
                          : gt`Uploads`,
                    state: filter === source ? "on" : "off",
                    onPress: () => setFilter(source),
                  })),
                },
              },
            ]
          : [],
    });
  }, [available, filter, gt, navigation, tint]);

  if (available) {
    return (
      <ThreadFiles thread={{ environmentId, threadId }} name={name} query={query} filter={filter} />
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
  name,
  query,
  filter,
}: {
  thread: ScopedThreadRef;
  name: string | undefined;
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
  const projection = useQuietThreadStructure(thread)?.projection;
  const rows = useAtomValue(environmentThreadDetails.timelineVisibleTurnItemsAtom(thread));
  const history = useAtomValue(environmentThreadDetails.historyAtom(thread));
  const status = useAtomValue(environmentThreadDetails.statusAtom(thread));
  const error = useAtomValue(environmentThreadDetails.errorAtom(thread));
  const project = useProject(
    projection ? { environmentId, projectId: projection.thread.projectId } : null,
  );
  const cwd = projection?.thread.worktreePath ?? project?.workspaceRoot;
  const { files, workAnchorId } = botConversationFiles(
    thread,
    rows,
    cwd,
    projection?.checkpointScopes ?? [],
  );
  const canReadFiles = useEnvironmentScope(environmentId, AuthFilesystemReadScope);
  const { share, sharing } = useFileShare(status === "deleted" ? [] : files);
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
    attachment: gt`From bot`,
    created: gt`Created by bot`,
    changed: gt`Workspace change`,
    linked: gt`Linked by bot`,
  };
  const terms = query.normalize("NFC").toLocaleLowerCase(locale).match(/\S+/g);
  const matches = files.filter((file) => {
    if (filter !== "all" && (filter === "uploads") !== (file.source === "upload")) return false;
    if (!terms) return true;
    const text = [file.name, file.location, sources[file.source]]
      .join(" ")
      .normalize("NFC")
      .toLocaleLowerCase(locale);
    return terms.every((word) => text.includes(word));
  });
  const formatter = new Intl.DateTimeFormat(locale, { dateStyle: "medium", timeStyle: "short" });
  const notice = error
    ? gt`Couldn’t sync messages.`
    : status !== "live"
      ? gt`Syncing messages…`
      : !canReadFiles && matches.some((file) => file.resource._tag === "media-file")
        ? gt`This device doesn’t have permission to read files on the bot’s machine.`
        : null;

  return (
    <MGroupedScreen keyboard>
      {notice ? (
        <MText
          variant="footnote"
          color="secondaryInk"
          style={[readableColumn(margins, 16), { paddingBottom: 12 }]}
        >
          {notice}
        </MText>
      ) : null}
      {files.length === 0 ? (
        <MEmptyState
          page={!hasEarlier}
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
        <MSection header={name} iconInset captionInk={MatterColors.secondaryInk}>
          {matches.slice(0, limit).map((file) => {
            const locked = file.resource._tag === "media-file" && !canReadFiles;
            const onShare = () => void share(file);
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
                disabled={locked || sharing !== null}
                accessory={
                  sharing === file.key ? (
                    "spinner"
                  ) : (
                    <Pressable
                      accessible={false}
                      hitSlop={12}
                      disabled={locked || sharing !== null}
                      onPress={onShare}
                    >
                      <MSymbol
                        name={locked ? "lock" : "square.and.arrow.up"}
                        size={18 * scale}
                        tintColor={locked ? MatterColors.secondaryLabel : tint}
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

function useFileShare(files: readonly BotConversationFile[]) {
  const gt = useGT();
  const navigation = useMatterNavigation();
  const listed = useStableCallback((file: BotConversationFile) =>
    files.some((entry) => entry.key === file.key),
  );
  const pending = useRef<AbortController | null>(null);
  const [sharing, setSharing] = useState<string | null>(null);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- cancel downloads when the sheet or its owning conversation goes away
  useLayoutEffect(() => () => pending.current?.abort(), []);
  const share = async (file: BotConversationFile) => {
    if (pending.current) return;
    const { environmentId, resource } = file;
    const controller = new AbortController();
    pending.current = controller;
    const { signal } = controller;
    const allowed = () =>
      !signal.aborted &&
      navigation.isFocused() &&
      listed(file) &&
      readEnvironmentScope(environmentId, AuthOrchestrationReadScope) &&
      (resource._tag === "attachment" ||
        readEnvironmentScope(environmentId, AuthFilesystemReadScope));
    setSharing(file.key);
    try {
      await shareCopy(file, signal, allowed);
    } catch {
      if (allowed())
        Dialog.alert(
          gt`Couldn’t Share File`,
          gt`Check your connection and make sure the file still exists.`,
        );
    }
    pending.current = null;
    if (!signal.aborted) setSharing(null);
  };
  return { share, sharing };
}
