import type { ChatScrollState } from "@t3tools/client-runtime/matter/chat-scroll";
import type { EnvironmentId, ThreadId } from "@t3tools/contracts/baseSchemas";
import { isMatterBotFamilyThread } from "@t3tools/contracts/orchestrationV2";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { StyleSheet, View } from "react-native";
import Animated, { runOnJS, runOnUI, useAnimatedStyle } from "react-native-reanimated";

import type { ComposerEditorHandle } from "../../../../components/ComposerEditor";
import { NewTaskFlowProvider } from "../../../threads/new-task-flow-provider";
import { afterCommitMount } from "../chat/ChatMotionHeight";
import { useMatterComposerPrediction } from "../../predictions/useMatterComposerPrediction";
import { VoiceChatStage } from "../voice/VoiceChatStage";
import { useVoiceModeInChat } from "../voice/voiceModeStore";
import { PlainGlassContext } from "../ui/GlassSurface";
import { ComposerCard } from "./ComposerCard";
import { makeOneRowBox, oneRowDown, type OneRowBox } from "./oneRowBox";
import { DraftContextLine } from "./DraftContextLine";
import { clearComposerFocusHandoff, isComposerFocusHandedOff } from "./composerFocusHandoff";
import { releaseKeyboard } from "./keyboardHold";
import { registerNewChatField } from "./newChatFocus";
import type { ComposerThreadRef } from "./composerSource";
import { useComposerController } from "./useComposerController";
import { MATTER_HOME_DRAFT_FLOW_KEY } from "./carriedDrafts";
import { useDraftComposerSource } from "./useDraftComposerSource";
import { useThreadComposerSource } from "./useThreadComposerSource";

export type { ComposerThreadRef } from "./composerSource";

export interface MatterChatComposerProps {
  readonly paneKey?: string;
  /** The thread's machine; on Home, the machine to start on (the project picker may change it). */
  readonly environmentId: EnvironmentId | null;
  /** Absent on Home: the first send creates the thread. */
  readonly threadId?: ThreadId | null;
  /** The reader can't write to this thread: a read-only connection or a guest. */
  readonly readOnly: boolean;
  /** A question or a handoff takes the composer's place; it stays mounted, keeping its draft. */
  readonly hidden: boolean;
  /** The card fills its parent's height, a pad the field sits at the top of (the tabletop deck). */
  readonly grow?: boolean;
  /** The chat's jump button, which Voice Mode draws on its own stage while it runs here. */
  readonly jump?: { readonly pill: ChatScrollState["pill"]; readonly onPress: () => void };
  /** The box in one row, for a dock that moves with its top. */
  readonly box?: OneRowBox;
  /** Home's card alone, without the line over it: the height a chat's dock opens with. */
  readonly onCardLayout?: (height: number) => void;
  /** The message is on its way: the thread it went to, which on Home is the new one. */
  readonly onSent?: (thread: ComposerThreadRef) => void;
}

/** The new interface's composer, for a thread's chat or, without a thread, Home's new chat. */
export function MatterChatComposer(props: MatterChatComposerProps) {
  if (props.environmentId !== null && props.threadId) {
    return (
      <ThreadComposerHost
        {...props}
        environmentId={props.environmentId}
        threadId={props.threadId}
      />
    );
  }
  return (
    <NewTaskFlowProvider active flowKey={MATTER_HOME_DRAFT_FLOW_KEY}>
      <DraftComposerHost {...props} />
    </NewTaskFlowProvider>
  );
}

function ThreadComposerHost(
  props: MatterChatComposerProps & {
    readonly environmentId: EnvironmentId;
    readonly threadId: ThreadId;
  },
) {
  const loaded = useThreadComposerSource({
    paneKey: props.paneKey,
    environmentId: props.environmentId,
    threadId: props.threadId,
    readOnly: props.readOnly,
  });
  if (loaded === null) return null;
  return <ThreadComposerBody {...props} loaded={loaded} />;
}

function ThreadComposerBody(
  props: MatterChatComposerProps & {
    readonly environmentId: EnvironmentId;
    readonly loaded: NonNullable<ReturnType<typeof useThreadComposerSource>>;
  },
) {
  const editorRef = useRef<ComposerEditorHandle | null>(null);
  const voice = useVoiceModeInChat(String(props.environmentId), String(props.threadId));
  const [ownBox] = useState(makeOneRowBox);
  const { source, thread } = props.loaded;
  const { threadKey } = thread;
  // The field takes the keyboard Home's send left up as it joins the window. A focus command
  // can land before that, and UIKit then resigns Home's field with nothing to take over.
  const [autoFocus, setAutoFocus] = useState(() => isComposerFocusHandedOff(threadKey));
  // The field shown again after a question is a new one, and must not take the keyboard.
  if (autoFocus && props.hidden) setAutoFocus(false);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- one handoff per send, settled once UIKit has mounted the field (Home holds the keyboard until then)
  useLayoutEffect(() => {
    afterCommitMount(() =>
      runOnUI(() => {
        "worklet";
        requestAnimationFrame(() => runOnJS(clearComposerFocusHandoff)(threadKey));
      })(),
    );
  }, [threadKey]);
  const { hidden } = props;
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- puts the keyboard away when the chat opens on a question, whose field will not take it
  useLayoutEffect(() => {
    if (hidden) releaseKeyboard(threadKey);
  }, [hidden, threadKey]);
  const controller = useComposerController({
    source,
    thread,
    hidden: props.hidden,
    editorRef,
    onSent: props.onSent ?? (() => undefined),
  });
  const prediction = useMatterComposerPrediction({
    props: {
      isDraft: false,
      hidden: props.hidden,
      canOperateThread: thread.canOperate,
      activeThreadBusy: thread.busy,
      redirectsApproval: thread.redirectsApproval,
      queuedEdit:
        thread.queuedEdit === null
          ? null
          : {
              edit: thread.queuedEdit.edit,
              saving: thread.queuedEdit.saving,
              onRemoveExistingAttachment: thread.queuedEdit.removeAttachment,
            },
      sendBlockedReason: source.sendBlockedReason,
      environmentId: props.environmentId,
      selectedThread: thread.shell,
      serverConfig: source.serverConfig,
      onChangeDraftMessage: controller.onChangeDraftMessage,
    },
    draftKey: controller.draftKey ?? thread.threadKey,
    locked: controller.locked,
    voiceInputActive: controller.voice.controller.state.phase !== "idle",
    editorRef,
    onSelectionChange: controller.composerMenu.onSelectionChange,
  });
  return (
    <>
      {props.hidden ? null : (
        <VoiceChatStage
          environmentId={String(props.environmentId)}
          threadId={String(props.threadId)}
          pad={props.grow === true}
          pill={props.jump?.pill ?? null}
          onJumpToLatest={props.jump?.onPress ?? (() => undefined)}
        />
      )}
      <ComposerCard
        controller={controller}
        editorRef={editorRef}
        readOnly={props.readOnly}
        hidden={props.hidden}
        prediction={prediction}
        replyKey={thread.threadKey}
        autoFocus={autoFocus}
        grow={props.grow === true}
        box={props.box ?? ownBox}
        voice={voice}
        variant={isMatterBotFamilyThread(thread.shell) ? "bot-pill" : "default"}
      />
    </>
  );
}

function DraftComposerHost(props: MatterChatComposerProps) {
  const editorRef = useRef<ComposerEditorHandle | null>(null);
  const source = useDraftComposerSource({ environmentId: props.environmentId });
  const controller = useComposerController({
    source,
    thread: null,
    hidden: props.hidden,
    editorRef,
    onSent: props.onSent ?? (() => undefined),
  });
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- New Chat, asked for outside this tree, brings the native keyboard up once this field is in the window
  useEffect(
    () =>
      registerNewChatField(() =>
        // A page just chosen joins the window a frame after its commit, and UIKit gives the
        // keyboard only to a field in it.
        afterCommitMount(() => requestAnimationFrame(() => void editorRef.current?.focus())),
      ),
    [],
  );
  const [ownBox] = useState(makeOneRowBox);
  const box = props.box ?? ownBox;
  const onBox = useAnimatedStyle(() => ({ transform: [{ translateY: oneRowDown(box) }] }));
  return (
    <PlainGlassContext value={false}>
      <Animated.View pointerEvents="box-none" style={[styles.line, onBox]}>
        <DraftContextLine controller={controller} />
      </Animated.View>
      <View
        pointerEvents="box-none"
        style={props.grow ? styles.grow : undefined}
        onLayout={(event) => props.onCardLayout?.(event.nativeEvent.layout.height)}
      >
        <ComposerCard
          controller={controller}
          editorRef={editorRef}
          readOnly={false}
          hidden={props.hidden}
          prediction={null}
          replyKey={null}
          autoFocus={false}
          grow={props.grow === true}
          box={box}
        />
      </View>
    </PlainGlassContext>
  );
}

const styles = StyleSheet.create({
  grow: { flexGrow: 1 },
  // Over the room the card leaves as it closes to one row.
  line: { zIndex: 1 },
});
