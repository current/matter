import { confirmedSession } from "@t3tools/client-runtime/state/session";
import { useAtomValue } from "@effect/atom-react";
import { useIsFocused } from "@react-navigation/native";
import { botDayDueCount } from "@t3tools/client-runtime/matter/bot-health";
import { buildBotDayBrief, type BotDayRow } from "@t3tools/client-runtime/matter/bot-watch";
import { AuthOrchestrationReadScope } from "@t3tools/contracts/auth";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import { MatterBotWithActivity } from "@t3tools/contracts/matterNativeBots";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as Atom from "effect/reactivity/Atom";
import { msg, useGT, useMessages } from "gt-react-native";
import { useEffect, useLayoutEffect, useRef, useState } from "react";

import { isAppActive, useAppActive } from "../../../../lib/appState";
import { useDeadlinePassed, useNowAfter, useNowMinuteMs } from "../../../../lib/clock";
import { useStableCallback } from "../../../../lib/useStableCallback";
import { appAtomRegistry } from "../../../../state/atom-registry";
import { useVisibleThreadShells } from "../../../../state/entities";
import { environmentPresentations } from "../../../../state/presentation";
import { useEnvironmentQuery } from "../../../../state/query";
import { serverEnvironment } from "../../../../state/server";
import { environmentSession, sessionHasScope } from "../../../../state/session";
import { environmentShell } from "../../../../state/shell";
import { environmentThreadShells, startOpeningEnvironmentThread } from "../../../../state/threads";
import { decodeTaskList } from "../../tasks/matterTasksWire";
import { matterBotsRequest, type MachineBot } from "../api/matterBots";
import { useMatterNavigation, useMatterRootNavigation } from "../navigation/matterRoutes";
import { useOpenChat } from "../navigation/useOpenChat";
import { MRow, MSection, type MRowIcon } from "../ui/MList";
import { MatterColors } from "../ui/tokens";
import { useRoutineReviews } from "./botRoutineReviews";
import { botWatchSummary, routineReviewKey } from "./botWatchSummary";

type Machine = { readonly value: EnvironmentId; readonly label: string };

/** What the bots have today, a section for each machine. */
export function BotDayBrief({
  machines,
  bots,
  generation,
}: {
  machines: readonly Machine[];
  bots: readonly MachineBot[];
  generation: number;
}) {
  return machines.map((machine) => (
    <OpenBrief
      key={machine.value}
      machine={machine}
      several={machines.length > 1}
      generation={generation}
      bots={bots}
    />
  ));
}

const briefSession = Atom.family((id: EnvironmentId) =>
  Atom.make((get) => {
    const host = get(environmentPresentations.presentationAtom(id));
    if (!host?.entry.enabled || host.connection.phase !== "connected") return null;
    const result = get(environmentSession.sessionStateAtom(id));
    const session = confirmedSession(result);
    if (
      !session?.sessionId ||
      !sessionHasScope(result, AuthOrchestrationReadScope) ||
      get(environmentShell.stateValueAtom(id)).status !== "live"
    )
      return null;
    const prepared = Option.getOrNull(get(environmentSession.preparedConnectionValueAtom(id)));
    return prepared?.environmentId === id && prepared.httpBaseUrl.trim()
      ? JSON.stringify([session.sessionId, prepared.httpBaseUrl])
      : null;
  }),
);

function currentSession(id: EnvironmentId, session: string) {
  if (!isAppActive() || appAtomRegistry.get(briefSession(id)) !== session) return false;
  const live = appAtomRegistry.get(environmentSession.sessionStateValueAtom(id));
  return !!live && (!live.expiresAt || live.expiresAt.epochMilliseconds > Date.now());
}

function OpenBrief({
  machine,
  several,
  bots,
  generation,
}: {
  machine: Machine;
  several: boolean;
  bots: readonly MachineBot[];
  generation: number;
}) {
  const revision = bots
    .filter((entry) => entry.environmentId === machine.value)
    .map(({ bot }) => [bot.id, bot.name, bot.mainThreadId, bot.projectId, bot.enabled]);
  return (
    <MachineBrief
      key={JSON.stringify([machine.value, generation, revision])}
      machine={machine}
      several={several}
    />
  );
}

function MachineBrief({ machine, several }: { machine: Machine; several: boolean }) {
  const gt = useGT();
  const id = machine.value;
  const live = useAtomValue(briefSession(id));
  // Rows stay up while away or reconnecting: a shorter page would scroll the list by itself.
  const [held, setHeld] = useState(live);
  if (live !== null && live !== held) setHeld(live);
  const session = live ?? held;
  const connected = useAtomValue(
    environmentPresentations.presentationAtom(id),
    (host) => host?.connection.phase === "connected",
  );
  const focused = useIsFocused();
  const active = useAppActive();
  const expiresAt = useAtomValue(
    environmentSession.sessionStateValueAtom(id),
    (state) => state?.expiresAt?.epochMilliseconds ?? null,
  );
  const expired = useDeadlinePassed(expiresAt);
  const supportsRoutines = useAtomValue(
    environmentPresentations.presentationAtom(id),
    (host) => host?.serverConfig?.environment.capabilities.scheduledTaskThreadModes === true,
  );
  const nowMs = useNowAfter(useNowMinuteMs());
  const day = new Date(nowMs).setHours(0, 0, 0, 0);
  const [attempt, retry] = useState(0);
  return session && !expired ? (
    <BriefData
      key={JSON.stringify([session, day, attempt])}
      environmentId={id}
      session={session}
      showing={focused && active && live !== null}
      nowMs={nowMs}
      label={several ? machine.label : null}
      supportsRoutines={supportsRoutines}
      reload={() => retry((n) => n + 1)}
    />
  ) : !connected ? null : (
    <MSection header={gt`Today`} captionInk={MatterColors.secondaryInk}>
      <MRow title={gt`Today is unavailable on ${{ machine: machine.label }}.`} />
    </MSection>
  );
}

const decodeRoster = Schema.decodeUnknownSync(
  Schema.Struct({ bots: Schema.Array(MatterBotWithActivity) }),
);
function readRoster(body: unknown) {
  return decodeRoster(body).bots.filter((bot) => bot.archivedAt === null);
}

type BriefProps = {
  environmentId: EnvironmentId;
  session: string;
  /** False while the page or the app is away; coming back reads again under the last rows. */
  showing: boolean;
  nowMs: number;
  label: string | null;
  supportsRoutines: boolean;
  reload: () => void;
};

function useBriefRead<T>(
  { environmentId, session, showing }: BriefProps,
  path: string,
  decode: (body: unknown) => T,
  enabled = true,
) {
  const navigation = useMatterNavigation();
  const [value, setValue] = useState<T | null>();
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Abort this session’s read on collapse, blur or a change of machine.
  useEffect(() => {
    if (!enabled || !showing || !navigation.isFocused() || !currentSession(environmentId, session))
      return;
    const abort = new AbortController();
    void matterBotsRequest<unknown>(environmentId, { method: "GET", path, signal: abort.signal })
      .then(decode)
      .catch(() => null)
      .then((answer) => {
        if (
          !abort.signal.aborted &&
          navigation.isFocused() &&
          currentSession(environmentId, session)
        )
          setValue((last) => answer ?? last ?? null);
      });
    return () => abort.abort();
  }, [navigation, environmentId, session, showing, path, decode, enabled]);
  return value;
}

function BriefData(props: BriefProps) {
  const gt = useGT();
  const m = useMessages();
  const { environmentId, session, nowMs, label, supportsRoutines, reload } = props;
  const navigation = useMatterNavigation();
  const root = useMatterRootNavigation();
  const openChat = useOpenChat();
  const shells = useVisibleThreadShells();
  const reviews = useRoutineReviews();
  const bots = useBriefRead(props, "/api/mattr/native-bots", readRoster);
  const ready = bots?.some((bot) => bot.enabled && bot.mainThreadId !== null) === true;
  const tasks = useBriefRead(props, "/api/mattr/tasks", decodeTaskList, ready);
  // The editor keeps this stream warm for five minutes. Give the brief its own uncached lifetime.
  const [stream] = useState(() =>
    serverEnvironment.scheduledTasksLive({ environmentId, input: {} }).pipe(Atom.setIdleTTL(0)),
  );
  const live = useEnvironmentQuery(ready && supportsRoutines ? stream : null);
  const routines = live.isSuccess ? (live.data?.tasks ?? null) : null;
  const [limit, setLimit] = useState(5);
  const [timeZone] = useState(() => new Intl.DateTimeFormat().resolvedOptions().timeZone);
  const rows = buildBotDayBrief({
    environmentId,
    nowMs,
    timeZone,
    bots: bots ?? [],
    shells: shells.filter((shell) => shell.environmentId === environmentId),
    routines,
    tasks: tasks ?? null,
    isReviewed: (task, source) => {
      const botId = task.botId;
      if (!botId || !reviews.size) return false;
      return botWatchSummary(task, m).problems.some((problem) => {
        if ((problem.kind === "turn") !== (source === "turn")) return false;
        const key = routineReviewKey(environmentId, botId, task, problem);
        return key !== null && reviews.has(key);
      });
    },
  });
  const mounted = useRef(false);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- a native press can outlive the selected machine while the roster stays focused
  useLayoutEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);
  const open = useStableCallback((target: BotDayRow) => {
    if (
      !mounted.current ||
      !navigation.isFocused() ||
      !currentSession(environmentId, session) ||
      !rows.some(
        (row) =>
          row.key === target.key &&
          row.threadId === target.threadId &&
          row.botId === target.botId &&
          row.routineId === target.routineId,
      )
    )
      return;
    const current = appAtomRegistry.get(environmentThreadShells.visibleThreadShellsAtom);
    if (current !== shells) return;
    if (target.routineId !== null) {
      const latest = appAtomRegistry.get(stream);
      if (latest._tag !== "Success" || latest.value.tasks !== routines) return;
      root.navigate("BotRoutine", {
        screen: "ScheduledTask",
        params: { environmentId, taskId: target.routineId },
      });
    } else {
      startOpeningEnvironmentThread(environmentId, target.threadId);
      openChat({ environmentId, threadId: target.threadId });
    }
  });

  const pending =
    bots === undefined ||
    (ready && (tasks === undefined || (supportsRoutines && !live.isSuccess && live.isPending)));
  const coverage = [
    ready && !routines && !live.isPending && gt`Routines unavailable`,
    ready && tasks === null && gt`Task deadlines unavailable`,
  ]
    .filter(Boolean)
    .join(" · ");
  const due = botDayDueCount(rows);
  return (
    <MSection
      header={[
        label ? gt`Today on ${{ computer: label }}` : gt`Today`,
        due > 0 && gt`${{ count: due }} due`,
      ]
        .filter(Boolean)
        .join(" · ")}
      captionInk={MatterColors.secondaryInk}
      footer={coverage || undefined}
    >
      {rows.slice(0, limit).map((row) => {
        const status =
          row.kind === "running" && row.routineId ? gt`Awaiting reply` : m(kinds[row.kind][1]);
        const time = row.at && formatTime(row.at, nowMs);
        const started =
          row.routineId &&
          (row.kind === "replyFailed" || row.kind === "completed" || row.kind === "running");
        const subtitle = [
          status,
          row.botName !== row.title && row.botName,
          time && started ? gt`Started ${{ time }}` : time,
          row.linkedChatTitle !== row.botName &&
            row.linkedChatTitle !== row.title &&
            row.linkedChatTitle,
        ]
          .filter(Boolean)
          .join(" · ");
        return (
          <MRow
            key={row.key}
            icon={kinds[row.kind][0]}
            title={row.title}
            subtitle={subtitle}
            value={row.linkedChatTitle ? gt`Open Chat` : null}
            detailColor="secondaryInk"
            accessibilityHint={row.routineId ? gt`Opens a routine for review.` : gt`Open Chat`}
            onPress={() => open(row)}
          />
        );
      })}
      {rows.length > 5 ? (
        <MRow
          title={rows.length > limit ? gt`Show more` : gt`Show less`}
          onPress={() => setLimit(rows.length > limit ? limit + 10 : 5)}
          action
          accessory="none"
        />
      ) : null}
      {pending ? (
        <MRow title={gt`Loading…`} accessory="spinner" />
      ) : bots === null ? (
        <MRow
          title={gt`Couldn’t Load Bots`}
          value={gt`Try Again`}
          detailColor="secondaryInk"
          onPress={reload}
          accessory="none"
        />
      ) : !rows.length ? (
        <MRow
          icon={{ name: "calendar" }}
          title={gt`Nothing to show today`}
          subtitle={gt`Decisions, deadlines and activity from visible bot chats appear here.`}
          detailColor="secondaryInk"
        />
      ) : null}
    </MSection>
  );
}

/** The Mac's glyph and words for each kind of row. */
const kinds = {
  approval: [{ glyph: "permission" }, msg("Needs your approval")],
  input: [{ name: "questionmark.circle" }, msg("Needs your input")],
  plan: [{ glyph: "plan" }, msg("Plan ready for review")],
  missed: [{ glyph: "error" }, msg("Missed run")],
  checkFailed: [{ glyph: "error" }, msg("Check failed")],
  replyFailed: [{ glyph: "error" }, msg("Reply failed")],
  overdue: [{ glyph: "error" }, msg("Overdue")],
  dueToday: [{ name: "calendar" }, msg("Due today")],
  upcoming: [{ name: "calendar" }, msg("Due soon")],
  recovered: [{ glyph: "done" }, msg("Check recovered")],
  running: [{ glyph: "automations" }, msg("Running")],
  completed: [{ glyph: "done" }, msg("Completed")],
  nextRun: [{ glyph: "automations" }, msg("Next run")],
  nextCheck: [{ glyph: "automations" }, msg("Next check")],
} satisfies Record<BotDayRow["kind"], readonly [MRowIcon, string]>;

export function formatTime(at: string, nowMs: number) {
  if (at.length === 10) {
    return new Date(at + "T12:00:00").toLocaleDateString([], { month: "short", day: "numeric" });
  }
  const date = new Date(at);
  return date.toLocaleString(
    [],
    date.toDateString() === new Date(nowMs).toDateString()
      ? { timeStyle: "short" }
      : { dateStyle: "medium", timeStyle: "short" },
  );
}
