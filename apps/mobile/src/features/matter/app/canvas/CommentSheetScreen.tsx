import { usePreventRemove } from "@react-navigation/native";
import type { NativeStackHeaderItem } from "@react-navigation/native-stack";
import {
  EnvironmentId,
  ThreadId,
  type CanvasCommentMessage,
  type CanvasCommentThread,
} from "@t3tools/contracts";
import { useGT } from "gt-react-native";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { ActivityIndicator, StyleSheet, TextInput, useWindowDimensions, View } from "react-native";
import { useKeyboardState } from "react-native-keyboard-controller";

import * as Dialog from "../../../../components/ui/Dialog";
import { isJustNow, relativeTime } from "../../relativeTime";
import { useThreadShell } from "../../../../state/entities";
import {
  changeDesignComments,
  describeDesignError,
  newDesignCommentId,
  useDesignWork,
} from "../api/matterDesign";
import { useMatterNavigation, useMatterRoute } from "../navigation/matterRoutes";
import { errorHaptic, successHaptic } from "../ui/haptics";
import { MEmptyState } from "../ui/MEmptyState";
import { MSection, MSwitchRow, useMatterRowTextEdge } from "../ui/MList";
import { MGroupedScreen } from "../ui/MScreen";
import { MText } from "../ui/MText";
import { MatterColors, useMatterTint, useMatterTintFill } from "../ui/tokens";
import { designAskChat, isDesignCommentUnread } from "./canvasPresentation";
import type { MatterCanvasStackParamList } from "./routes";

const MAX_COMMENT_LENGTH = 4000;

/** The chat a comment was asked of or would be asked of, by its title. */
function useChatTitle(environmentId: string, threadId: string | null): string | null {
  const shell = useThreadShell(
    threadId === null
      ? null
      : { environmentId: EnvironmentId.make(environmentId), threadId: ThreadId.make(threadId) },
  );
  return threadId === null ? null : (shell?.title ?? null);
}

/**
 * One comment thread to read and answer, or a new comment on a frame. "Ask the agent" also sends
 * it to the chat working on the design, which starts a turn there.
 */
export function CommentSheetScreen() {
  const gt = useGT();
  const navigation = useMatterNavigation<MatterCanvasStackParamList>();
  const { params } = useMatterRoute<MatterCanvasStackParamList, "CanvasComment">();
  const { work, error } = useDesignWork(params.environmentId, params.workId, 0);
  const page = work?.pages.find((item) => item.id === params.pageId);
  const thread =
    params.kind === "thread"
      ? (page?.comments.find((item) => item.id === params.threadId) ?? null)
      : null;
  const askChat = work ? designAskChat(work, params.pageId) : null;
  const askChatTitle = useChatTitle(params.environmentId, askChat);
  const tint = useMatterTint();
  const tintFill = useMatterTintFill();
  const { fontScale } = useWindowDimensions();
  const keyboardHeight = useKeyboardState((keyboard) => keyboard.height);

  const [text, setText] = useState("");
  const [ask, setAsk] = useState(false);
  const [saving, setSaving] = useState(false);
  const done = useRef(false);
  // One set of IDs per draft, so a retry after a send that timed out but landed repeats the same
  // change instead of posting (and asking the agent) twice.
  const draftIds = useRef<{ readonly thread: string; readonly message: string } | null>(null);
  const trimmed = text.trim();
  const canSend = trimmed.length > 0 && !saving && page !== undefined;

  // Opening a thread reads its replies, as on the canvas.
  const markedRead = useRef(false);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- tells the machine the user has read the thread's replies
  useEffect(() => {
    if (!thread || markedRead.current || !isDesignCommentUnread(thread)) return;
    markedRead.current = true;
    void changeDesignComments(params.environmentId, params.workId, params.pageId, {
      type: "mark_read",
      threadId: thread.id,
    }).catch(() => undefined);
  }, [thread, params.environmentId, params.workId, params.pageId]);

  const failed = (title: string) => (cause: unknown) => {
    setSaving(false);
    errorHaptic();
    Dialog.alert(title, describeDesignError(cause, gt));
  };

  const send = () => {
    if (!canSend) return;
    setSaving(true);
    if (draftIds.current === null)
      draftIds.current = { thread: newDesignCommentId("c"), message: newDesignCommentId("m") };
    const ids = draftIds.current;
    const askFields = ask && askChat !== null ? { askChat } : {};
    const operation =
      params.kind === "new"
        ? {
            type: "create" as const,
            threadId: ids.thread,
            messageId: ids.message,
            frameId: params.frameId,
            layerId: null,
            x: params.x,
            y: params.y,
            text: trimmed,
            ...askFields,
          }
        : {
            type: "reply" as const,
            threadId: params.threadId,
            messageId: ids.message,
            text: trimmed,
            ...askFields,
          };
    changeDesignComments(params.environmentId, params.workId, params.pageId, operation).then(
      () => {
        successHaptic();
        draftIds.current = null;
        setSaving(false);
        setText("");
        if (params.kind === "new") {
          done.current = true;
          navigation.goBack();
        }
      },
      failed(params.kind === "new" ? gt`Couldn’t Post the Comment` : gt`Couldn’t Send the Reply`),
    );
  };

  const setStatus = (status: CanvasCommentThread["status"]) => {
    if (!thread) return;
    setSaving(true);
    changeDesignComments(params.environmentId, params.workId, params.pageId, {
      type: "set_status",
      threadId: thread.id,
      status,
    }).then(
      () => {
        successHaptic();
        setSaving(false);
        if (status === "resolved") {
          done.current = true;
          navigation.goBack();
        }
      },
      failed(gt`Couldn’t Update the Comment`),
    );
  };

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Cancel, Post and Resolve are native bar items
  useLayoutEffect(() => {
    if (params.kind === "new") {
      navigation.setOptions({
        unstable_headerLeftItems: (): NativeStackHeaderItem[] => [
          { type: "button", label: gt`Cancel`, onPress: () => navigation.goBack() },
        ],
        unstable_headerRightItems: (): NativeStackHeaderItem[] => [
          {
            type: "button",
            label: gt({ context: "header button, post a new design comment" })`Post`,
            variant: canSend ? "done" : "plain",
            tintColor: canSend ? tintFill : undefined,
            disabled: !canSend,
            onPress: () => send(),
          },
        ],
      });
      return;
    }
    navigation.setOptions({
      unstable_headerLeftItems: (): NativeStackHeaderItem[] => [
        {
          type: "button",
          label: gt`Close`,
          icon: { type: "sfSymbol", name: "xmark" },
          onPress: () => navigation.goBack(),
        },
      ],
      unstable_headerRightItems: (): NativeStackHeaderItem[] =>
        trimmed.length > 0
          ? [
              {
                type: "button",
                label:
                  ask && askChat !== null
                    ? gt({
                        context: "header button, reply to a design comment and ask its agent",
                      })`Send & Ask`
                    : gt({ context: "header button, reply to a design comment" })`Send`,
                variant: canSend ? "done" : "plain",
                tintColor: canSend ? tintFill : undefined,
                disabled: !canSend,
                onPress: () => send(),
              },
            ]
          : thread
            ? [
                thread.status === "open"
                  ? {
                      type: "button",
                      label: gt({ context: "mark a design comment as resolved" })`Resolve`,
                      disabled: saving,
                      onPress: () => setStatus("resolved"),
                    }
                  : {
                      type: "button",
                      label: gt({ context: "open a resolved design comment again" })`Reopen`,
                      disabled: saving,
                      onPress: () => setStatus("open"),
                    },
              ]
            : [],
    });
  }, [
    navigation,
    gt,
    params.kind,
    canSend,
    tintFill,
    send,
    thread,
    saving,
    setStatus,
    trimmed,
    ask,
    askChat,
  ]);

  usePreventRemove(trimmed.length > 0, ({ data }) => {
    if (done.current) {
      navigation.dispatch(data.action);
      return;
    }
    if (saving) return;
    Dialog.confirm({
      title: gt`Discard This Comment?`,
      message: gt`What you typed will be lost.`,
      cancelText: gt`Keep Editing`,
      confirmText: gt({ context: "throw away an unsent design comment" })`Discard`,
      destructive: true,
      onConfirm: () => navigation.dispatch(data.action),
    });
  });

  if (!work || !page || (params.kind === "thread" && !thread)) {
    return (
      <View style={styles.center}>
        {error || work ? (
          <MEmptyState
            symbol="bubble.left.and.exclamationmark.bubble.right"
            title={gt`Comment Not Found`}
            description={error ?? gt`It may have been deleted on the canvas.`}
          />
        ) : (
          <ActivityIndicator />
        )}
      </View>
    );
  }

  const frameTitle =
    page.frames.find(
      (frame) => frame.id === (thread?.frameId ?? (params.kind === "new" ? params.frameId : "")),
    )?.title ?? null;
  const askFooter =
    askChat === null
      ? gt`No chat has worked on this design yet, so there is no agent to ask.`
      : ask
        ? gt`Sends the comment to ${{ chat: askChatTitle ?? gt`the design’s chat` }} too, which starts a turn there.`
        : gt`Also send it to ${{ chat: askChatTitle ?? gt`the design’s chat` }}.`;

  return (
    <MGroupedScreen>
      {thread ? (
        <MSection
          header={frameTitle ?? undefined}
          footer={
            thread.status === "resolved"
              ? gt`Resolved. Reopen it to keep the conversation going.`
              : thread.askedAt
                ? isJustNow(thread.askedAt)
                  ? gt`Asked the agent just now.`
                  : gt`Asked the agent ${{ time: relativeTime(thread.askedAt) }} ago.`
                : undefined
          }
        >
          {thread.messages.map((message) => (
            <MessageRow key={message.id} environmentId={params.environmentId} message={message} />
          ))}
        </MSection>
      ) : null}
      <MSection header={thread ? undefined : (frameTitle ?? undefined)} footer={askFooter}>
        <InputRow>
          <TextInput
            accessibilityLabel={params.kind === "new" ? gt`Comment` : gt`Reply`}
            autoFocus={params.kind === "new"}
            multiline
            maxLength={MAX_COMMENT_LENGTH}
            placeholder={params.kind === "new" ? gt`Add a comment` : gt`Reply`}
            placeholderTextColor={MatterColors.placeholder}
            selectionColor={tint}
            value={text}
            editable={!saving}
            onChangeText={(value) => {
              // Different words are a different message.
              draftIds.current = null;
              setText(value);
            }}
            textAlignVertical="top"
            style={[styles.input, { minHeight: Math.max(66, 44 * fontScale) }]}
          />
        </InputRow>
        <MSwitchRow
          title={gt`Ask the Agent`}
          value={ask && askChat !== null}
          disabled={askChat === null || saving}
          onValueChange={setAsk}
        />
      </MSection>
      <View style={{ height: keyboardHeight }} />
    </MGroupedScreen>
  );
}

function InputRow(props: { readonly children: React.ReactNode }) {
  const onLayout = useMatterRowTextEdge();
  return (
    <View style={styles.inputRow} onLayout={onLayout}>
      {props.children}
    </View>
  );
}

function MessageRow(props: {
  readonly environmentId: string;
  readonly message: CanvasCommentMessage;
}) {
  const gt = useGT();
  const { message } = props;
  const chatTitle = useChatTitle(
    props.environmentId,
    message.author.kind === "agent" ? message.author.threadId : null,
  );
  const author =
    message.author.kind === "user"
      ? gt({ context: "author of a design comment written by the user" })`You`
      : (chatTitle ?? gt({ context: "author of a design comment written by an agent" })`Agent`);
  const onLayout = useMatterRowTextEdge();
  return (
    <View accessible style={styles.message} onLayout={onLayout}>
      <View style={styles.messageHead}>
        <MText variant="subheadline" weight="600" numberOfLines={1} style={styles.author}>
          {author}
        </MText>
        <MText variant="footnote" color="secondaryLabel">
          {relativeTime(message.createdAt)}
        </MText>
      </View>
      <MText selectable>{message.text}</MText>
    </View>
  );
}

const styles = StyleSheet.create({
  center: {
    flex: 1,
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: MatterColors.groupedBackground,
  },
  message: { paddingHorizontal: 16, paddingVertical: 11, gap: 3 },
  messageHead: { flexDirection: "row", alignItems: "baseline", gap: 8 },
  author: { flexShrink: 1 },
  inputRow: { paddingHorizontal: 16, paddingVertical: 8 },
  input: { fontSize: 17, lineHeight: 22, color: MatterColors.label, paddingTop: 4 },
});
