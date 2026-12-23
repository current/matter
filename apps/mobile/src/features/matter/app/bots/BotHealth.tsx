import { useIsFocused } from "@react-navigation/native";
import { botHealthProblems, botPausedRoutines } from "@t3tools/client-runtime/matter/bot-health";
import type { EnvironmentId, MatterBotHealth, MatterRetiredBot } from "@t3tools/contracts";
import { ScheduledTaskId } from "@t3tools/contracts";
import { part, plural, useGT } from "gt-react-native";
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

type Machine = { readonly value: EnvironmentId; readonly label: string };

/** Whether the bots are well, a section for each machine: its state, then anything to look into. */
export function BotHealth({
  machines,
  hasBots,
  generation,
}: {
  machines: readonly Machine[];
  /** Whether a machine's bots are listed above, which its health then speaks for. */
  hasBots: (id: EnvironmentId) => boolean;
  generation: number;
}) {
  return machines.map((machine) => (
    <MachineHealth
      key={machine.value}
      several={machines.length > 1}
      environmentId={machine.value}
      label={machine.label}
      listed={hasBots(machine.value)}
      generation={generation}
    />
  ));
}

function MachineHealth({
  several,
  environmentId,
  label,
  listed,
  generation,
}: {
  several: boolean;
  environmentId: EnvironmentId;
  label: string;
  listed: boolean;
  generation: number;
}) {
  const gt = useGT();
  const root = useMatterRootNavigation();
  const [expanded, setExpanded] = useState(false);
  const [reviewCap, setReviewCap] = useState<{
    id: string;
    name: string;
    cap: number;
    next: number;
  } | null>(null);
  // Coming back to the page asks again; the last answer stands meanwhile.
  const { value, error, reload } = useBotRequest(
    () => matterBotsActions.health(environmentId),
    useIsFocused(),
    `${environmentId}:${generation}`,
  );
  const bots = value?.health ?? [];
  const problems = botHealthProblems(bots);
  const retired = value?.restore?.environmentId === environmentId ? value.restore.bots : [];
  if (!listed && bots.length === 0 && retired.length === 0) return null;
  const review = (id: string) =>
    root.navigate("BotRoutine", {
      screen: "ScheduledTask",
      params: { environmentId, taskId: ScheduledTaskId.make(id) },
    });
  return (
    <>
      <MSection
        captionInk={MatterColors.secondaryInk}
        header={[gt({ context: "whether the bots are well" })`Health`, several && label]
          .filter(Boolean)
          .join(" · ")}
      >
        <MRow
          detailColor="secondaryInk"
          title={
            error
              ? isMatterBotsUnreachable(error)
                ? gt`Host unreachable`
                : gt`Couldn’t Load Health`
              : !value
                ? gt`Checking host…`
                : problems.length === 0
                  ? gt`All Healthy`
                  : gt`${plural(
                      { count: problems.length },
                      {
                        one: part`${{ count: problems.length }} thing to look into`,
                        other: part`${{ count: problems.length }} things to look into`,
                      },
                    )}`
          }
          subtitle={error ? describeBotError(error, gt) : several ? undefined : label}
          icon={
            value && problems.length === 0
              ? { name: "checkmark", tile: MatterColors.green }
              : {
                  name: "heart.fill",
                  tile: error || value ? MatterColors.orange : MatterColors.gray,
                }
          }
          value={error ? gt`Try Again` : bots.length ? (expanded ? gt`Hide` : gt`Show`) : undefined}
          accessory="none"
          {...(error
            ? { onPress: reload }
            : bots.length
              ? { onPress: () => setExpanded(!expanded) }
              : {})}
        />
        {problems.map((problem) => {
          const { bot } = problem;
          switch (problem.kind) {
            case "failures":
              return (
                <MRow
                  detailColor="secondaryInk"
                  key={`failures:${bot.botId}`}
                  title={bot.name}
                  subtitle={gt`${{ count: problem.count }} failed in 24 hours`}
                />
              );
            case "cap":
              return (
                <MRow
                  detailColor="secondaryInk"
                  key={`cap:${bot.botId}`}
                  title={gt`Raise the daily cap`}
                  subtitle={gt`${plural({ cap: problem.cap }, { one: part`${{ name: bot.name }} reached its daily cap of ${{ cap: problem.cap }} turn.`, other: part`${{ name: bot.name }} reached its daily cap of ${{ cap: problem.cap }} turns.` })}`}
                  onPress={() =>
                    setReviewCap({
                      id: bot.botId,
                      name: bot.name,
                      cap: problem.cap,
                      next: problem.raiseTo,
                    })
                  }
                />
              );
            case "parked":
              return (
                <MRow
                  detailColor="secondaryInk"
                  key={`parked:${problem.routineId}`}
                  title={gt`${{ name: bot.name }} · ${{ routine: problem.routine }}`}
                  subtitle={gt`Waiting for a usage reset. Resumes ${{ time: new Date(problem.resume).toLocaleString() }}`}
                  onPress={() => review(problem.routineId)}
                />
              );
          }
        })}
        {botPausedRoutines(bots).map(({ bot, id, title }) => (
          <MRow
            detailColor="secondaryInk"
            key={id}
            title={gt`Review paused routine`}
            subtitle={[bot.name, title].join(" · ")}
            onPress={() => review(id)}
          />
        ))}
      </MSection>
      {expanded ? bots.map((bot) => <HealthRows key={bot.botId} bot={bot} />) : null}
      {retired.length > 0 ? (
        <RetiredBots environmentId={environmentId} label={label} bots={retired} reload={reload} />
      ) : null}
      {reviewCap ? (
        <BotActionConfirmation
          title={gt`Raise the daily cap?`}
          message={gt`Raise the daily cap for ${{ name: reviewCap.name }} from ${{ cap: reviewCap.cap }} to ${{ next: reviewCap.next }} turns?`}
          confirmText={gt`Raise Cap`}
          onCancel={() => setReviewCap(null)}
          onConfirm={() => {
            setReviewCap(null);
            void matterBotsActions
              .update(environmentId, reviewCap.id, { usageCap: reviewCap.next })
              .then(reload)
              .catch((error) =>
                Dialog.alert(gt`Couldn’t Save the Bot`, describeBotError(error, gt)),
              );
          }}
        />
      ) : null}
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

function HealthRows({ bot }: { bot: MatterBotHealth }) {
  const gt = useGT();
  const { cap } = bot;
  return (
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
    </MSection>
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
