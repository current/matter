import { squashAtomCommandFailure } from "@t3tools/client-runtime/state/runtime";
import { AuthOrchestrationReadScope } from "@t3tools/contracts/auth";
import type { ProjectId } from "@t3tools/contracts/baseSchemas";
import type { ScopedThreadRef } from "@t3tools/contracts/environment";
import { EnvironmentRequestInvalidError } from "@t3tools/contracts/environmentHttp";
import { botConversationMarkdown } from "@t3tools/shared/matterBotTranscript";
import * as Schema from "effect/Schema";
import { T, useGT } from "gt-react";
import { FileOutputIcon } from "lucide-react";
import { useEffect, useEffectEvent, useLayoutEffect, useRef, useState } from "react";

import { writeTextToClipboard } from "../../../hooks/useCopyToClipboard";
import { appAtomRegistry } from "../../../rpc/atomRegistry";
import { readThreadShell } from "../../../state/entities";
import { orchestrationEnvironment } from "../../../state/orchestration";
import {
  environmentSession,
  readPreparedConnection,
  sessionHasScope,
  useEnvironmentSessionId,
} from "../../../state/session";
import { environmentShell, useEnvironmentShellStatus } from "../../../state/shell";
import { useAtomCommand } from "../../../state/use-atom-command";
import { downloadBlob } from "../../matterDesign/lib/downloadBlob";
import { Button } from "../../ui/button";
import { Dialog, DialogHeader, DialogPanel, DialogPopup, DialogTitle } from "../../ui/dialog";
import { Spinner } from "../../ui/spinner";
import { toastManager } from "../../ui/toast";
import { botChatBelongsTo } from "./matterBotTopics.logic";

const isInvalidRequest = Schema.is(EnvironmentRequestInvalidError);

interface TranscriptProps {
  main: ScopedThreadRef;
  thread: ScopedThreadRef;
  projectId: ProjectId;
  title: string;
  onDone: () => void;
  /** Starts loading the transcript immediately on mount (used inside Export Chat dialog). */
  autoPrepare?: boolean;
}

export function MatterBotExportDialog({
  open,
  onOpenChange,
  main,
  thread,
  projectId,
  title,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  main: ScopedThreadRef;
  thread: ScopedThreadRef;
  projectId: ProjectId;
  title: string;
}) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogPopup className="max-w-md">
        <DialogHeader>
          <DialogTitle>
            <T>Export chat</T>
          </DialogTitle>
        </DialogHeader>
        <DialogPanel>
          {open ? (
            <MatterBotTranscript
              main={main}
              thread={thread}
              projectId={projectId}
              title={title}
              autoPrepare
              onDone={() => onOpenChange(false)}
            />
          ) : null}
        </DialogPanel>
      </DialogPopup>
    </Dialog>
  );
}

export function MatterBotTranscript(props: TranscriptProps) {
  const { main, projectId, thread } = props;
  const sessionId = useEnvironmentSessionId(main.environmentId);
  const live = useEnvironmentShellStatus(main.environmentId) === "live";
  if (!sessionId || !live || thread.environmentId !== main.environmentId) return null;
  const key = JSON.stringify([
    main.environmentId,
    sessionId,
    main.threadId,
    projectId,
    thread.threadId,
  ]);
  return <TranscriptExport key={key} {...props} sessionId={sessionId} />;
}

function TranscriptExport({
  main,
  thread,
  projectId,
  sessionId,
  title,
  onDone,
  autoPrepare = false,
}: TranscriptProps & { sessionId: string }) {
  const gt = useGT();
  const { environmentId, threadId } = thread;
  const load = useAtomCommand(orchestrationEnvironment.threadTranscript, {
    reportFailure: false,
    reportDefect: false,
  });
  const request = useRef<AbortController | null>(null);
  const [file, setFile] = useState<ReturnType<typeof botConversationMarkdown>>(null);
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState<"loading" | "copying" | null>(
    autoPrepare ? "loading" : null,
  );

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- closing Chats or changing the export target retires its private read
  useLayoutEffect(() => () => request.current?.abort(), []);

  const allowed = () => {
    const session = appAtomRegistry.get(environmentSession.sessionStateAtom(environmentId));
    const root = readThreadShell(main);
    const current = readThreadShell(thread);
    return (
      session._tag === "Success" &&
      session.value.sessionId === sessionId &&
      sessionHasScope(session, AuthOrchestrationReadScope) &&
      readPreparedConnection(environmentId)?.environmentId === environmentId &&
      appAtomRegistry.get(environmentShell.statusAtom(environmentId)) === "live" &&
      root &&
      root.id === main.threadId &&
      botChatBelongsTo(root, main, projectId) &&
      current &&
      current.id === threadId &&
      botChatBelongsTo(current, main, projectId)
    );
  };
  const cancel = () => {
    request.current?.abort();
    request.current = null;
    setPending(null);
    setError(null);
    setFile(null);
    if (autoPrepare) onDone();
  };
  const fetchTranscript = async () => {
    if (!allowed()) {
      setPending(null);
      return;
    }
    const controller = new AbortController();
    request.current = controller;
    const result = await load(
      { environmentId, input: { threadId } },
      { signal: controller.signal },
    );
    if (controller.signal.aborted) return;
    setPending(null);
    if (!allowed()) return cancel();
    if (result._tag === "Failure") {
      const reason = squashAtomCommandFailure(result);
      setError(
        isInvalidRequest(reason) && reason.reason === "thread_transcript_too_large"
          ? gt`This chat is too large to export.`
          : gt`Could not load this chat. Check the connection and try again.`,
      );
      return;
    }
    try {
      const markdown = botConversationMarkdown(threadId, result.value, {
        you: gt`You`,
        bot: gt`Bot`,
        files: gt`Attachments`,
      });
      if (markdown) setFile(markdown);
      else setError(gt`No saved messages are available to export.`);
    } catch {
      setError(gt`Could not prepare this chat for export.`);
    }
  };
  const prepare = async () => {
    if (pending || !allowed()) return;
    setPending("loading");
    setError(null);
    await fetchTranscript();
  };

  const download = () => {
    if (!file || pending) return;
    if (!allowed()) return cancel();
    try {
      downloadBlob(
        new Blob([file.content], { type: "text/markdown;charset=utf-8" }),
        file.filename,
      );
      onDone();
    } catch {
      setError(gt`Could not download this chat. Try copying it instead.`);
    }
  };
  const copy = async () => {
    if (!file || pending) return;
    if (!allowed()) return cancel();
    setPending("copying");
    setError(null);
    const copied = await writeTextToClipboard(file.content).catch(() => false);
    if (request.current?.signal.aborted) return;
    if (!allowed()) return cancel();
    setPending(null);
    if (copied) {
      toastManager.add({ type: "success", title: gt`Chat copied as Markdown` });
      onDone();
    } else {
      setError(gt`Could not copy this chat. Try downloading it instead.`);
    }
  };

  const startAutoPrepare = useEffectEvent(() => {
    void Promise.resolve().then(fetchTranscript);
  });
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- loads the transcript once when launched inside the Export chat dialog
  useEffect(() => {
    if (autoPrepare) startAutoPrepare();
  }, [autoPrepare]);

  if (!pending && !file && !error)
    return (
      <div className="flex border-t pt-2">
        <Button size="xs" variant="ghost" onClick={() => void prepare()}>
          <FileOutputIcon />
          <T>Export current chat…</T>
        </Button>
      </div>
    );

  return (
    <div className={autoPrepare ? "flex flex-col gap-3" : "flex flex-col gap-2 border-t pt-2"}>
      <div className="flex items-center justify-between gap-2">
        <span className="line-clamp-2 min-w-0 text-xs font-medium wrap-anywhere">
          {gt`Export “${{ title }}”?`}
        </span>
        <Button
          autoFocus
          size="xs"
          variant="ghost"
          disabled={pending === "copying"}
          onClick={cancel}
        >
          <T>Cancel</T>
        </Button>
      </div>
      {pending === "loading" && (
        <div role="status" className="flex items-center gap-2 text-xs text-muted-foreground">
          <Spinner />
          <T>Preparing Markdown…</T>
        </div>
      )}
      {error && (
        <p role="alert" className="text-xs text-destructive-foreground">
          {error}
        </p>
      )}
      {file ? (
        <>
          <p className="text-xs text-muted-foreground">
            <T>
              Only your saved messages, bot replies and attachment names are included. Files and
              tool traces are excluded. Check for private details before sharing.
            </T>
          </p>
          <div className="flex flex-wrap justify-end gap-2">
            <Button size="xs" variant="outline" disabled={!!pending} onClick={() => void copy()}>
              {pending === "copying" && <Spinner />}
              <T>Copy Markdown</T>
            </Button>
            <Button size="xs" disabled={!!pending} onClick={download}>
              <T>Download Markdown</T>
            </Button>
          </div>
        </>
      ) : error ? (
        <div className="flex justify-end">
          <Button size="xs" variant="outline" onClick={() => void prepare()}>
            <T>Retry</T>
          </Button>
        </div>
      ) : null}
    </div>
  );
}
