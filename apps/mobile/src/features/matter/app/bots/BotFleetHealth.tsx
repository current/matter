import type { EnvironmentId, MatterBotHealth } from "@t3tools/contracts";
import { ScheduledTaskId } from "@t3tools/contracts";
import { useGT } from "gt-react-native";
import { useState } from "react";
import * as Dialog from "../../../../components/ui/Dialog";
import { matterBotsActions, isMatterBotsUnreachable } from "../api/matterBots";
import { useMatterRootNavigation } from "../navigation/matterRoutes";
import { MRow, MSection } from "../ui/MList";
import { describeBotError } from "./botErrors";
import { useBotRequest } from "./useBotRequest";

export function BotFleetHealth({
  environmentId,
  label,
  generation,
}: {
  environmentId: EnvironmentId;
  label: string;
  generation: number;
}) {
  const gt = useGT();
  const [expanded, setExpanded] = useState(false);
  const health = useBotRequest(
    () => matterBotsActions.health(environmentId),
    expanded,
    `${environmentId}:${generation}:${expanded}`,
  );
  return (
    <>
      <MSection header={gt`Fleet health`}>
        <MRow
          title={label}
          value={expanded ? gt`Hide` : gt`Show`}
          onPress={() => setExpanded(!expanded)}
        />
      </MSection>
      {expanded &&
        (health.value ? (
          health.value.map((bot) => (
            <HealthRows
              key={bot.botId}
              bot={bot}
              environmentId={environmentId}
              host={label}
              reload={health.reload}
            />
          ))
        ) : (
          <MSection>
            <MRow
              title={
                health.error
                  ? isMatterBotsUnreachable(health.error)
                    ? gt`Host unreachable`
                    : gt`Couldn’t Load Health`
                  : gt`Checking host…`
              }
              subtitle={health.error ? describeBotError(health.error, gt) : undefined}
            />
          </MSection>
        ))}
    </>
  );
}

function HealthRows({
  bot,
  environmentId,
  host,
  reload,
}: {
  bot: MatterBotHealth;
  environmentId: EnvironmentId;
  host: string;
  reload: () => void;
}) {
  const gt = useGT();
  const root = useMatterRootNavigation();
  const cap = bot.cap;
  return (
    <>
      <MSection header={bot.name}>
        <MRow title={host} value={gt`Reachable`} />
        <MRow
          title={gt`Last run`}
          subtitle={bot.lastRun ? new Date(bot.lastRun.at).toLocaleString() : undefined}
          value={bot.lastRun ? runOutcome(bot.lastRun.outcome, gt) : gt`No runs yet`}
        />
        <MRow title={gt`Failures in 24 hours`} value={String(bot.failures24h)} />
        <MRow
          title={gt`Turns today (UTC)`}
          value={
            cap === null
              ? gt`${{ count: bot.turns }} · No cap`
              : gt`${{ count: bot.turns }} of ${{ cap }}`
          }
        />
        <MRow title={gt`Waiting for usage reset`} value={String(bot.parked.length)} />
        {bot.parked.map((r) => (
          <MRow
            key={r.id}
            title={r.title}
            subtitle={gt`Resumes ${{ time: new Date(r.resume).toLocaleString() }}`}
          />
        ))}
      </MSection>
      {bot.suggestions.length > 0 && (
        <MSection header={gt`Suggestions`}>
          {bot.suggestions.map((s) =>
            s.kind === "routine" ? (
              <MRow
                key={s.id}
                title={gt`Review paused routine`}
                subtitle={s.title}
                onPress={() =>
                  root.navigate("BotRoutine", {
                    screen: "ScheduledTask",
                    params: { environmentId, taskId: ScheduledTaskId.make(s.id) },
                  })
                }
              />
            ) : (
              <MRow
                key="cap"
                title={gt`Raise the daily cap`}
                subtitle={gt`Allow one more turn per day`}
                onPress={() => {
                  if (cap === null) return;
                  Dialog.confirm({
                    title: gt`Raise the daily cap?`,
                    message: gt`Allow ${{ name: bot.name }} up to ${{ count: cap + 1 }} turns per day.`,
                    cancelText: gt`Cancel`,
                    confirmText: gt`Raise Cap`,
                    onConfirm: () =>
                      matterBotsActions
                        .update(environmentId, bot.botId, { usageCap: cap + 1 })
                        .then(reload)
                        .catch((error) =>
                          Dialog.alert(gt`Couldn’t Save the Bot`, describeBotError(error, gt)),
                        ),
                  });
                }}
              />
            ),
          )}
        </MSection>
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
