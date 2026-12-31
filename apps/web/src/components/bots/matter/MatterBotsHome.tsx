/* oxlint-disable shadcn/no-unknown-classes -- mk-row and mk-pill come from matter/kit.css. */
import { useAtomValue } from "@effect/atom-react";
import {
  botHealthProblems,
  botPausedRoutines,
  type BotHealthProblem,
} from "@t3tools/client-runtime/matter/bot-health";
import { revisionedQuery } from "@t3tools/client-runtime/state/revisionedQuery";
import { ScheduledTaskId, type EnvironmentId } from "@t3tools/contracts/baseSchemas";
import type {
  MatterBotFleetHealthResponse,
  MatterBotHealth,
  MatterRetiredBot,
} from "@t3tools/contracts/matterNativeBots";
import { Link } from "@tanstack/react-router";
import * as Cause from "effect/Cause";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as Atom from "effect/reactivity/Atom";
import { part, plural, useGT, useMessages } from "gt-react";
import { ChevronRightIcon } from "lucide-react";
import { useState, type ReactNode } from "react";

import { MatterApiError, matterApiConfigFor, useMatterApiConfig } from "../../../addons/matterApi";
import { requestConfirmDialog } from "../../../confirmDialog";
import { environmentCatalog } from "../../../connection/catalog";
import { useNowMinute } from "../../../hooks/useNowMinute";
import { useClientSettings } from "../../../hooks/useSettings";
import { environmentIdsKey } from "../../../state/environmentAtomList";
import { useEnvironments, type EnvironmentPresentation } from "../../../state/environments";
import { environmentPresentations } from "../../../state/presentation";
import { environmentSession, readPreparedConnection } from "../../../state/session";
import { useAtomCommand } from "../../../state/use-atom-command";
import { formatDayAwareTimestamp } from "../../../timestampFormat";
import { MatterInsetPage } from "../../MatterInsetPage";
import type { CrewRow } from "../../sidebar/matter/MatterCrewBots";
import { useCrewBots } from "../../sidebar/matter/MatterRailParts";
import { SettingsRow, SettingsSection } from "../../settings/settingsLayout";
import { Button } from "../../ui/button";
import { toastManager } from "../../ui/toast";
import { WorkspacePageContainer } from "../../WorkspacePageContainer";
import { BotAvatar } from "../BotAvatarRenderer";
import { refreshBotsSnapshot } from "../botsStore";
import { MatterBotDay } from "./MatterBotDay";
import { MatterBotHostUnavailable } from "./MatterBotHostUnavailable";
import { matterBotLink, useMatterBotHostsState } from "./matterBotHosts";
import {
  bumpMatterBots,
  isMatterBotConflict,
  matterBotErrorMessage,
  matterBotsApi,
  useMatterBotsRevision,
} from "./matterBotsApi";
import { useBotDayHosts } from "./useBotDayHosts";

const isApiError = Schema.is(MatterApiError);

const connected = Atom.family((id: EnvironmentId) =>
  Atom.make(
    (get) => get(environmentPresentations.presentationAtom(id))?.connection.phase === "connected",
  ),
);

// Each computer answers for itself, so a slow one never holds back the others. Reopening the page
// asks again.
const hostHealth = Atom.family((id: EnvironmentId) =>
  Atom.make((get) => {
    const prepared = Option.getOrNull(get(environmentSession.preparedConnectionValueAtom(id)));
    if (!prepared || !get(connected(id))) return Effect.never;
    return Effect.promise((signal) =>
      matterBotsApi.health(
        matterApiConfigFor(prepared),
        AbortSignal.any([signal, AbortSignal.timeout(15_000)]),
      ),
    );
  }).pipe(Atom.setIdleTTL(0)),
);

const hostsHealth = Atom.family((key: string) => {
  const [revision, ids] = JSON.parse(key) as [string, string];
  return Atom.make((get) =>
    ids === ""
      ? []
      : (ids.split("\n") as EnvironmentId[]).map((id) =>
          get(revisionedQuery(hostHealth(id), revision)),
        ),
  );
});

interface HostHealth {
  readonly host: EnvironmentPresentation;
  readonly online: boolean;
  readonly loading: boolean;
  readonly error: unknown;
  readonly answer: MatterBotFleetHealthResponse | null;
}

/** Every bot with its state, what is due today and anything wrong, on one page. */
export function MatterBotsHome() {
  const gt = useGT();
  const crew = useCrewBots();
  const { roomHosts, openNewBot } = crew.native;
  const { environments } = useEnvironments();
  const enabled = new Set(roomHosts.map((host) => host.environmentId));
  // A connected computer without the add-on has no bots to look after. One that is away might.
  const hosts = environments.filter(
    (host) =>
      host.entry.enabled &&
      (enabled.has(host.environmentId) || host.connection.phase !== "connected"),
  );
  const revision = useMatterBotsRevision();
  const answers = useAtomValue(
    hostsHealth(
      JSON.stringify([
        String(revision),
        environmentIdsKey(hosts.map((host) => host.environmentId)),
      ]),
    ),
  );
  const health = hosts.map((host, index): HostHealth => {
    const result = answers[index];
    const online = host.connection.phase === "connected";
    const failure = result?._tag === "Failure" && !result.waiting ? result.cause : null;
    return {
      host,
      online,
      loading: online && (!result || result._tag === "Initial" || result.waiting),
      error: failure ? Cause.squash(failure) : null,
      answer: result ? Option.getOrNull(AsyncResult.value(result)) : null,
    };
  });
  const dayHosts = useBotDayHosts(roomHosts, Date.parse(`${useNowMinute()}:00Z`));
  const primaryConfig = useMatterApiConfig();
  const refresh = () => {
    if (primaryConfig) refreshBotsSnapshot(primaryConfig);
    bumpMatterBots();
  };
  const available = useMatterBotHostsState();
  if (crew.rows.length === 0 && available.status !== "enabled")
    return <MatterBotHostUnavailable host={available} />;
  return (
    <MatterInsetPage
      label={gt`Bots`}
      breadcrumb={gt`Bots`}
      actions={
        <>
          <Button size="xs" variant="outline" onClick={refresh}>{gt`Refresh`}</Button>
          {openNewBot ? (
            <Button size="xs" variant="outline" onClick={openNewBot}>{gt`New bot`}</Button>
          ) : null}
        </>
      }
    >
      <div data-mla-settings="" className="min-h-0 flex-1 overflow-y-auto">
        <WorkspacePageContainer width="readable" className="max-w-2xl gap-5">
          <BotList rows={crew.rows} loaded={crew.loaded} health={health} />
          <MatterBotDay hosts={dayHosts} roster={roomHosts} />
          <HealthSection health={health} />
        </WorkspacePageContainer>
      </div>
    </MatterInsetPage>
  );
}

function useWhen() {
  const messages = useMessages();
  const nowMs = Date.parse(`${useNowMinute()}:00.000Z`);
  const timestampFormat = useClientSettings((settings) => settings.timestampFormat);
  return (at: string) => formatDayAwareTimestamp(at, timestampFormat, nowMs, undefined, messages);
}

function BotList({
  rows,
  loaded,
  health,
}: {
  rows: readonly CrewRow[];
  loaded: boolean;
  health: readonly HostHealth[];
}) {
  const gt = useGT();
  const byBot = new Map(
    health.flatMap(({ host, answer }) =>
      (answer?.health ?? []).map((bot) => [`${host.environmentId}:${bot.botId}`, bot] as const),
    ),
  );
  const several = new Set(rows.map((row) => row.bot.accountScopeId)).size > 1;
  return (
    <SettingsSection title={gt`Bots`} hideTitle>
      {rows.length === 0 ? (
        <SettingsRow title={loaded ? gt`No bots yet` : gt`Loading…`} />
      ) : (
        <ul className="p-1.5">
          {rows.map((row) => (
            <BotListRow
              key={row.key}
              row={row}
              several={several}
              health={
                "environmentId" in row.bot
                  ? byBot.get(`${row.bot.environmentId}:${row.bot.remoteBotId}`)
                  : undefined
              }
            />
          ))}
        </ul>
      )}
    </SettingsSection>
  );
}

function BotListRow({
  row,
  several,
  health,
}: {
  row: CrewRow;
  several: boolean;
  health: MatterBotHealth | undefined;
}) {
  const gt = useGT();
  const when = useWhen();
  const { bot } = row;
  const native = "environmentId" in bot ? bot : null;
  const away = native?.disconnected === true;
  const state: [string, Tone] = away
    ? [gt`Disconnected`, null]
    : row.needsYou
      ? [gt`Needs you`, "warning"]
      : row.paused
        ? [gt({ context: "bot state" })`Paused`, null]
        : bot.status === "working"
          ? [gt`Working`, "success"]
          : bot.status === "error"
            ? [gt`Failed`, "danger"]
            : [gt({ context: "bot state: nothing running, can take work" })`Ready`, null];
  const detail = [
    several ? native?.hostLabel : null,
    ...(health && !away
      ? [
          health.lastRun ? gt`Last run ${{ time: when(health.lastRun.at) }}` : gt`No runs yet`,
          health.cap === null
            ? gt`${plural(
                { count: health.turns },
                {
                  one: part`${{ count: health.turns }} turn today`,
                  other: part`${{ count: health.turns }} turns today`,
                },
              )}`
            : gt`${plural({ cap: health.cap }, { one: part`${{ count: health.turns }} of ${{ cap: health.cap }} turn today`, other: part`${{ count: health.turns }} of ${{ cap: health.cap }} turns today` })}`,
        ]
      : []),
  ]
    .filter(Boolean)
    .join(" · ");
  const words = (
    <>
      <BotAvatar bot={bot} size={28} activity={bot.status} />
      <span className="flex min-w-0 flex-1 flex-col gap-0.5 py-1.5">
        <span className="truncate font-medium">{row.displayName}</span>
        {detail ? <span className="text-xs text-muted-foreground">{detail}</span> : null}
      </span>
      <Pill tone={state[1]}>{state[0]}</Pill>
      <ChevronRightIcon aria-hidden />
    </>
  );
  const className = "mk-row w-full focus-visible:outline-2 focus-visible:outline-ring";
  return (
    <li>
      {native ? (
        <Link {...matterBotLink(native)} className={className}>
          {words}
        </Link>
      ) : (
        <Link
          to="/bots/$providerId/$botId"
          params={{ providerId: bot.providerId, botId: bot.remoteBotId }}
          className={className}
        >
          {words}
        </Link>
      )}
    </li>
  );
}

function HealthSection({ health }: { health: readonly HostHealth[] }) {
  const gt = useGT();
  if (health.length === 0) return null;
  const several = health.length > 1;
  const settled = health.every(({ online, loading, error }) => online && !loading && !error);
  const problems = health.map(({ answer }) => botHealthProblems(answer?.health ?? []));
  return (
    <SettingsSection title={gt`Health`}>
      {settled && problems.every((list) => list.length === 0) ? (
        <SettingsRow
          title={health.map(({ host }) => host.label).join(", ")}
          control={<Pill tone="success">{gt`All healthy`}</Pill>}
        />
      ) : null}
      {health.map((item, index) => (
        <HostRows
          key={item.host.environmentId}
          item={item}
          problems={problems[index]!}
          computer={several ? item.host.label : null}
        />
      ))}
    </SettingsSection>
  );
}

function HostRows({
  item: { host, online, loading, error, answer },
  problems,
  computer,
}: {
  item: HostHealth;
  problems: readonly BotHealthProblem[];
  computer: string | null;
}) {
  const gt = useGT();
  const retryNow = useAtomCommand(environmentCatalog.retryNow);
  const { environmentId } = host;
  const fresh = online && !loading && !error;
  const off =
    isApiError(error) && (error.code === "disabled" || error.code === "provider_disabled");
  return (
    <>
      {!online ? (
        <SettingsRow
          title={host.label}
          control={
            <div className="flex flex-wrap items-center gap-2">
              <Pill tone="danger">{gt`Disconnected`}</Pill>
              <Button
                size="xs"
                variant="outline"
                disabled={host.connection.phase === "connecting"}
                onClick={() => void retryNow(environmentId)}
              >{gt`Reconnect`}</Button>
            </div>
          }
        />
      ) : error ? (
        <SettingsRow
          title={host.label}
          description={
            off ? gt`Matter Bots is turned off on this machine.` : matterBotErrorMessage(error)
          }
          control={
            off ? (
              <Pill tone={null}>{gt`Off`}</Pill>
            ) : (
              <Pill tone="warning">{gt`Health unavailable`}</Pill>
            )
          }
        />
      ) : loading && !answer ? (
        <SettingsRow
          title={host.label}
          control={<span className="text-sm text-muted-foreground">{gt`Checking…`}</span>}
        />
      ) : null}
      {online
        ? problems.map((problem) => (
            <ProblemRow
              key={JSON.stringify([
                problem.kind,
                problem.bot.botId,
                problem.kind === "parked" ? problem.routineId : null,
              ])}
              environmentId={environmentId}
              problem={problem}
              computer={computer}
              fresh={fresh}
            />
          ))
        : null}
      {online && answer
        ? botPausedRoutines(answer.health).map(({ bot, id, title }) => (
            <SettingsRow
              key={id}
              title={gt`${{ name: bot.name }} · ${{ routine: title }}`}
              description={[gt`Paused routine`, computer].filter(Boolean).join(" · ")}
              control={<ReviewRoutine environmentId={environmentId} id={id} />}
            />
          ))
        : null}
      {fresh && answer?.restore?.environmentId === environmentId ? (
        <RetiredBots host={host} bots={answer.restore.bots} computer={computer} />
      ) : null}
    </>
  );
}

function ReviewRoutine({ environmentId, id }: { environmentId: EnvironmentId; id: string }) {
  const gt = useGT();
  return (
    <Button
      variant="outline"
      size="xs"
      render={
        <Link
          to="/settings/scheduled-tasks"
          search={{ environmentId, taskId: ScheduledTaskId.make(id) }}
        />
      }
    >{gt`Review`}</Button>
  );
}

function ProblemRow({
  environmentId,
  problem,
  computer,
  fresh,
}: {
  environmentId: EnvironmentId;
  problem: BotHealthProblem;
  computer: string | null;
  fresh: boolean;
}) {
  const gt = useGT();
  const when = useWhen();
  const { bot } = problem;
  const says = (text: string) => [text, computer].filter(Boolean).join(" · ");
  const raiseCap = async (cap: number, next: number) => {
    const prepared = readPreparedConnection(environmentId);
    if (!prepared) return;
    const text = gt`Raise the daily cap for ${{ name: bot.name }} from ${{ cap }} to ${{ next }} turns?`;
    if (!((await requestConfirmDialog(text)) ?? window.confirm(text))) return;
    try {
      await matterBotsApi.update(matterApiConfigFor(prepared), bot.botId, { usageCap: next });
      bumpMatterBots();
    } catch (error) {
      toastManager.add({
        type: "error",
        title: gt`Could not update cap`,
        description: matterBotErrorMessage(error),
      });
    }
  };
  switch (problem.kind) {
    case "failures":
      return (
        <SettingsRow
          title={bot.name}
          description={
            <span className="text-destructive">
              {says(gt`${{ count: problem.count }} failed in 24 hours`)}
            </span>
          }
          control={
            <Button
              variant="outline"
              size="xs"
              render={<Link {...matterBotLink({ environmentId, remoteBotId: bot.botId })} />}
            >{gt`Open chat`}</Button>
          }
        />
      );
    case "cap":
      return (
        <SettingsRow
          title={bot.name}
          description={says(
            gt`Reached its daily cap of ${{ cap: problem.cap }}. It resets at midnight UTC.`,
          )}
          control={
            <Button
              size="xs"
              variant="outline"
              disabled={!fresh}
              onClick={() => void raiseCap(problem.cap, problem.raiseTo)}
            >{gt`Raise cap…`}</Button>
          }
        />
      );
    case "parked":
      return (
        <SettingsRow
          title={gt`${{ name: bot.name }} · ${{ routine: problem.routine }}`}
          description={says(
            gt`Waiting for a usage reset. Resumes ${{ time: when(problem.resume) }}`,
          )}
          control={<ReviewRoutine environmentId={environmentId} id={problem.routineId} />}
        />
      );
  }
}

function RetiredBots({
  host,
  bots,
  computer,
}: {
  host: EnvironmentPresentation;
  bots: readonly MatterRetiredBot[];
  computer: string | null;
}) {
  const gt = useGT();
  const [shown, setShown] = useState(false);
  const [restoring, setRestoring] = useState<string | null>(null);
  const { environmentId } = host;
  if (bots.length === 0) return null;
  const restore = async (bot: MatterRetiredBot) => {
    const prepared = readPreparedConnection(environmentId);
    if (!prepared || restoring !== null) return;
    const text = gt`Restore ${{ name: bot.name }} (@${{ handle: bot.handle }}) on ${{ host: host.label }}? It will stay paused. Its chat, memory, artifacts and settings are kept. Review permissions, connections and routines before you resume it manually.`;
    if (!(
      (await requestConfirmDialog(text, { confirmLabel: gt`Restore paused` })) ??
      window.confirm(text)
    ))
      return;
    setRestoring(bot.id);
    try {
      await matterBotsApi.restore(matterApiConfigFor(prepared), bot.id, {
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
  return (
    <>
      <SettingsRow
        title={gt`Retired bots (${{ count: bots.length }})`}
        description={computer ?? undefined}
        control={
          <Button
            size="xs"
            variant="outline"
            aria-expanded={shown}
            onClick={() => setShown(!shown)}
          >
            {shown ? gt`Hide` : gt`Show`}
          </Button>
        }
      />
      {shown
        ? bots.map((bot) => (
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
          ))
        : null}
    </>
  );
}

type Tone = "success" | "warning" | "danger" | null;

function Pill({ tone, children }: { tone: Tone; children: ReactNode }) {
  return (
    <span className="mk-pill" data-dot="" {...(tone ? { "data-tone": tone } : {})}>
      {children}
    </span>
  );
}
