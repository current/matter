import { ScheduledTaskId } from "@t3tools/contracts";
import { requestConfirmDialog } from "../../../confirmDialog";
import { toastManager } from "../../ui/toast";
import { environmentCatalog } from "../../../connection/catalog";
import { useAtomCommand } from "../../../state/use-atom-command";
import { Link } from "@tanstack/react-router";
import { useGT } from "gt-react";
import { useState } from "react";
import { useMatterApiConfig } from "../../../addons/matterApi";
import { useEnvironments, type EnvironmentPresentation } from "../../../state/environments";
import { WorkspacePageContainer } from "../../WorkspacePageContainer";
import { SettingsRow, SettingsSection } from "../../settings/settingsLayout";
import { Button } from "../../ui/button";
import {
  matterBotsApi,
  bumpMatterBots,
  matterBotErrorMessage,
  useMatterBotsQuery,
  useMatterBotsRevision,
} from "./matterBotsApi";

export function MatterBotFleetHealth() {
  const gt = useGT();
  const { environments } = useEnvironments();
  const [reload, setReload] = useState(0);
  return (
    <div data-mla-settings="" className="min-h-0 flex-1 overflow-y-auto">
      <WorkspacePageContainer width="readable" className="max-w-2xl gap-5">
        <div className="flex items-center justify-between px-3">
          <h2 className="text-base font-semibold">{gt`Fleet health`}</h2>
          <Button
            size="xs"
            variant="outline"
            onClick={() => setReload((n) => n + 1)}
          >{gt`Refresh`}</Button>
        </div>
        {environments.map((host) => (
          <HostHealth key={host.environmentId} host={host} reload={reload} />
        ))}
      </WorkspacePageContainer>
    </div>
  );
}

function HostHealth({ host, reload }: { host: EnvironmentPresentation; reload: number }) {
  const gt = useGT();
  const retryNow = useAtomCommand(environmentCatalog.retryNow);
  const environmentId = host.environmentId;
  const config = useMatterApiConfig(environmentId);
  const revision = useMatterBotsRevision();
  const online = host.connection.phase === "connected";
  const result = useMatterBotsQuery(
    config && online ? `${environmentId}:${reload}:${revision}` : null,
    () => matterBotsApi.health(config!),
  );
  const reachable = online && config !== null;
  const fresh = reachable && !result.loading && !result.error;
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
  return (
    <>
      <SettingsSection title={host.label}>
        <SettingsRow
          title={gt`Host status`}
          description={result.error ? matterBotErrorMessage(result.error) : undefined}
          control={
            !reachable ? (
              <div className="flex flex-wrap items-center gap-2">
                <span>{gt`Disconnected`}</span>
                {host.entry.enabled && (
                  <Button
                    size="xs"
                    variant="outline"
                    disabled={host.connection.phase === "connecting"}
                    onClick={() => void retryNow(environmentId)}
                  >{gt`Reconnect`}</Button>
                )}
              </div>
            ) : result.error ? (
              gt`Health unavailable`
            ) : result.loading ? (
              gt`Checking…`
            ) : (
              gt`Reachable`
            )
          }
        />
        {!fresh && result.data?.length ? (
          <SettingsRow title={gt`Showing last known values`} />
        ) : null}
        {fresh && result.data?.length === 0 ? (
          <SettingsRow title={gt`No bots on this host`} />
        ) : null}
      </SettingsSection>
      {result.data?.map((bot) => (
        <SettingsSection key={bot.botId} title={bot.name}>
          <SettingsRow
            title={gt`Last run`}
            description={bot.lastRun ? new Date(bot.lastRun.at).toLocaleString() : undefined}
            control={bot.lastRun ? runOutcome(bot.lastRun.outcome, gt) : gt`No runs yet`}
          />
          <SettingsRow title={gt`Failures in 24 hours`} control={String(bot.failures24h)} />
          <SettingsRow
            title={gt`Turns today (UTC)`}
            control={
              bot.cap === null
                ? gt`${{ count: bot.turns }} · No cap`
                : gt`${{ count: bot.turns }} of ${{ cap: bot.cap }}`
            }
          />
          <SettingsRow title={gt`Waiting for usage reset`} control={String(bot.parked.length)} />
          {bot.parked.map((r) => (
            <SettingsRow
              key={r.id}
              title={r.title}
              description={gt`Resumes ${{ time: new Date(r.resume).toLocaleString() }}`}
            />
          ))}
        </SettingsSection>
      ))}
      {fresh && Boolean(result.data?.length) && result.data && (
        <SettingsSection title={gt`Suggestions`}>
          {!result.data.some((b) => b.suggestions.length) && (
            <SettingsRow title={gt`No changes suggested`} />
          )}
          {result.data.flatMap((b) =>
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
