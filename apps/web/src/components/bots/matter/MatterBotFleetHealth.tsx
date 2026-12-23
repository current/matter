/* oxlint-disable shadcn/no-unknown-classes -- The mk-pill primitive comes from matter/kit.css. */
import { ScheduledTaskId, type MatterRetiredBot } from "@t3tools/contracts";
import * as Schema from "effect/Schema";
import { requestConfirmDialog } from "../../../confirmDialog";
import { toastManager } from "../../ui/toast";
import { environmentCatalog } from "../../../connection/catalog";
import { useAtomCommand } from "../../../state/use-atom-command";
import { Link } from "@tanstack/react-router";
import { useGT, useMessages } from "gt-react";
import { Fragment, useState, type ReactNode } from "react";
import { useClientSettings } from "../../../hooks/useSettings";
import { useNowMinute } from "../../../hooks/useNowMinute";
import { formatDayAwareTimestamp } from "../../../timestampFormat";
import { MatterApiError, useMatterApiConfig } from "../../../addons/matterApi";
import { useEnvironments, type EnvironmentPresentation } from "../../../state/environments";
import { WorkspacePageContainer } from "../../WorkspacePageContainer";
import { SettingsRow, SettingsSection } from "../../settings/settingsLayout";
import { Button } from "../../ui/button";
import { Empty, EmptyDescription, EmptyHeader, EmptyTitle } from "../../ui/empty";
import { MatterBotAvatar } from "./MatterBotAvatar";
import {
  isMatterBotConflict,
  matterBotsApi,
  bumpMatterBots,
  matterBotErrorMessage,
  useMatterBotsQuery,
  useMatterBotsRevision,
} from "./matterBotsApi";

const isApiError = Schema.is(MatterApiError);

export function MatterBotFleetHealth() {
  const gt = useGT();
  const { environments } = useEnvironments();
  const [reload, setReload] = useState(0);
  return (
    <div data-mla-settings="" className="min-h-0 flex-1 overflow-y-auto">
      <WorkspacePageContainer width="readable" className="max-w-2xl gap-5">
        <div className="flex items-center justify-between">
          <h2 className="text-base font-semibold">{gt`Fleet health`}</h2>
          <Button
            size="xs"
            variant="outline"
            onClick={() => setReload((n) => n + 1)}
          >{gt`Refresh`}</Button>
        </div>
        {environments.length === 0 ? (
          <Empty className="py-12">
            <EmptyHeader>
              <EmptyTitle>{gt`No computer connected`}</EmptyTitle>
              <EmptyDescription>{gt`Connect a computer to check your bots.`}</EmptyDescription>
            </EmptyHeader>
            <Button size="sm" variant="outline" render={<Link to="/settings/connections" />}>
              {gt`Open Machines`}
            </Button>
          </Empty>
        ) : (
          environments.map((host) => (
            <HostHealth key={host.environmentId} host={host} reload={reload} />
          ))
        )}
      </WorkspacePageContainer>
    </div>
  );
}

function HostHealth({ host, reload }: { host: EnvironmentPresentation; reload: number }) {
  const gt = useGT();
  const retryNow = useAtomCommand(environmentCatalog.retryNow);
  const messages = useMessages();
  const nowMinute = useNowMinute();
  const timestampFormat = useClientSettings((settings) => settings.timestampFormat);
  const when = (at: string) =>
    formatDayAwareTimestamp(
      at,
      timestampFormat,
      Date.parse(`${nowMinute}:00.000Z`),
      undefined,
      messages,
    );
  const environmentId = host.environmentId;
  const config = useMatterApiConfig(environmentId);
  const revision = useMatterBotsRevision();
  const online = host.connection.phase === "connected";
  const result = useMatterBotsQuery(
    config && online ? `${environmentId}:${reload}:${revision}` : null,
    () => matterBotsApi.health(config!),
  );
  const health = result.data?.health;
  // Faces and paused state come from the bot list, which health doesn't repeat.
  const list = useMatterBotsQuery(
    config && online ? `fleet-bots:${environmentId}:${reload}:${revision}` : null,
    (signal) => matterBotsApi.list(config!, signal),
  );
  const botById = new Map((list.data ?? []).map((bot) => [bot.id, bot]));
  const [showRetired, setShowRetired] = useState(false);
  const [restoring, setRestoring] = useState<string | null>(null);
  const reachable = online && config !== null;
  const fresh = reachable && !result.loading && !result.error;
  const retired =
    fresh && result.data?.restore?.environmentId === environmentId
      ? result.data.restore.bots
      : undefined;
  const restore = async (bot: MatterRetiredBot) => {
    if (!config || restoring !== null) return;
    const text = gt`Restore ${{ name: bot.name }} (@${{ handle: bot.handle }}) on ${{ host: host.label }}? It will stay paused. Its chat, memory, artifacts and settings are kept. Review permissions, connections and routines before you resume it manually.`;
    if (!(
      (await requestConfirmDialog(text, { confirmLabel: gt`Restore paused` })) ??
      window.confirm(text)
    ))
      return;
    setRestoring(bot.id);
    try {
      await matterBotsApi.restore(config, bot.id, {
        environmentId,
        expectedArchivedAt: bot.archivedAt,
      });
      toastManager.add({ type: "success", title: gt`${{ name: bot.name }} restored and paused` });
    } catch (error) {
      toastManager.add({
        type: "error",
        title: gt`Could not restore bot`,
        description: isMatterBotConflict(error)
          ? gt`The bot changed or its handle is taken. Check the refreshed list.`
          : matterBotErrorMessage(error),
      });
    }
    setRestoring(null);
    bumpMatterBots();
  };
  const raiseCap = async (id: string, name: string, cap: number) => {
    if (!config) return;
    const text = gt`Raise the daily cap for ${{ name }} from ${{ cap }} to ${{ next: cap + 1 }} turns?`;
    if (!((await requestConfirmDialog(text)) ?? window.confirm(text))) return;
    try {
      await matterBotsApi.update(config, id, { usageCap: cap + 1 });
      bumpMatterBots();
    } catch (error) {
      toastManager.add({
        type: "error",
        title: gt`Could not update cap`,
        description: matterBotErrorMessage(error),
      });
    }
  };
  const botsDisabled =
    isApiError(result.error) &&
    (result.error.code === "disabled" ||
      result.error.code === "provider_disabled" ||
      result.error.status === 404);
  return (
    <>
      <SettingsSection title={host.label}>
        <SettingsRow
          title={gt`Host status`}
          description={
            botsDisabled
              ? gt`Matter Bots is turned off on this computer.`
              : result.error
                ? matterBotErrorMessage(result.error)
                : undefined
          }
          control={
            !reachable ? (
              <div className="flex flex-wrap items-center gap-2">
                <Pill tone="danger">{gt`Disconnected`}</Pill>
                {host.entry.enabled && (
                  <Button
                    size="xs"
                    variant="outline"
                    disabled={host.connection.phase === "connecting"}
                    onClick={() => void retryNow(environmentId)}
                  >{gt`Reconnect`}</Button>
                )}
              </div>
            ) : botsDisabled ? (
              <Pill tone={null}>{gt`Off`}</Pill>
            ) : result.error ? (
              <Pill tone="warning">{gt`Health unavailable`}</Pill>
            ) : result.loading ? (
              <Value>{gt`Checking…`}</Value>
            ) : (
              <Pill tone="success">{gt`Reachable`}</Pill>
            )
          }
        />
        {!fresh && health?.length ? <SettingsRow title={gt`Showing last known values`} /> : null}
        {fresh && health?.length === 0 ? (
          <SettingsRow title={gt`No bots in Crew on this host`} />
        ) : null}
        {retired && retired.length > 0 && (
          <>
            <SettingsRow
              title={gt`Retired bots (${{ count: retired.length }})`}
              control={
                <Button
                  size="xs"
                  variant="outline"
                  aria-expanded={showRetired}
                  onClick={() => setShowRetired(!showRetired)}
                >
                  {showRetired ? gt`Hide` : gt`Show`}
                </Button>
              }
            />
            {showRetired &&
              retired.map((bot) => (
                <SettingsRow
                  key={bot.id}
                  title={bot.name}
                  description={gt`@${{ handle: bot.handle }} · Retired ${{ date: new Date(bot.archivedAt).toLocaleDateString() }}`}
                  control={
                    <Button
                      size="xs"
                      variant="outline"
                      disabled={restoring !== null}
                      aria-label={gt`Restore @${{ handle: bot.handle }}`}
                      onClick={() => void restore(bot)}
                    >
                      {restoring === bot.id ? gt`Restoring…` : gt`Restore…`}
                    </Button>
                  }
                />
              ))}
          </>
        )}
        {health?.map((bot) => (
          <Fragment key={bot.botId}>
            <SettingsRow
              title={bot.name}
              {...(botById.get(bot.botId)
                ? {
                    icon: (
                      <MatterBotAvatar
                        avatar={botById.get(bot.botId)!.avatar}
                        identity={bot.botId}
                        size={20}
                        still
                      />
                    ),
                  }
                : {})}
              description={
                <>
                  {[
                    ...(bot.lastRun
                      ? [
                          botById.get(bot.botId)?.enabled === false
                            ? gt`${{ outcome: runOutcome(bot.lastRun.outcome, gt) }} ${{ time: when(bot.lastRun.at) }}`
                            : gt`Last run ${{ time: when(bot.lastRun.at) }}`,
                        ]
                      : [gt`No runs yet`]),
                    bot.cap === null
                      ? gt`${{ count: bot.turns }} turns today`
                      : gt`${{ count: bot.turns }} of ${{ cap: bot.cap }} turns today`,
                    ...(bot.parked.length
                      ? [gt`${{ count: bot.parked.length }} waiting for a usage reset`]
                      : []),
                  ].join(" · ")}
                  {bot.failures24h > 0 ? (
                    <span className="text-destructive">
                      {" · "}
                      {gt`${{ count: bot.failures24h }} failed in 24 hours`}
                    </span>
                  ) : null}
                </>
              }
              control={
                botById.get(bot.botId)?.enabled === false ? (
                  <Pill tone={null}>{gt`Paused`}</Pill>
                ) : bot.lastRun ? (
                  <Pill tone={outcomeTone(bot.lastRun.outcome)}>
                    {runOutcome(bot.lastRun.outcome, gt)}
                  </Pill>
                ) : null
              }
            />
            {bot.parked.map((r) => (
              <SettingsRow
                key={r.id}
                title={gt`${{ name: bot.name }} · ${{ routine: r.title }}`}
                description={gt`Resumes ${{ time: when(r.resume) }}`}
              />
            ))}
          </Fragment>
        ))}
      </SettingsSection>
      {fresh && Boolean(health?.length) && health && (
        <SettingsSection title={gt`Suggestions`}>
          {!health.some((b) => b.suggestions.length) && (
            <SettingsRow title={gt`No changes suggested`} />
          )}
          {health.flatMap((b) =>
            b.suggestions.map((s) => (
              <SettingsRow
                key={b.botId + (s.kind === "cap" ? "cap" : s.id)}
                title={s.kind === "cap" ? gt`Review the daily turn cap` : gt`Review paused routine`}
                description={
                  s.kind === "routine"
                    ? gt`${{ name: b.name }} · ${{ routine: s.title }}`
                    : gt`${{ name: b.name }} reached its daily cap. Raise it from ${{ cap: b.cap ?? 0 }} to ${{ next: (b.cap ?? 0) + 1 }} turns.`
                }
                control={
                  s.kind === "routine" ? (
                    <Button
                      variant="outline"
                      size="xs"
                      render={
                        <Link
                          to="/settings/scheduled-tasks"
                          search={{ environmentId, taskId: ScheduledTaskId.make(s.id) }}
                        />
                      }
                    >{gt`Review`}</Button>
                  ) : (
                    <Button
                      size="xs"
                      variant="outline"
                      onClick={() => {
                        if (b.cap !== null) void raiseCap(b.botId, b.name, b.cap);
                      }}
                    >{gt`Review`}</Button>
                  )
                }
              />
            )),
          )}
        </SettingsSection>
      )}
    </>
  );
}

/** A row's value reads under its label, in secondary ink, so the labels lead the scan. */
function Value({ children }: { children: ReactNode }) {
  return <span className="text-muted-foreground text-sm tabular-nums">{children}</span>;
}

function Pill({
  tone,
  children,
}: {
  tone: "success" | "warning" | "danger" | null;
  children: ReactNode;
}) {
  return (
    <span className="mk-pill" data-dot="" {...(tone ? { "data-tone": tone } : {})}>
      {children}
    </span>
  );
}

function outcomeTone(status: string) {
  return status === "completed"
    ? "success"
    : status === "failed"
      ? "danger"
      : status === "interrupted" || status === "cancelled" || status === "rolled_back"
        ? "warning"
        : null;
}

function runOutcome(status: string, gt: ReturnType<typeof useGT>) {
  switch (status) {
    case "preparing":
      return gt`Preparing`;
    case "starting":
      return gt`Starting`;
    case "running":
      return gt`Running`;
    case "waiting":
      return gt`Waiting`;
    case "completed":
      return gt`Completed`;
    case "interrupted":
      return gt`Interrupted`;
    case "failed":
      return gt`Failed`;
    case "cancelled":
      return gt`Cancelled`;
    case "rolled_back":
      return gt`Rolled back`;
    default:
      return status;
  }
}
