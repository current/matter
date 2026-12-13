import { useAtomValue } from "@effect/atom-react";
import { describeSavedModel } from "@t3tools/client-runtime/model-traits";
import {
  AuthOrchestrationOperateScope,
  AuthOrchestrationReadScope,
  MATTER_BOT_MODEL_BATCH,
  type MatterBotTopicModels,
  type MatterBotWithActivity,
  type ProjectId,
  type ScopedThreadRef,
  type ThreadId,
} from "@t3tools/contracts";
import { modelSelectionsEqual } from "@t3tools/shared/model";
import { part, plural, T, useGT } from "gt-react";
import { useRef, useState } from "react";
import { matterApiConfigFor, type MatterApiConfig } from "../../../addons/matterApi";
import {
  composerTargetKey,
  queuedRunEditDraftId,
  useComposerDraftStore,
} from "../../../composerDraftStore";
import { useEnvironmentSettings } from "../../../hooks/useSettings";
import { randomUUID } from "../../../lib/utils";
import { providerInstanceEntriesFor } from "../../../providerInstances";
import { appAtomRegistry } from "../../../rpc/atomRegistry";
import { readThreadShell } from "../../../state/entities";
import { readEnvironment, useEnvironment } from "../../../state/environments";
import { EMPTY_SERVER_PROVIDERS, serverEnvironment } from "../../../state/server";
import {
  environmentSession,
  readPreparedConnection,
  sessionHasScope,
} from "../../../state/session";
import { environmentShell } from "../../../state/shell";
import { threadEnvironment } from "../../../state/threads";
import { draftSendState } from "../../chat/chatViewSend";
import { countPreparingComposerImages } from "../../chat/preparingComposerImages";
import { Button } from "../../ui/button";
import { Checkbox } from "../../ui/checkbox";
import {
  Dialog,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogPanel,
  DialogPopup,
  DialogTitle,
} from "../../ui/dialog";
import { Spinner } from "../../ui/spinner";
import { bumpMatterBots, matterBotsApi, useMatterBotsQuery } from "./matterBotsApi";
import {
  localTopicStatus,
  matchesTopicReview,
  topicModelReceipt,
  type ModelReviewRow,
} from "./matterBotTopicModels.logic";
import { botChatBelongsTo } from "./matterBotTopics.logic";

interface ReviewProps {
  main: ScopedThreadRef;
  projectId: ProjectId;
  bot: MatterBotWithActivity;
  sessionId: string;
  config: MatterApiConfig;
  onClose: () => void;
  onRefresh: () => void;
}

function canReview({ main, projectId, sessionId, config }: ReviewProps) {
  const id = main.environmentId;
  const session = appAtomRegistry.get(environmentSession.sessionStateAtom(id));
  const prepared = readPreparedConnection(id);
  const root = readThreadShell(main);
  return (
    session._tag === "Success" &&
    session.value.sessionId === sessionId &&
    (!session.value.expiresAt || session.value.expiresAt.epochMilliseconds > Date.now()) &&
    sessionHasScope(session, AuthOrchestrationReadScope) &&
    sessionHasScope(session, AuthOrchestrationOperateScope) &&
    readEnvironment(id)?.connection.phase === "connected" &&
    prepared?.environmentId === id &&
    matterApiConfigFor(prepared) === config &&
    appAtomRegistry.get(environmentShell.statusAtom(id)) === "live" &&
    root?.id === main.threadId &&
    botChatBelongsTo(root, main, projectId)
  );
}

// Recheck immediately before POST. A pop-out may have started a send or edited a draft since review.
function checkLocalWork(
  { main, projectId }: ReviewProps,
  target: MatterBotTopicModels["target"],
  rows: readonly ModelReviewRow[],
): ModelReviewRow[] {
  const { environmentId } = main;
  const store = useComposerDraftStore.getState();
  const editPrefixes = new Set(
    Object.keys(store.draftsByThreadKey).map((key) => key.slice(0, key.lastIndexOf(":") + 1)),
  );
  const pending = appAtomRegistry.get(threadEnvironment.pendingThreadIdsAtom(environmentId));
  return rows.map((row) => {
    if (row.status !== "eligible") return row;
    const ref = { environmentId, threadId: row.threadId };
    const shell = readThreadShell(ref);
    if (
      shell &&
      (!botChatBelongsTo(shell, main, projectId) ||
        shell.settledOverride === "settled" ||
        shell.handoff?.state === "pending" ||
        !modelSelectionsEqual(shell.modelSelection, row.selection))
    ) {
      return { ...row, status: "changed" };
    }
    const key = composerTargetKey(ref);
    const send = draftSendState(key);
    const busy =
      pending.has(row.threadId) ||
      send.sendInFlight.current ||
      send.uncertainSubmissions.current.size > 0 ||
      countPreparingComposerImages(key) > 0 ||
      !!store.backgroundSubmissionThreadKeys[key] ||
      store.rewindingThreadKeys.has(key) ||
      !!store.getDraftSessionByRef(ref) ||
      editPrefixes.has(queuedRunEditDraftId(ref, ""));
    return { ...row, status: localTopicStatus(row, target, busy, store.getComposerDraft(ref)) };
  });
}

export function MatterBotTopicModelsDialog(props: ReviewProps) {
  const { bot, config, main, projectId, onClose } = props;
  const gt = useGT();
  const { environmentId } = main;
  const host = useEnvironment(environmentId);
  const settings = useEnvironmentSettings(environmentId);
  const providers =
    useAtomValue(serverEnvironment.providersValueAtom(environmentId)) ?? EMPTY_SERVER_PROVIDERS;
  const entries = providerInstanceEntriesFor(providers, settings, projectId);
  const [checked, setChecked] = useState<readonly ThreadId[]>([]);
  const [saving, setSaving] = useState(false);
  const [results, setResults] = useState<ModelReviewRow[] | null>(null);
  const panel = useRef<HTMLDivElement>(null);
  const submitted = useRef(false);
  const query = useMatterBotsQuery(bot.id, async (signal) => {
    if (!canReview(props)) return null;
    const data = await matterBotsApi.topicModels(config, bot.id, signal);
    if (!canReview(props) || !matchesTopicReview(data, main, projectId, bot)) return null;
    return { target: data.target, rows: checkLocalWork(props, data.target, data.topics) };
  });
  const review = query.data;
  const apply = async () => {
    if (
      !panel.current ||
      submitted.current ||
      !review ||
      saving ||
      results ||
      !checked.length ||
      checked.length > MATTER_BOT_MODEL_BATCH
    )
      return;
    if (!canReview(props)) return onClose();
    const selected = review.rows.filter(
      (row) => row.status === "eligible" && checked.includes(row.threadId),
    );
    const rows = checkLocalWork(props, review.target, selected);
    const topics = rows
      .filter((row) => row.status === "eligible")
      .map(({ threadId, token }) => ({ threadId, token }));
    if (!topics.length) return setResults(rows);
    submitted.current = true;
    setSaving(true);
    const request = { environmentId, botId: bot.id, clientNonce: randomUUID(), topics };
    const response = await matterBotsApi.applyTopicModels(config, request).catch(() => null);
    if (!panel.current) return;
    if (!canReview(props)) return onClose();
    const statuses = topicModelReceipt(request, response);
    setResults(
      rows.map((row) =>
        row.status === "eligible"
          ? { ...row, status: statuses?.get(row.threadId) ?? "unconfirmed" }
          : row,
      ),
    );
    setSaving(false);
    props.onRefresh();
    bumpMatterBots();
  };
  const describe = (selection: MatterBotTopicModels["target"], withAccount: boolean) => {
    const { instanceId } = selection;
    const provider = entries.find((candidate) => candidate.instanceId === instanceId);
    const account =
      provider?.displayName &&
      entries.some(
        (item) => item.instanceId !== instanceId && item.displayName === provider.displayName,
      )
        ? `${provider.displayName} (${instanceId})`
        : provider?.displayName || instanceId;
    const { name, effort, options: saved } = describeSavedModel(selection, provider?.models);
    const label =
      effort &&
      (effort === "xhigh" ? gt`Extra High` : effort.charAt(0).toUpperCase() + effort.slice(1));
    const options = saved.map(({ name, value }) => {
      const setting = typeof value === "boolean" ? (value ? gt`On` : gt`Off`) : value;
      return gt`${{ name }} ${{ setting }}`;
    });
    const settings = selection.options?.length ? options : [gt`Default options`];
    const rest = [...(withAccount ? [account] : []), ...settings].join(" · ");
    return (
      <>
        <bdi>{name}</bdi>
        {label && <span className="font-normal text-muted-foreground"> {label}</span>}
        {rest && (
          <span className="font-normal text-muted-foreground">
            {" · "}
            {rest}
          </span>
        )}
      </>
    );
  };
  const labels = {
    eligible: gt`Choose chats`,
    updated: gt`Updated`,
    unconfirmed: gt`Unconfirmed. Reopen to check.`,
    changed: gt`Changed since review`,
    current: gt`Already using the bot default`,
    pending: gt`Pending send or edit on this device`,
    draft: gt`Custom model in a draft`,
    busy: gt`Busy or queued`,
    review: gt`Different account or needs individual review`,
    archived: gt`Settled`,
    unavailable: gt`Unavailable`,
  } satisfies Record<ModelReviewRow["status"], string>;
  const rows = results ?? review?.rows ?? [];
  const count = checked.length;
  const updated = results?.filter((row) => row.status === "updated").length ?? 0;
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open && !saving) onClose();
      }}
    >
      <DialogPopup showCloseButton={!saving} data-matter-new-bot="">
        <DialogHeader>
          <DialogTitle>{results ? gt`Chat model results` : gt`Review chat models`}</DialogTitle>
          <DialogDescription>
            {gt`${{ name: bot.name }} on ${{ host: host?.label || environmentId }}`}
          </DialogDescription>
          {review && (
            <div className="space-y-1 text-sm wrap-anywhere">
              <div className="text-xs text-muted-foreground">
                <T>Bot default</T>
              </div>
              <div className="font-medium">{describe(review.target, true)}</div>
              {results ? (
                <p role="status">{gt`Confirmed updates for ${{ updated }} of ${{ total: results.length }} selected.`}</p>
              ) : (
                <p className="text-xs text-muted-foreground">
                  {gt`Change the saved model once for up to ${{ limit: MATTER_BOT_MODEL_BATCH }} private chats. Main, rooms and messages stay unchanged.`}
                </p>
              )}
            </div>
          )}
        </DialogHeader>
        <DialogPanel>
          <div ref={panel} className="space-y-4">
            {query.loading ? (
              <Spinner aria-label={gt`Loading`} />
            ) : !review ? (
              <p role="alert" className="text-sm">
                <T>Could not verify the bot or its chats. Reopen to refresh.</T>
              </p>
            ) : !rows.length ? (
              <p className="text-sm">
                <T>No private chats besides Main.</T>
              </p>
            ) : null}
            {Object.entries(labels).map(([status, label]) => {
              const group = rows.filter((row) => row.status === status);
              if (!group.length) return null;
              return (
                <section key={status} className="space-y-1.5">
                  <h3 className="text-xs font-medium text-muted-foreground">
                    {label} · {group.length}
                  </h3>
                  <ul className="divide-y divide-border rounded-xl border bg-muted/25">
                    {group.map((row) => {
                      const { threadId, title } = row;
                      const picked = checked.includes(threadId);
                      const detail = (
                        <span className="min-w-0 space-y-0.5 wrap-anywhere">
                          <bdi className="block text-sm font-medium">
                            {title || gt`Untitled chat`}
                          </bdi>
                          {status !== "current" && (!results || status === "updated") && (
                            <span className="block text-xs text-foreground/80">
                              {describe(
                                row.selection,
                                row.selection.instanceId !== review?.target.instanceId,
                              )}
                              {results && review && (
                                <>
                                  {" → "}
                                  {describe(review.target, false)}
                                </>
                              )}
                            </span>
                          )}
                        </span>
                      );
                      return (
                        <li key={threadId}>
                          {status === "eligible" ? (
                            <label className="flex items-center gap-3 px-3 py-2">
                              <Checkbox
                                checked={picked}
                                disabled={saving || (!picked && count >= MATTER_BOT_MODEL_BATCH)}
                                onCheckedChange={(value) =>
                                  setChecked((ids) => {
                                    if (!value) return ids.filter((id) => id !== threadId);
                                    if (
                                      ids.length >= MATTER_BOT_MODEL_BATCH ||
                                      ids.includes(threadId)
                                    )
                                      return ids;
                                    return [...ids, threadId];
                                  })
                                }
                              />
                              {detail}
                            </label>
                          ) : (
                            <div className="flex px-3 py-2">{detail}</div>
                          )}
                        </li>
                      );
                    })}
                  </ul>
                </section>
              );
            })}
          </div>
        </DialogPanel>
        <DialogFooter>
          <Button variant="outline" size="sm" disabled={saving} onClick={onClose}>
            {results || !review ? gt`Done` : gt`Cancel`}
          </Button>
          {!results && review?.rows.some((row) => row.status === "eligible") && (
            <Button size="sm" disabled={saving || !count} onClick={() => void apply()}>
              {saving
                ? gt`Applying…`
                : !count
                  ? gt`Apply bot default`
                  : gt`${plural({ count }, { one: part`Apply to ${{ count }} chat`, other: part`Apply to ${{ count }} chats` })}`}
            </Button>
          )}
        </DialogFooter>
      </DialogPopup>
    </Dialog>
  );
}
