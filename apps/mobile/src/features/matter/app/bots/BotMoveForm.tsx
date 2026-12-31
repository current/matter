import { usePreventRemove } from "@react-navigation/native";
import { canMoveBot, type TransferCheckpoint } from "@t3tools/client-runtime/matter/bot-transfer";
import { AuthAccessWriteScope } from "@t3tools/contracts/auth";
import type { ProjectId } from "@t3tools/contracts/baseSchemas";
import {
  MATTER_DESKTOP_FILE_BYTES,
  type MatterDesktopDocuments,
  type MatterDesktopFile,
} from "@t3tools/contracts/matterNativeBots";
import type { ModelSelection } from "@t3tools/contracts/modelSelection";
import { documentsLimit } from "@t3tools/shared/matterBotTransferDocuments";
import * as Equal from "effect/Equal";
import { useGT } from "gt-react-native";
import { useLayoutEffect, useRef, useState, type ReactNode } from "react";

import * as Dialog from "../../../../components/ui/Dialog";
import { isAppActive, subscribeAppState } from "../../../../lib/appState";
import { useStableCallback } from "../../../../lib/useStableCallback";
import { useEnvironmentServerConfig, useProjects } from "../../../../state/entities";
import { projectEnvironment } from "../../../../state/projects";
import { useEnvironmentQuery } from "../../../../state/query";
import { serverEnvironment } from "../../../../state/server";
import { useEnvironmentScope } from "../../../../state/session";
import { useAtomCommand } from "../../../../state/use-atom-command";
import { matterBotsActions, type MachineBot } from "../api/matterBots";
import { transferAdapters, verifyMoveHost } from "../api/matterBotTransfer";
import { useMatterNavigation } from "../navigation/matterRoutes";
import { MMenuRow } from "../settings/kit/MSettingsRows";
import { FieldRow } from "../settings/scheduled/ScheduledTaskFields";
import { successHaptic } from "../ui/haptics";
import { MRow, MSection, MSwitchRow } from "../ui/MList";
import { MGroupedScreen } from "../ui/MScreen";
import { MatterColors } from "../ui/tokens";
import {
  moveHosts,
  moveTasks,
  prepareMove,
  runMove,
  type MovePlan,
  type MoveProgress,
} from "./botMove";
import { MoveDocuments } from "./BotMoveDocuments";
import { hasMoveConnection, movePlacementChoices, type MoveConnection } from "./botMoveHost";
import { exclusiveMove } from "./botMoveRecovery";
import { MoveAction, MoveReview, moveError, moveProgress } from "./BotMoveReview";

type Draft = {
  projectId: ProjectId | null;
  model: ModelSelection | null;
  handle: string;
  history: boolean;
  docs: MatterDesktopDocuments | null;
  files: readonly MatterDesktopFile[];
};

type Result = { id: string } | { message: string; staged: boolean };

export function BotMoveForm({
  entry,
  source,
  label,
  target,
  destination,
  resume,
  change,
  reload,
  forget,
  onOpen,
}: {
  entry: MachineBot;
  source: MoveConnection;
  label: string;
  target: { label: string };
  destination: MoveConnection;
  resume: TransferCheckpoint | null;
  change: () => void;
  reload: () => void;
  forget: ReactNode;
  onOpen: (id: string) => void;
}) {
  const gt = useGT();
  const navigation = useMatterNavigation();
  const { bot } = entry;
  const [draft, showDraft] = useState<Draft>(() => ({
    projectId: resume?.projectId ?? null,
    model: resume?.selection ?? null,
    handle: resume?.handle ?? bot.handle,
    history: !!resume?.history,
    docs: null,
    files: [],
  }));
  const { docs } = draft;
  const [problem, setProblem] = useState<string | null>(null);
  const [loading, setLoading] = useState<"review" | "files" | null>(null);
  const [plan, setPlan] = useState<MovePlan | null>(null);
  const [progress, setProgress] = useState<MoveProgress | null>(null);
  const [result, setResult] = useState<Result | null>(null);
  const busy = !!loading || !!progress;
  const operation = useRef<AbortController | null>(null);
  const live = useRef(true);
  const draftNow = useRef(draft);
  const reviewed = useRef<MovePlan | null>(null);
  const config = useEnvironmentServerConfig(destination.id);
  const projects = useProjects();
  const placement = movePlacementChoices(destination.id, draft.projectId, config, projects);
  const project = placement.projects.find((p) => p.id === draft.projectId);
  const needProject = !!bot.projectId || !placement.allowScratch || draft.projectId !== null;
  const model = placement.models.find((m) => Equal.equals(m.selection, draft.model));
  const sourceAccess = useEnvironmentScope(source.id, AuthAccessWriteScope);
  const targetAccess = useEnvironmentScope(destination.id, AuthAccessWriteScope);
  const canReadFiles = sourceAccess && targetAccess && bot.grants.browser && bot.grants.desktopApps;
  const sourceTasks = useEnvironmentQuery(moveTasks(source.id));
  const targetTasks = useEnvironmentQuery(moveTasks(destination.id));
  const saveTask = useAtomCommand(serverEnvironment.upsertScheduledTask, {
    label: "bot move routine",
    reportFailure: false,
  });
  const openScratch = useAtomCommand(projectEnvironment.openScratch, { reportFailure: false });
  const filesRequired = !!(resume?.documents?.length || draft.files.length);
  const timeToWait =
    !canMoveBot(bot) ||
    sourceTasks.data?.tasks.some((t) => t.botId === bot.id && t.lastRunStatus === "running");
  const handle = draft.handle.trim();
  const validHandle = /^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(handle) && handle.length <= 64;
  const issue = timeToWait
    ? gt`Wait for the bot to finish its work and sign-ins.`
    : !validHandle
      ? gt`Use up to 64 lowercase letters, numbers or single hyphens.`
      : needProject && !project
        ? gt`Choose the matching project on the destination machine.`
        : !model
          ? gt`Choose an available model on the destination machine.`
          : filesRequired && !canReadFiles
            ? gt`Copying Documents requires permission to manage access on both machines.`
            : sourceTasks.error || targetTasks.error
              ? gt`Couldn’t load routines on both machines.`
              : !sourceTasks.successResult || !targetTasks.successResult
                ? gt`Checking routines…`
                : null;
  const current = useStableCallback(
    () =>
      live.current &&
      navigation.isFocused() &&
      isAppActive() &&
      hasMoveConnection(source) &&
      hasMoveConnection(destination),
  );
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- interrupt both transports immediately on background, dismissal or a change of session
  useLayoutEffect(() => {
    live.current = true;
    const abort = () => operation.current?.abort();
    const unsubscribe = subscribeAppState(() => {
      if (!isAppActive()) abort();
    });
    const blur = navigation.addListener("blur", abort);
    return () => {
      live.current = false;
      abort();
      unsubscribe();
      blur();
    };
  }, [navigation]);
  const stop = useStableCallback(() => {
    const controller = operation.current;
    if (!current() || !controller || controller.signal.aborted) return;
    Dialog.confirm({
      title: gt`Stop Moving This Bot?`,
      message: gt`A write in progress may finish. Keep any copy paused and check both machines before retrying.`,
      cancelText: gt`Keep Moving`,
      confirmText: gt`Stop Move`,
      destructive: true,
      onConfirm: () => {
        if (current() && operation.current === controller) controller.abort();
      },
    });
  });
  usePreventRemove(!!progress, stop);

  const patch = useStableCallback((expected: Draft, next: Partial<Draft>) => {
    if (
      !current() ||
      draft !== expected ||
      resume ||
      operation.current ||
      reviewed.current ||
      busy ||
      result
    )
      return;
    const updated = { ...draftNow.current, ...next };
    draftNow.current = updated;
    showDraft(updated);
    setProblem(null);
  });

  const inspect = useStableCallback(async (expected: Draft, kind: "files" | "review") => {
    if (
      !current() ||
      draftNow.current !== expected ||
      operation.current ||
      reviewed.current ||
      busy ||
      result ||
      (kind === "files" && (!canReadFiles || resume)) ||
      (kind === "review" && (issue || !model))
    )
      return;
    const controller = new AbortController();
    operation.current = controller;
    setProblem(null);
    setLoading(kind);
    const place = {
      projectId: draft.projectId,
      scratchId: placement.scratchId,
      selection: model?.selection,
    };
    const hosts = moveHosts(
      source,
      destination,
      controller.signal,
      current,
      kind === "review" && place.selection ? { ...place, selection: place.selection } : undefined,
      kind === "files" || filesRequired,
    );
    const check = async () => {
      if (kind === "files") {
        await Promise.all([verifyMoveHost(hosts.from), verifyMoveHost(hosts.to)]);
        const [list, enabled] = await Promise.all([
          transferAdapters.documents.listMoveDocuments(hosts.from, bot.id, controller.signal),
          transferAdapters.documents.canReceiveDocuments(hosts.to, controller.signal),
        ]);
        if (!hosts.from.current()) return;
        if (enabled) {
          const updated = { ...draftNow.current, docs: list, files: [] };
          draftNow.current = updated;
          showDraft(updated);
        } else
          setProblem(
            gt`The destination needs Linux with Desktop apps installed to receive documents.`,
          );
      } else if (place.selection) {
        const proposal = await prepareMove(
          hosts,
          bot,
          {
            placement: { ...place, selection: place.selection },
            handle,
            history: draft.history,
            documents: resume?.documents ?? [],
            resume,
          },
          draft.files,
        );
        if (!hosts.from.current()) return;
        if (!proposal) setProblem(gt`That handle is in use. Choose another handle for the copy.`);
        else {
          reviewed.current = proposal;
          setPlan(proposal);
        }
      }
    };
    await check().catch((error) => {
      if (current()) setProblem(moveError(error, gt));
    });
    operation.current = null;
    if (current()) setLoading(null);
  });
  const submit = useStableCallback(async (expected: MovePlan) => {
    if (
      !current() ||
      reviewed.current !== expected ||
      plan !== expected ||
      issue ||
      busy ||
      result ||
      operation.current ||
      !Equal.equals(plan.bot, bot)
    )
      return;
    reviewed.current = null;
    const controller = new AbortController();
    operation.current = controller;
    const hosts = moveHosts(
      source,
      destination,
      controller.signal,
      current,
      plan.choices.placement,
      filesRequired,
    );
    let staged = !!resume;
    setProgress({ step: "profile" });
    const outcome = await exclusiveMove({ environmentId: source.id, botId: bot.id }, () =>
      runMove(hosts, plan, {
        progress: (next) => {
          if (current() && !controller.signal.aborted) setProgress(next);
        },
        staged: () => {
          staged = true;
        },
        async openScratch() {
          const opened = await openScratch(
            { environmentId: destination.id, input: {} },
            { signal: controller.signal },
          );
          if (opened._tag === "Failure") throw new Error("Scratch project unavailable");
          return opened.value.id;
        },
        async upsert(input) {
          const saved = await saveTask(
            { environmentId: destination.id, input },
            { signal: controller.signal },
          );
          if (saved._tag === "Failure") throw new Error("Routine could not be saved");
          return saved.value.task;
        },
      }),
    ).then(
      (id) => ({ id }),
      (error: unknown) => ({
        message: controller.signal.aborted
          ? gt`Move stopped. Check both machines before trying again.`
          : moveError(error, gt),
        staged,
      }),
    );
    operation.current = null;
    if (!current()) return;
    setProgress(null);
    setResult(outcome);
    if ("id" in outcome) successHaptic();
    void matterBotsActions.refresh();
  });

  const changeTarget = useStableCallback(() => {
    if (
      current() &&
      !operation.current &&
      !reviewed.current &&
      !busy &&
      !plan &&
      !result &&
      !resume
    )
      change();
  });

  const header = (
    <MSection iconInset>
      <MRow icon={{ glyph: "machine" }} title={gt`From`} subtitle={label} accessory="none" />
      <MRow
        icon={{ name: "arrow.right" }}
        title={gt`To`}
        subtitle={target.label}
        {...(resume || plan || busy || result
          ? { accessory: "none" as const }
          : {
              onPress: changeTarget,
            })}
      />
    </MSection>
  );
  if (result)
    return (
      <MGroupedScreen>
        {header}
        {"id" in result ? (
          <MSection
            header={gt`Move Verified`}
            footer={gt`Keep the original paused. Review connections, permissions and routine times on the destination before turning on Active.`}
            captionInk={MatterColors.secondaryInk}
          >
            <MRow
              title={gt`Both bots are paused.`}
              subtitle={gt`The copy of @${{ handle }} has a new Main chat and no permissions.`}
              icon={{ glyph: "done", tone: "running" }}
            />
            <MRow
              title={gt`Open Destination Settings`}
              action
              onPress={() => {
                if (current()) onOpen(result.id);
              }}
            />
          </MSection>
        ) : (
          <MSection
            footer={
              result.staged
                ? gt`Keep the copy paused. A retry verifies its contents before continuing. The original may already be paused.`
                : gt`Check the destination for a paused copy. If creation was interrupted, Matter can’t identify it by its handle alone.`
            }
          >
            <MRow title={gt`Couldn’t Verify Move`} subtitle={result.message} accessory="none" />
            <MRow
              title={gt`Check Again`}
              action
              onPress={() => {
                if (current()) reload();
              }}
            />
          </MSection>
        )}
      </MGroupedScreen>
    );
  if (progress)
    return (
      <MGroupedScreen>
        {header}
        <MSection header={bot.name} footer={gt`Keep Matter open and both machines connected.`}>
          <MRow title={moveProgress(progress, gt)} accessory="spinner" />
          <MRow title={gt`Stop Move`} destructive onPress={stop} accessory="none" />
        </MSection>
      </MGroupedScreen>
    );
  if (plan) {
    const blocked =
      issue ??
      (!Equal.equals(plan.bot, bot) ? gt`This bot changed. Go back and review it again.` : null);
    return (
      <MGroupedScreen>
        {header}
        {blocked ? (
          <MSection>
            <MRow title={blocked} accessory="none" />
          </MSection>
        ) : null}
        <MoveReview
          plan={plan}
          project={project?.title ?? gt`No project`}
          model={model?.label ?? plan.choices.placement.selection.model}
          account={model?.providerLabel ?? plan.choices.placement.selection.instanceId}
          onEdit={() => {
            if (current() && reviewed.current === plan && !operation.current) {
              reviewed.current = null;
              setPlan(null);
            }
          }}
          onMove={() => void submit(plan)}
          disabled={!!blocked}
        />
      </MGroupedScreen>
    );
  }
  const locked = !!resume || busy;
  return (
    <MGroupedScreen keyboard>
      {header}
      <MSection
        header={resume ? gt`Unfinished Move` : gt`Destination`}
        footer={
          resume
            ? gt`Review the existing paused copy. Matter will verify saved work before continuing.`
            : gt`Use an account on this machine. The original account and project folder won’t be copied.`
        }
      >
        <FieldRow
          title={gt`Handle`}
          value={draft.handle}
          onChangeText={(value) => patch(draft, { handle: value })}
          disabled={locked}
          autoCapitalize="none"
          invalid={!validHandle}
        />
        <MMenuRow
          title={gt`Project`}
          choices={[
            ...(!bot.projectId && placement.allowScratch
              ? [{ value: null, label: gt`No project` }]
              : []),
            ...placement.projects.map((p) => ({
              value: p.id,
              label: p.title,
              description: p.workspaceRoot,
            })),
          ]}
          selected={draft.projectId}
          placeholder={gt`Choose a project`}
          disabled={locked}
          onSelect={(projectId) => {
            if (projectId !== draft.projectId) patch(draft, { projectId, model: null });
          }}
        />
        <MMenuRow
          key={JSON.stringify([draft.projectId, placement.models.map((m) => m.key)])}
          title={gt`Model`}
          choices={placement.models.map((m) => ({
            value: m.key,
            label: m.label,
            description: m.providerLabel,
          }))}
          selected={model?.key}
          placeholder={gt`Choose a model`}
          disabled={locked || (needProject && !project)}
          onSelect={(key) => {
            const choice = placement.models.find((m) => m.key === key);
            if (choice) patch(draft, { model: choice.selection });
          }}
        />
      </MSection>
      <MSection
        header={gt`Files`}
        footer={
          !resume && bot.grants.desktopApps && !canReadFiles
            ? gt`Copying Documents requires permission to manage access on both machines.`
            : undefined
        }
      >
        <MSwitchRow
          title={gt`Include Version History`}
          subtitle={gt`Leave off to copy only the latest saved version of each artifact.`}
          value={draft.history}
          disabled={locked}
          onValueChange={(history) => patch(draft, { history })}
        />
        {resume?.documents?.length ? (
          <MRow title={gt`Documents`} value={String(resume.documents.length)} accessory="none" />
        ) : null}
        {!resume && canReadFiles ? (
          <MRow
            title={docs ? gt`Clear Document Selection` : gt`Choose Documents`}
            disabled={busy}
            action
            accessory={loading === "files" ? "spinner" : "none"}
            onPress={() => {
              if (docs) {
                if (draftNow.current === draft) patch(draft, { docs: null, files: [] });
              } else void inspect(draft, "files");
            }}
          />
        ) : null}
      </MSection>
      {docs && canReadFiles && !busy ? (
        <MoveDocuments
          available={docs}
          selected={draft.files}
          onChange={(file) => {
            if (draftNow.current.docs !== docs) return;
            const selected = draftNow.current.files;
            const checked = selected.includes(file);
            if (
              !checked &&
              (file.bytes > MATTER_DESKTOP_FILE_BYTES ||
                selected.reduce((sum, f) => sum + f.bytes, file.bytes) > documentsLimit)
            )
              return;
            patch(draft, {
              files: checked ? selected.filter((f) => f !== file) : [...selected, file],
            });
          }}
        />
      ) : null}
      {problem || issue ? (
        <MSection>
          <MRow title={problem ?? issue ?? ""} accessory="none" />
          {sourceTasks.error || targetTasks.error ? (
            <MRow
              title={gt`Refresh`}
              action
              onPress={() => {
                sourceTasks.refresh();
                targetTasks.refresh();
              }}
            />
          ) : null}
        </MSection>
      ) : null}
      <MoveAction
        title={gt`Review Move`}
        loading={loading === "review"}
        disabled={busy || !!issue}
        onPress={() => void inspect(draft, "review")}
      />
      {!busy ? forget : null}
    </MGroupedScreen>
  );
}
