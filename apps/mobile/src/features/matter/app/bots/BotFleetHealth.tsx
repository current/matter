import type { EnvironmentId, MatterBotHealth, MatterRetiredBot } from "@t3tools/contracts";
import { ScheduledTaskId } from "@t3tools/contracts";
import { useGT } from "gt-react-native";
import { useState } from "react";
import * as Dialog from "../../../../components/ui/Dialog";
import {
  matterBotsActions,
  isMatterBotsRequestError,
  isMatterBotsUnreachable,
} from "../api/matterBots";
import { useMatterRootNavigation } from "../navigation/matterRoutes";
import { MatterColors } from "../ui/tokens";
import { MRow, MSection } from "../ui/MList";
import { BotActionConfirmation } from "./BotActionConfirmation";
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
  const retired =
    health.value?.restore?.environmentId === environmentId ? health.value.restore.bots : undefined;
  return (
    <>
      <MSection captionInk={MatterColors.secondaryInk} header={gt`Fleet health`}>
        <MRow
          detailColor="secondaryInk"
          title={label}
          subtitle={expanded && health.value ? gt`Reachable` : undefined}
          value={expanded ? gt`Hide` : gt`Show`}
          onPress={() => setExpanded(!expanded)}
        />
      </MSection>
      {expanded && retired && retired.length > 0 && (
        <RetiredBots
          environmentId={environmentId}
          label={label}
          bots={retired}
          reload={health.reload}
        />
      )}
      {expanded &&
        (health.value ? (
          health.value.health.length === 0 ? (
            <MSection>
              <MRow title={gt`No bots in Crew on this host`} />
            </MSection>
          ) : (
            health.value.health.map((bot) => (
              <HealthRows
                key={bot.botId}
                bot={bot}
                environmentId={environmentId}
                reload={health.reload}
              />
            ))
          )
        ) : (
          <MSection>
            <MRow
              detailColor="secondaryInk"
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

function RetiredBots({
  environmentId,
  label,
  bots,
  reload,
}: {
  environmentId: EnvironmentId;
  label: string;
  bots: readonly MatterRetiredBot[];
  reload: () => void;
}) {
  const gt = useGT();
  const [expanded, setExpanded] = useState(false);
  const [selected, setSelected] = useState<MatterRetiredBot | null>(null);
  const [restoring, setRestoring] = useState<string | null>(null);
  const restore = async (bot: MatterRetiredBot) => {
    setSelected(null);
    setRestoring(bot.id);
    try {
      await matterBotsActions.restore(bot.id, {
        environmentId,
        expectedArchivedAt: bot.archivedAt,
      });
      void matterBotsActions.refresh();
      Dialog.alert(
        gt`Bot Restored`,
        gt`${{ name: bot.name }} is paused. Review access before resuming.`,
      );
    } catch (error) {
      Dialog.alert(
        gt`Couldn’t Restore Bot`,
        isMatterBotsRequestError(error) && error.status === 409
          ? gt`The bot changed or its handle is taken. Check the refreshed list.`
          : describeBotError(error, gt),
      );
    }
    setRestoring(null);
    reload();
  };
  return (
    <>
      <MSection>
        <MRow
          title={gt`Retired Bots (${{ count: bots.length }})`}
          value={expanded ? gt`Hide` : gt`Show`}
          onPress={() => setExpanded(!expanded)}
        />
        {expanded &&
          bots.map((bot) => (
            <MRow
              key={bot.id}
              title={bot.name}
              subtitle={gt`@${{ handle: bot.handle }} · Retired ${{ date: new Date(bot.archivedAt).toLocaleDateString() }}`}
              value={restoring === bot.id ? gt`Restoring…` : gt`Restore…`}
              disabled={restoring !== null}
              accessory="none"
              onPress={() => setSelected(bot)}
            />
          ))}
      </MSection>
      {selected && (
        <BotActionConfirmation
          title={gt`Restore ${{ name: selected.name }}?`}
          message={gt`@${{ handle: selected.handle }} will stay paused on ${{ host: label }}. Its chat, memory, artifacts and settings are kept. Review permissions, connections and routines before you resume it manually.`}
          confirmText={gt`Restore Paused`}
          onCancel={() => setSelected(null)}
          onConfirm={() => void restore(selected)}
        />
      )}
    </>
  );
}

function HealthRows({
  bot,
  environmentId,
  reload,
}: {
  bot: MatterBotHealth;
  environmentId: EnvironmentId;
  reload: () => void;
}) {
  const gt = useGT();
  const root = useMatterRootNavigation();
  const cap = bot.cap;
  const [reviewCap, setReviewCap] = useState<number | null>(null);
  return (
    <>
      <MSection captionInk={MatterColors.secondaryInk} header={bot.name}>
        <MRow
          detailColor="secondaryInk"
          title={gt`Last run`}
          subtitle={bot.lastRun ? new Date(bot.lastRun.at).toLocaleString() : undefined}
          value={bot.lastRun ? runOutcome(bot.lastRun.outcome, gt) : gt`No runs yet`}
        />
        <MRow
          detailColor="secondaryInk"
          title={gt`Failures in 24 hours`}
          value={String(bot.failures24h)}
        />
        <MRow
          detailColor="secondaryInk"
          title={gt`Turns today (UTC)`}
          value={
            cap === null
              ? gt`${{ count: bot.turns }} · No cap`
              : gt`${{ count: bot.turns }} of ${{ cap }}`
          }
        />
        <MRow
          detailColor="secondaryInk"
          title={gt`Waiting for usage reset`}
          value={String(bot.parked.length)}
        />
        {bot.parked.map((r) => (
          <MRow
            detailColor="secondaryInk"
            key={r.id}
            title={r.title}
            subtitle={gt`Resumes ${{ time: new Date(r.resume).toLocaleString() }}`}
          />
        ))}
      </MSection>
      {bot.suggestions.length > 0 && (
        <MSection captionInk={MatterColors.secondaryInk} header={gt`Suggestions`}>
          {bot.suggestions.map((s) =>
            s.kind === "routine" ? (
              <MRow
                detailColor="secondaryInk"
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
                detailColor="secondaryInk"
                key="cap"
                title={gt`Raise the daily cap`}
                subtitle={gt`${{ name: bot.name }} reached its daily cap of ${{ cap: cap ?? 0 }} turns.`}
                onPress={() => setReviewCap(cap)}
              />
            ),
          )}
        </MSection>
      )}
      {reviewCap !== null && reviewCap === cap && (
        <BotActionConfirmation
          title={gt`Raise the daily cap?`}
          message={gt`Raise the daily cap for ${{ name: bot.name }} from ${{ cap }} to ${{ next: cap + 1 }} turns?`}
          confirmText={gt`Raise Cap`}
          onCancel={() => setReviewCap(null)}
          onConfirm={() => {
            setReviewCap(null);
            void matterBotsActions
              .update(environmentId, bot.botId, { usageCap: cap + 1 })
              .then(reload)
              .catch((error) =>
                Dialog.alert(gt`Couldn’t Save the Bot`, describeBotError(error, gt)),
              );
          }}
        />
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
