import { useAtomValue } from "@effect/atom-react";
import { useIsFocused } from "@react-navigation/native";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import type { ChatFileAttachment } from "@t3tools/contracts/chatAttachment";
import type { ScopedThreadRef } from "@t3tools/contracts/environment";
import { MatterBotTopicCreateRequest } from "@t3tools/contracts/matterNativeBots";
import * as Schema from "effect/Schema";
import { useGT } from "gt-react-native";
import { use, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { Keyboard, Modal, Pressable, StyleSheet, TextInput, View } from "react-native";

import { isAppActive, useAppActive } from "../../../../lib/appState";
import { useDeadlinePassed } from "../../../../lib/clock";
import { scopedThreadKey } from "../../../../lib/scopedEntities";
import { useStableCallback } from "../../../../lib/useStableCallback";
import { useClosesForLinks } from "../../../../native/presentedRoutes";
import { NativeScrollView } from "../../../../native/NativeScrollViewMarker";
import { appAtomRegistry } from "../../../../state/atom-registry";
import { useQuietThreadShell } from "../../../../state/entities";
import { useQueuedRunEdit } from "../../../../state/queued-run-edit";
import { environmentThreadDetails, environmentThreadShells } from "../../../../state/threads";
import {
  composerContextImportsAtom,
  composerDraftsLoadedAtom,
} from "../../../../state/use-composer-drafts";
import { isBotReadCurrent, useCurrentBotAvailable, useMachineBot } from "../api/matterBots";
import { botConversationTarget, isBotConversation } from "../bots/botTopics";
import { useMatterNavigation } from "../navigation/matterRoutes";
import { ShellChromeContext } from "../navigation/shellChrome";
import { successHaptic } from "../ui/haptics";
import { MButton } from "../ui/MButton";
import { MSymbol } from "../ui/MSymbol";
import { MText } from "../ui/MText";
import { SheetSides } from "../ui/SheetSides";
import { MatterColors, PAGE_COLUMN, useMatterTint } from "../ui/tokens";
import { useMatterMotion } from "./chatMotion";
import { currentPdfMessage, startPdfQuote, type PdfPage } from "./chatPdfQuoteSession";
import type { ChatAssistantItem, ChatUserItem } from "./chatTranscriptRows";
import { liveChatHost } from "./useMessageReactions";

export type PdfQuoteSource = { botId: string; item: ChatAssistantItem | ChatUserItem };
type RenderFile = (quote?: () => void) => ReactNode;
const validNonce = Schema.is(MatterBotTopicCreateRequest.fields.clientNonce);

function usePdfQuoteTarget(
  thread: ScopedThreadRef,
  { item, botId }: PdfQuoteSource,
  file: ChatFileAttachment,
) {
  const { environmentId } = thread;
  const navigation = useMatterNavigation();
  const chrome = use(ShellChromeContext);
  const focused = useIsFocused();
  const active = useAppActive();
  const host = useAtomValue(liveChatHost(environmentId));
  const expired = useDeadlinePassed(host?.expires ?? null);
  const owner = useMachineBot(environmentId, botId);
  const available = useCurrentBotAvailable(environmentId, botId);
  const shell = useQuietThreadShell(thread);
  const mainId = owner?.bot.mainThreadId;
  const main = useQuietThreadShell(mainId ? { environmentId, threadId: mainId } : null);
  const hydrated = useAtomValue(composerDraftsLoadedAtom);
  const error = environmentThreadDetails.errorAtom(thread);
  const failed = useAtomValue(error);
  const key = scopedThreadKey(environmentId, item.threadId);
  const editing = useQueuedRunEdit(key);
  const importing = useAtomValue(composerContextImportsAtom, (imports) => imports[key]);
  const timeline = environmentThreadDetails.timelineVisibleTurnItemsAtom(thread);
  const runs = environmentThreadDetails.subagentsSourceAtom(thread);
  const run = useAtomValue(runs, (data) => data?.runs.find((r) => r.id === item.runId));
  const verified = useAtomValue(timeline, (entries) => currentPdfMessage(item, file, entries, run));

  const editable = (chat: typeof shell, root: typeof main) =>
    !!owner?.bot.enabled &&
    !owner.bot.archivedAt &&
    chat?.id === item.threadId &&
    chat.source.id === item.threadId &&
    !!root &&
    root.id === mainId &&
    root.source.id === mainId &&
    !chat.hasPendingApprovals &&
    !chat.hasPendingUserInput &&
    chat.settledOverride !== "settled" &&
    chat.handoff?.state !== "pending" &&
    chat.handoff?.state !== "departing" &&
    isBotConversation(owner, chat) &&
    botConversationTarget(owner, item.threadId, chat, root) !== undefined;
  if (
    !focused ||
    !active ||
    !host?.operate ||
    expired ||
    !available ||
    !shell ||
    !mainId ||
    !hydrated ||
    editing ||
    importing ||
    !verified ||
    failed ||
    !editable(shell, main) ||
    (item.threadId !== mainId && !validNonce(item.threadId.slice("matter-topic-".length)))
  )
    return null;

  const allowed = () => {
    const state = navigation.getState();
    const route = state.routes[state.index];
    const selected =
      route?.name === "Chat" ? route.params : chrome?.section === "HomeTab" ? chrome.chat : null;
    const live = appAtomRegistry.get(liveChatHost(environmentId));
    const current = appAtomRegistry.get(environmentThreadShells.threadShellAtom(thread));
    const root = appAtomRegistry.get(
      environmentThreadShells.threadShellAtom({ environmentId, threadId: mainId }),
    );
    return (
      navigation.isFocused() &&
      isAppActive() &&
      !!selected &&
      "environmentId" in selected &&
      "threadId" in selected &&
      selected.environmentId === environmentId &&
      selected.threadId === item.threadId &&
      !!live?.operate &&
      live.sessionId === host.sessionId &&
      live.origin === host.origin &&
      isBotReadCurrent({ environmentId, botId }, host) &&
      current?.projectId === shell.projectId &&
      editable(current, root) &&
      !appAtomRegistry.get(error) &&
      appAtomRegistry.get(environmentThreadDetails.statusAtom(thread)) === "live" &&
      currentPdfMessage(
        item,
        file,
        appAtomRegistry.get(timeline),
        appAtomRegistry.get(runs)?.runs.find((r) => r.id === item.runId),
      )
    );
  };
  const identity = JSON.stringify([
    environmentId,
    host.sessionId,
    host.origin,
    botId,
    shell.projectId,
    item.threadId,
    item.id,
    item.messageId,
    item.updatedAt.epochMilliseconds,
    item.runId,
    file,
  ]);
  return { identity, allowed };
}

type Session = NonNullable<ReturnType<typeof startPdfQuote>>;

type QuoteSheet = {
  reader: Session | null;
  page: PdfPage | null;
  number: string;
  status: "reading" | "ready" | "failed" | "full";
};

export function ChatPdfQuote({
  environmentId,
  source,
  file,
  renderFile,
}: {
  environmentId: EnvironmentId;
  source: PdfQuoteSource;
  file: ChatFileAttachment;
  renderFile: RenderFile;
}) {
  const { item } = source;
  const thread = { environmentId, threadId: item.threadId };
  const scope = usePdfQuoteTarget(thread, source, file);
  const identity = scope?.identity;
  const gt = useGT();
  const { reduced } = useMatterMotion();
  const tint = useMatterTint();
  const mounted = useRef<string | undefined>(undefined);
  const [sheet, setSheet] = useState<QuoteSheet | null>(null);
  // Native events can arrive together or after a sheet reopens. Invalidate the old preview before React commits.
  const shown = useRef<QuoteSheet | null>(null);
  function present(next: QuoteSheet | null) {
    shown.current = next;
    setSheet(next);
  }
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- A native menu or PDFKit read may outlive the message, host or chat.
  useLayoutEffect(() => {
    mounted.current = identity;
    return () => {
      mounted.current = undefined;
      const previous = shown.current;
      shown.current = null;
      previous?.reader?.close();
      if (previous) setSheet(null);
    };
  }, [identity]);
  const current = useStableCallback(
    (expected: string) => scope?.identity === expected && scope.allowed(),
  );
  const close = () => {
    if (!sheet || !shown.current || shown.current.reader !== sheet.reader) return;
    if (sheet.reader) sheet.reader.close();
    else if (shown.current === sheet) present(null);
  };
  async function read(reader: Session, target: number, previous: PdfPage | null) {
    const pending: QuoteSheet = {
      reader,
      page: previous,
      number: String(target),
      status: "reading",
    };
    present(pending);
    Keyboard.dismiss();
    const result = await reader.read(target);
    if (result && shown.current === pending) {
      present({ ...pending, page: result, status: "ready" });
    }
  }
  const open = useStableCallback((expected: string) => {
    if (mounted.current !== expected || shown.current) return;
    const reader = startPdfQuote(
      thread,
      file,
      () => current(expected),
      (reason) => {
        if (shown.current?.reader !== reader) return;
        present(
          reason === "closed" ? null : { reader: null, page: null, number: "", status: reason },
        );
      },
    );
    if (reader) void read(reader, 1, null);
  });
  const status = sheet?.status;
  const page = sheet?.page;
  const number = sheet?.number ?? "";
  const updateNumber = (value: string) => {
    const latest = shown.current;
    if (latest?.status === "ready" && latest.page === page) {
      present({ ...latest, number: value });
    }
  };
  const jump = (target: number) => {
    if (
      sheet?.reader &&
      shown.current === sheet &&
      status === "ready" &&
      page &&
      Number.isSafeInteger(target) &&
      target >= 1 &&
      target <= page.pageCount
    ) {
      void read(sheet.reader, target, page);
    }
  };
  const selected = /^[1-9]\d*$/.test(number) ? Number(number) : 0;
  const changed = page && page.page !== selected;
  const display = status === "ready" && page && !changed ? page : null;
  const step = (delta: number, label: string) => {
    const target = (page?.page ?? 1) + delta;
    const disabled = !page || status !== "ready" || target < 1 || target > page.pageCount;
    return (
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={label}
        disabled={disabled}
        accessibilityState={{ disabled }}
        style={styles.step}
        onPress={() => jump(target)}
      >
        <MSymbol
          name={delta < 0 ? "chevron.backward" : "chevron.forward"}
          tintColor={disabled ? MatterColors.tertiaryLabel : tint}
          weight="semibold"
        />
      </Pressable>
    );
  };
  useClosesForLinks(identity !== null && sheet !== null, close);
  return (
    <>
      {renderFile(identity ? () => open(identity) : undefined)}
      {identity && sheet ? (
        <Modal
          presentationStyle="pageSheet"
          animationType={reduced ? "none" : "slide"}
          onRequestClose={close}
          allowSwipeDismissal
        >
          <View style={styles.sheet}>
            <SheetSides>
              <View style={styles.bar}>
                <MButton size="small" variant="plain" title={gt`Cancel`} onPress={close} />
                <MButton
                  size="small"
                  title={gt`Add to Draft`}
                  disabled={!display?.text}
                  onPress={() => {
                    if (display && shown.current === sheet && sheet.reader?.add(display))
                      successHaptic();
                  }}
                />
              </View>
              <NativeScrollView
                automaticallyAdjustKeyboardInsets
                keyboardShouldPersistTaps="handled"
                contentContainerStyle={styles.content}
              >
                <MText accessibilityRole="header" variant="headline" align="center">
                  {file.name}
                </MText>
                {page ? (
                  <View style={styles.pages}>
                    {step(-1, gt`Previous Page`)}
                    <TextInput
                      accessibilityLabel={gt`Page number`}
                      inputMode="numeric"
                      maxLength={16}
                      selectTextOnFocus
                      value={number}
                      editable={status === "ready"}
                      onChangeText={updateNumber}
                      style={styles.field}
                    />
                    <MText
                      tabular
                      color="secondaryInk"
                    >{gt`of ${{ count: page.pageCount }}`}</MText>
                    {step(1, gt`Next Page`)}
                    {changed && status === "ready" ? (
                      <MButton
                        title={gt`Go`}
                        size="small"
                        variant="tinted"
                        disabled={selected < 1 || selected > page.pageCount}
                        onPress={() => jump(selected)}
                      />
                    ) : null}
                  </View>
                ) : null}
                {display?.text ? (
                  <MText>{display.text}</MText>
                ) : (
                  <MText align="center" color="secondaryInk" accessibilityLiveRegion="polite">
                    {status === "failed"
                      ? gt`Couldn’t read this page. The PDF may be protected or the page may contain too much text.`
                      : status === "full"
                        ? gt`There isn’t enough room in this draft for the page.`
                        : status === "reading"
                          ? gt`Reading PDF…`
                          : changed
                            ? gt`Enter a page number and tap Go.`
                            : gt`This page has no selectable text.`}
                  </MText>
                )}
              </NativeScrollView>
            </SheetSides>
          </View>
        </Modal>
      ) : null}
    </>
  );
}

const styles = StyleSheet.create({
  sheet: { flex: 1, backgroundColor: MatterColors.background },
  bar: {
    flexDirection: "row",
    flexWrap: "wrap",
    alignItems: "center",
    justifyContent: "space-between",
    padding: 12,
    gap: 12,
  },
  content: {
    alignSelf: "center",
    width: "100%",
    maxWidth: PAGE_COLUMN,
    paddingHorizontal: 20,
    paddingBottom: 44,
    gap: 16,
  },
  pages: {
    flexDirection: "row",
    flexWrap: "wrap",
    alignItems: "center",
    justifyContent: "center",
    gap: 8,
  },
  step: { width: 44, height: 44, alignItems: "center", justifyContent: "center" },
  field: {
    minWidth: 60,
    maxWidth: "50%",
    minHeight: 44,
    paddingHorizontal: 8,
    fontSize: 17,
    textAlign: "center",
    color: MatterColors.label,
    backgroundColor: MatterColors.fill,
    borderRadius: 10,
  },
});
