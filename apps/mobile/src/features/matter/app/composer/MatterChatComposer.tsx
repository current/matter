import type { EnvironmentId, ThreadId } from "@t3tools/contracts";
import { useRef } from "react";

import type { ComposerEditorHandle } from "../../../../components/ComposerEditor";
import { NewTaskFlowProvider } from "../../../threads/new-task-flow-provider";
import { useMatterComposerPrediction } from "../../predictions/useMatterComposerPrediction";
import { ComposerCard } from "./ComposerCard";
import type { ComposerThreadRef } from "./composerSource";
import { useComposerController } from "./useComposerController";
import { MATTER_HOME_DRAFT_FLOW_KEY, useDraftComposerSource } from "./useDraftComposerSource";
import { useThreadComposerSource } from "./useThreadComposerSource";

export type { ComposerThreadRef } from "./composerSource";

export interface MatterChatComposerProps {
  /** The thread's machine; on Home, the machine to start on (the project picker may change it). */
  readonly environmentId: EnvironmentId | null;
  /** Absent on Home: the first send creates the thread. */
  readonly threadId?: ThreadId | null;
  /** The reader can't write to this thread: a read-only connection or a guest. */
  readonly readOnly: boolean;
  /** A question or a handoff takes the composer's place; it stays mounted, keeping its draft. */
  readonly hidden: boolean;
  /** A send is about to close the keyboard; `onSent` follows once the server takes it. */
  readonly onSendStart: () => void;
  /** The server took a message: the thread it went to, which on Home is the new one. */
  readonly onSent: (closingKeyboard: boolean, thread: ComposerThreadRef) => void;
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
  const { source, thread } = props.loaded;
  const controller = useComposerController({
    source,
    thread,
    hidden: props.hidden,
    editorRef,
    onSendStart: props.onSendStart,
    onSent: props.onSent,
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
    <ComposerCard
      controller={controller}
      editorRef={editorRef}
      readOnly={props.readOnly}
      hidden={props.hidden}
      prediction={prediction}
      replyKey={thread.threadKey}
    />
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
    onSendStart: props.onSendStart,
    onSent: props.onSent,
  });
  return (
    <ComposerCard
      controller={controller}
      editorRef={editorRef}
      readOnly={false}
      hidden={props.hidden}
      prediction={null}
      replyKey={null}
    />
  );
}
