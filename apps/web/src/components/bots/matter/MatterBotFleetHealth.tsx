import type { EnvironmentId } from "@t3tools/contracts";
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
  matterBotErrorMessage,
  useMatterBotsQuery,
  useMatterBotsRevision,
} from "./matterBotsApi";

export function MatterBotFleetHealth({ environmentId }: { environmentId: EnvironmentId }) {
  const gt = useGT();
  const { environments } = useEnvironments();
  const [reload, setReload] = useState(0);
  return (
    <div data-mla-settings="" className="min-h-0 flex-1 overflow-y-auto">
      <WorkspacePageContainer width="readable" className="gap-6">
        <div className="flex items-center justify-between px-3">
          <h2 className="text-base font-semibold">{gt`Fleet health`}</h2>
          <Button
            size="xs"
            variant="outline"
            onClick={() => setReload((n) => n + 1)}
          >{gt`Refresh`}</Button>
        </div>
        {environments.map((host) => (
          <HostHealth
            key={host.environmentId}
            host={host}
            selected={host.environmentId === environmentId}
            reload={reload}
          />
        ))}
      </WorkspacePageContainer>
    </div>
  );
}

function HostHealth({
  host,
  selected,
  reload,
}: {
  host: EnvironmentPresentation;
  selected: boolean;
  reload: number;
}) {
  const gt = useGT();
  const environmentId = host.environmentId;
  const config = useMatterApiConfig(environmentId);
  const revision = useMatterBotsRevision();
  const online = host.connection.phase === "connected";
  const result = useMatterBotsQuery(
    config && online ? `${environmentId}:${reload}:${revision}` : null,
    () => matterBotsApi.health(config!),
  );
  if (!selected && !result.data?.length) return null;
  const reachable = online && config !== null;
  return (
    <>
      <SettingsSection title={host.label}>
        <SettingsRow
          title={gt`Host status`}
          description={result.error ? matterBotErrorMessage(result.error) : undefined}
          control={
            !reachable
              ? gt`Disconnected`
              : result.error
                ? gt`Health unavailable`
                : result.loading
                  ? gt`Checking…`
                  : gt`Reachable`
          }
        />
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
      {reachable && !result.error && result.data && (
        <SettingsSection title={gt`Suggestions`}>
          {!result.data.some((b) => b.suggestions.length) && (
            <SettingsRow title={gt`No changes suggested`} />
          )}
          {result.data.flatMap((b) =>
            b.suggestions.map((s) => (
              <SettingsRow
                key={b.botId + (s.kind === "cap" ? "cap" : s.id)}
                title={
                  s.kind === "cap"
                    ? gt`Review the daily turn cap`
                    : gt`Re-enable ${{ routine: s.title }}`
                }
                description={b.name}
                control={
                  <Button
                    size="xs"
                    variant="outline"
                    render={
                      <Link
                        to="/bots/matter/$botId"
                        params={{ botId: b.botId }}
                        search={{
                          environmentId,
                          tab: s.kind === "cap" ? "settings" : "routines",
                        }}
                      />
                    }
                  >{gt`Review`}</Button>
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
