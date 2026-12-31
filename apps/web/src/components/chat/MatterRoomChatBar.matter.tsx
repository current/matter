import type { ScopedThreadRef } from "@t3tools/contracts/environment";
import { Link } from "@tanstack/react-router";
import { T } from "gt-react";
import { ArrowUpLeftIcon, UsersIcon } from "lucide-react";

import { Button } from "../ui/button";
import { ComposerBanner } from "./ComposerBanner";
import { CollapsedComposerStopAction } from "./ComposerPrimaryActions";
import { composerMainSurfaceClassName } from "./ComposerSurface";
import { MatterQuestionsCard } from "./MatterQuestionsCard.matter";
import { ReadOnlyComposerBar, ReadOnlyComposerLead } from "./ReadOnlyComposerBar";
import {
  usePendingUserInputDraft,
  type usePendingThreadRequests,
} from "./usePendingThreadRequests";

export function MatterRoomChatBar({
  threadRef,
  roomId,
  requests,
  canOperate,
  canInterrupt,
  runId,
  onInterrupt,
  cwd,
}: {
  threadRef: ScopedThreadRef;
  roomId: string | null;
  requests: ReturnType<typeof usePendingThreadRequests>;
  canOperate: boolean;
  canInterrupt: boolean;
  runId: string | null;
  onInterrupt: () => void;
  cwd: string | undefined;
}) {
  const { activePendingUserInput: prompt } = requests;
  const { activePendingDraftAnswers, activePendingQuestionIndex } = usePendingUserInputDraft({
    environmentId: threadRef.environmentId,
    activeThreadId: threadRef.threadId,
    activePendingUserInput: prompt,
    supportsQuestionAttachments: false,
  });
  return (
    <>
      {prompt && roomId ? (
        <ComposerBanner.Attachment>
          <ComposerBanner.Root variant="info">
            <MatterQuestionsCard
              key={prompt.requestId}
              prompt={prompt}
              cwd={cwd}
              threadRef={threadRef}
              disabled={!canOperate}
              isResponding={requests.activePendingIsResponding}
              answers={activePendingDraftAnswers}
              questionIndex={activePendingQuestionIndex}
              onToggleOption={requests.onSelectActivePendingUserInputOption}
              onChangeCustomAnswer={requests.onChangeActivePendingUserInputCustomAnswer}
              onAdvance={requests.onAdvanceActivePendingUserInputStable}
              onPrevious={requests.onPreviousActivePendingUserInputQuestion}
              onDismiss={requests.onDismissUserInput}
            />
          </ComposerBanner.Root>
        </ComposerBanner.Attachment>
      ) : null}
      <div data-chat-composer-main-surface="true" className={composerMainSurfaceClassName()}>
        <ReadOnlyComposerBar
          actions={
            <>
              {roomId ? (
                <Button
                  size="sm"
                  variant="ghost"
                  render={
                    <Link
                      to="/bots/matter/rooms/$roomId"
                      params={{ roomId }}
                      search={{ environmentId: threadRef.environmentId }}
                    />
                  }
                >
                  <ArrowUpLeftIcon />
                  <T>Back to discussion</T>
                </Button>
              ) : null}
              <CollapsedComposerStopAction
                canOperateThread={canOperate}
                canInterrupt={canInterrupt}
                runId={runId}
                hasSendableContent={false}
                isEditingQueuedMessage={false}
                onInterrupt={onInterrupt}
              >
                {null}
              </CollapsedComposerStopAction>
            </>
          }
        >
          <ReadOnlyComposerLead>
            <UsersIcon aria-hidden className="size-4 shrink-0 text-muted-foreground" />
            <span className="min-w-0 truncate font-medium text-foreground">
              <T>Room reply</T>
            </span>
          </ReadOnlyComposerLead>
        </ReadOnlyComposerBar>
      </div>
    </>
  );
}
