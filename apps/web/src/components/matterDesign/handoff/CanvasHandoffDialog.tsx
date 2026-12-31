import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import { createResendIds } from "@t3tools/client-runtime/matter/resend-ids";
import { squashAtomCommandFailure } from "@t3tools/client-runtime/state/runtime";
import type { EnvironmentId, ProjectId, ThreadId } from "@t3tools/contracts/baseSchemas";
import type { ScopedThreadRef } from "@t3tools/contracts/environment";
import { designWorkTokenDeclarations } from "@t3tools/shared/matterDesign/designCanvasTokens";
import { resolveProjectSettings } from "@t3tools/shared/projectSettings";
import { useNavigate } from "@tanstack/react-router";
import { useGT } from "gt-react";
import { CodeIcon } from "lucide-react";
import { useEffect, useId, useState } from "react";
import { matterErrorText } from "../../../addons/matterErrorText";

import { useEnvironmentSettings } from "~/hooks/useSettings";
import { cn, randomUUID } from "~/lib/utils";
import { useProjects, useQuietThreadShells } from "~/state/entities";
import { useEnvironmentProviders } from "~/state/environments";
import { threadEnvironment } from "~/state/threads";
import { useOrchestrationCommand } from "~/state/use-orchestration-command";
import { buildThreadRouteParams } from "~/threadRoutes";
import { modelLabel, resolveTaskAgentChoice, taskModelSelection } from "../../tasks/taskAgent";
import { taskThreadDone, useStartTaskThread } from "../../tasks/useStartTaskThread";
import { Button } from "../../ui/button";
import {
  Dialog,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogPanel,
  DialogPopup,
  DialogTitle,
} from "../../ui/dialog";
import { Radio, RadioGroup } from "../../ui/radio-group";
import { Select, SelectItem, SelectPopup, SelectTrigger, SelectValue } from "../../ui/select";
import { Spinner } from "../../ui/spinner";
import { toastManager } from "../../ui/toast";
import { useCanvasPreviewContext } from "../canvasAssets";
import { CanvasFrameStrip } from "../CanvasFrameStrip";
import { useCanvasCache } from "../canvasWorkCache";
import { useCanvasEditor, type CanvasEditorApi } from "../editor/CanvasEditorContext";
import { layerLabel } from "../editor/canvasSelection";
import type { InspectorModel } from "../inspector/useInspectorModel";
import { InspectorSection } from "../inspector/InspectorControls";
import { canvasHandoffImage } from "./canvasHandoffImage";
import {
  canvasHandoffTarget,
  openCanvasHandoff,
  useCanvasHandoffStore,
  type CanvasHandoffTarget,
} from "./canvasHandoffStore";

type Destination = "new" | "linked";

const handoffs = createResendIds(randomUUID);

const OPTION_CLASS_NAME =
  "flex items-start gap-3 rounded-lg border border-border px-3 py-2.5 transition-colors has-data-checked:border-foreground/40 has-data-checked:bg-accent";

function targetName(editor: CanvasEditorApi, target: CanvasHandoffTarget) {
  const { item } = target;
  if (item.kind === "frame") return editor.frame(item.frameId)?.title ?? "";
  const index = editor.layers(item.frameId);
  return index ? layerLabel(index, item.layerId) : "";
}

/**
 * Mounted once per editor: offers its selection to the command palette and shows the
 * "Build in code" dialog for requests on its page.
 */
export function CanvasHandoffHost() {
  const editor = useCanvasEditor();
  const { environmentId } = useCanvasCache();
  const target = canvasHandoffTarget(editor);
  const workId = target?.workId;
  const pageId = target?.pageId;
  const frameId = target?.item.frameId;
  const layerId = target?.item.kind === "layer" ? target.item.layerId : undefined;
  const [open, setOpen] = useState<CanvasHandoffTarget | null>(null);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- tells the command palette, outside the editor, what this editor can hand off.
  useEffect(() => {
    if (!workId || !pageId || !frameId) return;
    const offered: CanvasHandoffTarget = {
      workId,
      pageId,
      item: layerId ? { kind: "layer", frameId, layerId } : { kind: "frame", frameId },
    };
    const store = useCanvasHandoffStore.getState();
    store.setAvailable(offered);
    return () => {
      if (useCanvasHandoffStore.getState().available === offered) store.setAvailable(null);
    };
  }, [workId, pageId, frameId, layerId]);
  const shownWorkId = editor.work.id;
  const shownPageId = editor.page.id;
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- listens for requests made outside the editor (menu, palette); the first editor showing the page claims each.
  useEffect(
    () =>
      useCanvasHandoffStore.subscribe(({ request }) => {
        if (!request || request.workId !== shownWorkId || request.pageId !== shownPageId) return;
        if (useCanvasHandoffStore.getState().claim(request.nonce)) setOpen(request);
      }),
    [shownWorkId, shownPageId],
  );
  if (environmentId === null) return null;
  return (
    <Dialog open={open !== null} onOpenChange={(next) => (next ? undefined : setOpen(null))}>
      <DialogPopup className="max-w-md">
        {open ? (
          <CanvasHandoffForm
            editor={editor}
            environmentId={environmentId}
            target={open}
            onClose={() => setOpen(null)}
          />
        ) : null}
      </DialogPopup>
    </Dialog>
  );
}

function CanvasHandoffForm({
  editor,
  environmentId,
  target,
  onClose,
}: {
  editor: CanvasEditorApi;
  environmentId: EnvironmentId;
  target: CanvasHandoffTarget;
  onClose: () => void;
}) {
  const gt = useGT();
  const navigate = useNavigate();
  const { api } = useCanvasCache();
  const work = editor.work;
  const name = targetName(editor, target);
  const frame = editor.frame(target.item.frameId);
  const previewContext = useCanvasPreviewContext(
    work.id,
    work.assets,
    designWorkTokenDeclarations(work),
  );
  const projects = useProjects();
  const project =
    work.projectId === null
      ? null
      : (projects.find(
          (candidate) =>
            candidate.environmentId === environmentId && candidate.id === work.projectId,
        ) ?? null);
  const shells = useQuietThreadShells();
  const chats = work.chats
    .toSorted((a, b) => b.usedAt.localeCompare(a.usedAt))
    .flatMap((chat) => {
      const shell = shells.find(
        (candidate) => candidate.environmentId === environmentId && candidate.id === chat.threadId,
      );
      return shell ? [shell] : [];
    });
  const providers = useEnvironmentProviders().get(environmentId) ?? [];
  const settings = useEnvironmentSettings(environmentId);
  const projectSettings = resolveProjectSettings(
    settings,
    (project?.id ?? null) as ProjectId | null,
  ).settings;
  const choice = resolveTaskAgentChoice({
    providers,
    providerInstanceId: null,
    model: null,
    effort: null,
    defaultSelection: projectSettings.defaultModelSelection,
  });
  const startTaskThread = useStartTaskThread();
  const startThreadTurn = useOrchestrationCommand(threadEnvironment.startTurn, {
    reportFailure: false,
  });
  const [destination, setDestination] = useState<Destination>(project ? "new" : "linked");
  const [chatId, setChatId] = useState<ThreadId | null>(null);
  const chat = chats.find((shell) => shell.id === chatId) ?? chats[0] ?? null;
  const [busy, setBusy] = useState(false);
  const radioId = useId();

  const newReason = !project
    ? gt`This design is not linked to a project.`
    : !choice
      ? gt`No agent is ready. Sign in to a provider first.`
      : null;
  const canStart = !busy && (destination === "new" ? newReason === null : chat !== null);

  /** Renders the screenshot, builds the prompt and sends it; the new or linked thread's ref. */
  const handOff = async (): Promise<ScopedThreadRef> => {
    const { item } = target;
    const image = await canvasHandoffImage(editor, item, name).catch(() => null);
    const prompt = await api.handoffPrompt({
      workId: work.id,
      pageId: target.pageId,
      frameId: item.frameId,
      ...(item.kind === "layer" ? { layerId: item.layerId } : {}),
      screenshotAttached: image !== null,
    });
    const attachments = image ? [image] : [];
    if (destination === "new" && project && choice) {
      const startKey = `design:${environmentId}:${project.id}:${prompt.text}`;
      const ref = await startTaskThread({
        startKey,
        project,
        title: prompt.title,
        prompt: prompt.text,
        modelSelection: taskModelSelection(choice),
        runtimeMode: projectSettings.defaultRuntimeMode,
        interactionMode: "default",
        workspaceMode: "worktree",
        attachments,
      });
      taskThreadDone(startKey);
      return ref;
    }
    if (!chat) throw new Error(gt`Pick a linked chat.`);
    const handoff = `${environmentId}:${chat.id}:${prompt.text}`;
    const { commandId, messageId } = handoffs.take(handoff);
    const result = await startThreadTurn({
      environmentId,
      input: {
        commandId,
        threadId: chat.id,
        message: { messageId, role: "user", text: prompt.text, attachments },
        runtimeMode: chat.runtimeMode,
        interactionMode: chat.interactionMode,
        // A chat mid-turn finishes it first; the build follows.
        dispatchMode: "queue",
        createdAt: new Date().toISOString(),
      },
    });
    handoffs.settle(handoff, result);
    if (result._tag === "Failure") throw squashAtomCommandFailure(result);
    return scopeThreadRef(environmentId, chat.id);
  };

  const start = async () => {
    if (!canStart) return;
    setBusy(true);
    const outcome = await handOff().then(
      (ref) => ({ ref, error: null }),
      (error: unknown) => ({ ref: null, error }),
    );
    setBusy(false);
    if (outcome.ref === null) {
      toastManager.add({
        type: "error",
        title: gt`Could not hand off the design`,
        description: matterErrorText(outcome.error),
      });
      return;
    }
    onClose();
    void navigate({ to: "/$environmentId/$threadId", params: buildThreadRouteParams(outcome.ref) });
  };

  return (
    <>
      <DialogHeader>
        <DialogTitle>{gt`Build in code`}</DialogTitle>
        <DialogDescription>
          {gt`A coding agent gets ${{ name }} with its code, design tokens and a screenshot, and builds it with the project's own components.`}
        </DialogDescription>
      </DialogHeader>
      <DialogPanel>
        {frame ? (
          <CanvasFrameStrip frames={[frame]} context={previewContext} className="rounded-lg" />
        ) : null}
        <RadioGroup
          value={destination}
          onValueChange={(value) => setDestination(value as Destination)}
          aria-label={gt`Where to build it`}
        >
          <label className={cn(OPTION_CLASS_NAME, "has-data-disabled:opacity-64")}>
            <Radio
              value="new"
              disabled={newReason !== null}
              aria-labelledby={`${radioId}-new`}
              aria-describedby={`${radioId}-new-detail`}
              className="mt-0.5"
            />
            <span className="flex min-w-0 flex-col gap-0.5">
              <span id={`${radioId}-new`} className="text-sm font-medium text-foreground">
                {gt`New worktree thread`}
              </span>
              <span id={`${radioId}-new-detail`} className="text-xs text-muted-foreground">
                {newReason ??
                  gt`In ${{ project: project?.title ?? "" }}, with ${{ model: choice ? modelLabel(choice.model) : "" }}.`}
              </span>
            </span>
          </label>
          {chats.length > 0 ? (
            <label className={OPTION_CLASS_NAME}>
              <Radio value="linked" aria-labelledby={`${radioId}-linked`} className="mt-0.5" />
              <span
                className={cn(
                  "flex min-w-0 flex-1 flex-col",
                  chats.length === 1 ? "gap-0.5" : "gap-1.5",
                )}
              >
                <span id={`${radioId}-linked`} className="text-sm font-medium text-foreground">
                  {gt`Linked chat`}
                </span>
                {chats.length === 1 ? (
                  <span className="truncate text-xs text-muted-foreground">{chats[0]!.title}</span>
                ) : (
                  <Select
                    value={chat?.id ?? null}
                    onValueChange={(value) => {
                      setChatId(value as ThreadId);
                      setDestination("linked");
                    }}
                    items={chats.map((shell) => ({ value: shell.id, label: shell.title }))}
                  >
                    <SelectTrigger size="sm" aria-label={gt`Linked chat`}>
                      <SelectValue />
                    </SelectTrigger>
                    <SelectPopup alignItemWithTrigger={false}>
                      {chats.map((shell) => (
                        <SelectItem key={shell.id} value={shell.id}>
                          {shell.title}
                        </SelectItem>
                      ))}
                    </SelectPopup>
                  </Select>
                )}
              </span>
            </label>
          ) : null}
        </RadioGroup>
      </DialogPanel>
      <DialogFooter>
        <Button variant="outline" size="sm" disabled={busy} onClick={onClose}>
          {gt`Cancel`}
        </Button>
        <Button size="sm" disabled={!canStart} onClick={() => void start()}>
          {busy ? <Spinner className="size-3.5" /> : null}
          {gt({ context: "verb, starts the coding agent" })`Start`}
        </Button>
      </DialogFooter>
    </>
  );
}

/** The inspector's "Build in code" row, for one frame or element layer. */
export function CanvasHandoffSection({ model }: { model: InspectorModel }) {
  const gt = useGT();
  const target = canvasHandoffTarget(model.editor);
  if (!target) return null;
  return (
    <InspectorSection title={gt`Build in code`}>
      <Button
        size="xs"
        variant="secondary"
        className="w-full"
        onClick={() => openCanvasHandoff(target)}
      >
        <CodeIcon aria-hidden />
        <span className="truncate">{gt`Hand to a coding agent…`}</span>
      </Button>
    </InspectorSection>
  );
}
