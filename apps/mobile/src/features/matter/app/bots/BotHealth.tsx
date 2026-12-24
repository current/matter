import { useIsFocused } from "@react-navigation/native";
import { botHealthProblems, botPausedRoutines } from "@t3tools/client-runtime/matter/bot-health";
import type { EnvironmentId, MatterBotHealth, MatterRetiredBot } from "@t3tools/contracts";
import { ScheduledTaskId } from "@t3tools/contracts";
import { part, plural, useGT } from "gt-react-native";
import { useState } from "react";
import * as Dialog from "../../../../components/ui/Dialog";
import { matterBotsActions, isMatterBotsRequestError } from "../api/matterBots";
import { useMatterRootNavigation } from "../navigation/matterRoutes";
import { MatterColors } from "../ui/tokens";
import { MRow, MSection } from "../ui/MList";
import { useNowMinuteMs } from "../../../../lib/clock";
import { StatusPill } from "../chat/cards/bot/botCardParts";
import { formatTime } from "./BotDayBrief";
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
      environmentId={machine.value}
      label={machine.label}
      listed={hasBots(machine.value)}
      generation={generation}
    />
  ));
}

function MachineHealth({
  environmentId,
  label,
  listed,
  generation,
}: {
  environmentId: EnvironmentId;
  label: string;
  listed: boolean;
  generation: number;
}) {
  const gt = useGT();
  const root = useMatterRootNavigation();
  const nowMs = useNowMinuteMs();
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
  const runs = (bot: MatterBotHealth) =>
    [
      bot.lastRun ? gt`Last run ${{ time: formatTime(bot.lastRun.at, nowMs) }}` : gt`No runs yet`,
      bot.cap === null
        ? gt`${plural(
            { count: bot.turns },
            {
              one: part`${{ count: bot.turns }} turn today`,
              other: part`${{ count: bot.turns }} turns today`,
            },
          )}`
        : gt`${plural({ cap: bot.cap }, { one: part`${{ count: bot.turns }} of ${{ cap: bot.cap }} turn today`, other: part`${{ count: bot.turns }} of ${{ cap: bot.cap }} turns today` })}`,
    ].join(" · ");
  const review = (id: string) =>
    root.navigate("BotRoutine", {
      screen: "ScheduledTask",
      params: { environmentId, taskId: ScheduledTaskId.make(id) },
    });
  return (
    <>
      <MSection
        captionInk={MatterColors.secondaryInk}
        header={gt({ context: "whether the bots are well" })`Health`}
      >
        <MRow
          title={label}
          subtitle={error ? describeBotError(error, gt) : undefined}
          detailColor="secondaryInk"
          value={!error && !value ? gt`Checking…` : undefined}
          accessory={
            error ? (
              <StatusPill label={gt`Health unavailable`} tone="warning" />
            ) : value && problems.length === 0 ? (
              <StatusPill label={gt`All healthy`} tone="success" />
            ) : undefined
          }
        />
        {error ? <MRow title={gt`Retry`} onPress={reload} action accessory="none" /> : null}
        {problems.map((problem) => {
          const { bot } = problem;
          switch (problem.kind) {
            case "failures":
              return (
                <MRow
                  key={`failures:${bot.botId}`}
                  title={bot.name}
                  icon={{ glyph: "error", tone: "failed" }}
                  detailColor="secondaryInk"
                  subtitle={gt`${{ count: problem.count }} failed in 24 hours`}
                />
              );
            case "cap":
              return (
                <MRow
                  key={`cap:${bot.botId}`}
                  title={bot.name}
                  icon={{ glyph: "usageLimits", tone: "needs" }}
                  detailColor="secondaryInk"
                  subtitle={gt`Reached its daily cap of ${{ cap: problem.cap }}. It resets at midnight UTC.`}
                  accessibilityHint={gt`Raise Cap`}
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
                  icon={{ glyph: "usageLimits", tone: "needs" }}
                  key={`parked:${problem.routineId}`}
                  title={gt`${{ name: bot.name }} · ${{ routine: problem.routine }}`}
                  subtitle={gt`Waiting for a usage reset. Resumes ${{ time: formatTime(problem.resume, nowMs) }}`}
                  onPress={() => review(problem.routineId)}
                />
              );
          }
        })}
        {botPausedRoutines(bots).map(({ bot, id, title }) => (
          <MRow
            detailColor="secondaryInk"
            key={id}
            icon={{ glyph: "automations" }}
            title={gt`${{ name: bot.name }} · ${{ routine: title }}`}
            subtitle={gt`Paused routine`}
            onPress={() => review(id)}
          />
        ))}
        {expanded
          ? bots.map((bot) => (
              <MRow
                key={`runs:${bot.botId}`}
                title={bot.name}
                subtitle={runs(bot)}
                detailColor="secondaryInk"
              />
            ))
          : null}
        {bots.length > 0 ? (
          <MRow
            title={expanded ? gt`Show less` : gt`Show more`}
            onPress={() => setExpanded(!expanded)}
            action
            accessory="none"
          />
        ) : null}
      </MSection>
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
