/* oxlint-disable shadcn/no-unknown-classes -- the `mud-` classes are matter/update-dialog.css, which loads outside Tailwind. */
import { formatConjunctionList } from "@t3tools/client-runtime/list-format";
import type { MatterUnfinishedChat } from "@t3tools/client-runtime/matter/update-wait";
import { settlePromise, squashAtomCommandFailure } from "@t3tools/client-runtime/state/runtime";
import { thrownErrorMessage } from "@t3tools/client-runtime/errors";
import { managedUpdatesDenial } from "@t3tools/client-runtime/contract-labels";
import { isMacPlatform } from "@t3tools/shared/keybindings";
import type { MatterWhatsNew } from "@t3tools/shared/matterWhatsNew";
import { useNavigate } from "@tanstack/react-router";
import { getLocale, msg, part, plural, T, useGT, useMessages, Var } from "gt-react";
import { ArrowUpRightIcon, CheckIcon } from "lucide-react";
import { type RefObject, useEffect, useEffectEvent, useId, useRef, useState } from "react";
import { useAtomValue } from "@effect/atom-react";

import { APP_VERSION } from "../../branding";
import { useDesktopUpdateState } from "../../state/desktopUpdate";
import { usePrimaryManagedPolicy } from "../../state/managedPolicy";
import { MatterSmoothHeight } from "../chat/MatterSmoothHeight.matter";
import {
  canCheckForUpdate,
  getDesktopUpdateDownloadedVersion,
  getDesktopUpdateReleaseHistoryUrl,
  resolveDesktopUpdateButtonAction,
} from "../desktopUpdate.logic";
import { openDesktopUpdateReleaseNotes } from "../desktopUpdate.toast";
import { useCheckProviderUpdates } from "../ProviderUpdatesAction";
import { useServerUpdate } from "../ServerUpdateAction";
import {
  localStatusLabel,
  useNow,
  useUpdateRunMachineViews,
} from "../sidebar/SidebarUpdateCapsule";
import { downloadLocalUpdate, installLocalUpdate } from "../sidebar/SidebarUpdatePill";
import { runningThreadCountAtom } from "../sidebar/UpdateEverythingDialog";
import {
  formatUpdateElapsed,
  RUN_STATUS_LABELS,
  type UpdateEverythingRow,
  type UpdateEverythingRun,
} from "../sidebar/updateEverything.logic";
import {
  dismissSettledUpdateRunMachines,
  postponeUpdateRestart,
  retryFailedUpdateRunServers,
  useUpdateEverythingRun,
} from "../sidebar/updateEverythingRun";
import { useUpdateEverything } from "../sidebar/useUpdateEverything";
import { Button } from "../ui/button";
import { Dialog, DialogDescription, DialogPopup, DialogTitle } from "../ui/dialog";
import { ScrollArea } from "../ui/scroll-area";
import { Spinner } from "../ui/spinner";
import { stackedThreadToast, toastManager } from "../ui/toast";
import {
  closeMatterUpdate,
  type MatterUpdateView,
  saveMatterUpdateNotes,
  useMatterUpdateWait,
} from "./matterUpdate";
import { matterUnfinishedChatLink, useMatterUnfinishedChats } from "./matterUpdateChats";
import { MatterUpdateMore, MatterUpdateNotes } from "./MatterUpdateNotes";

const onMac = isMacPlatform(navigator.platform);

export function MatterUpdateDialog({
  view,
  notes,
}: {
  readonly view: MatterUpdateView | null;
  readonly notes: MatterWhatsNew | null;
}) {
  const titleRef = useRef<HTMLHeadingElement>(null);
  return (
    <Dialog
      open={view !== null}
      onOpenChange={(open) => !open && closeMatterUpdate()}
      disablePointerDismissal
    >
      <DialogPopup
        data-matter-update=""
        initialFocus={titleRef}
        finalFocus={(closeType) => closeType === "keyboard"}
        showCloseButton={false}
      >
        {view === "notes" ? (
          <>
            <Body notes={notes} titleRef={titleRef} title={null} />
            <footer className="mud-foot">
              <Release version={APP_VERSION} />
              <div className="mud-buttons">
                <Button variant="outline" onClick={closeMatterUpdate}>
                  <T>Close</T>
                </Button>
              </div>
            </footer>
          </>
        ) : (
          <Update notes={notes} titleRef={titleRef} />
        )}
      </DialogPopup>
    </Dialog>
  );
}

type TitleRef = RefObject<HTMLHeadingElement | null>;

function Body({
  notes,
  title,
  titleRef,
}: {
  readonly notes: MatterWhatsNew | null;
  /** What the dialog is about when no change leads it. */
  readonly title: string | null;
  readonly titleRef: TitleRef;
}) {
  const gt = useGT();
  const main = notes?.main ?? null;
  return (
    <ScrollArea scrollFade>
      <MatterUpdateNotes notes={notes} other={main !== null}>
        <header className="mud-head">
          <DialogTitle ref={titleRef} tabIndex={-1}>
            {main?.title ?? title ?? gt`What’s new in Matter`}
          </DialogTitle>
          {main?.line ? <DialogDescription>{main.line}</DialogDescription> : null}
        </header>
      </MatterUpdateNotes>
    </ScrollArea>
  );
}

function Release({ version }: { readonly version: string | null }) {
  const url = getDesktopUpdateReleaseHistoryUrl();
  return (
    <p className="mud-release">
      {version === null ? null : (
        <span>
          <T>
            Version <Var>{version}</Var>
          </T>
        </span>
      )}
      <a
        href={url}
        target="_blank"
        rel="noreferrer"
        onClick={(event) => {
          if (!window.desktopBridge) return;
          event.preventDefault();
          void openDesktopUpdateReleaseNotes(window.desktopBridge, url);
        }}
      >
        <T>All releases</T>
        <ArrowUpRightIcon aria-hidden />
      </a>
    </p>
  );
}

function Update({
  notes,
  titleRef,
}: {
  readonly notes: MatterWhatsNew | null;
  readonly titleRef: TitleRef;
}) {
  const gt = useGT();
  const m = useMessages();
  const state = useDesktopUpdateState();
  const action = state ? resolveDesktopUpdateButtonAction(state) : "none";
  const version = state && action !== "none" ? getDesktopUpdateDownloadedVersion(state) : null;
  const everything = useUpdateEverything(version, undefined, action === "download");
  const run = useUpdateEverythingRun();
  const [waits, setWaits] = useMatterUpdateWait();
  const { chats } = useMatterUnfinishedChats();
  const checking = useCheckOnOpen(action === "none" && canCheckForUpdate(state));
  const denial = managedUpdatesDenial(usePrimaryManagedPolicy(), m);

  const update = async (restarts: boolean) => {
    const bridge = window.desktopBridge;
    if (restarts && version !== null && notes !== null) saveMatterUpdateNotes(version, notes);
    const result = await settlePromise(() =>
      everything.run({
        ...(bridge && restarts && action === "download"
          ? {
              downloadLocal: (reportError) =>
                downloadLocalUpdate(bridge, { notifyDownloaded: false, reportError }),
            }
          : {}),
        ...(bridge && restarts && action !== "none"
          ? {
              installLocal: (reportError, target) =>
                installLocalUpdate(bridge, target, reportError),
            }
          : {}),
      }),
    );
    if (result._tag === "Success") return;
    toastManager.add(
      stackedThreadToast({
        type: "error",
        title: gt`Could not update everything`,
        description:
          thrownErrorMessage(squashAtomCommandFailure(result), m) ??
          gt`An unexpected error occurred.`,
      }),
    );
  };
  // The pressed button goes away, so a second Enter must not reach whatever takes its place.
  const then = (next: () => void) => () => {
    titleRef.current?.focus();
    next();
  };
  const now = then(() => {
    setWaits(false);
    void update(true);
  });
  const wait = then(() => {
    const bridge = window.desktopBridge;
    setWaits(true);
    if (bridge && action === "download") {
      void downloadLocalUpdate(bridge, { notifyDownloaded: false }).then(
        (ready) => ready === null && setWaits(false),
      );
    }
    if (everything.hasUpdates) void update(false);
  });

  if (run !== null && (run.localVersion !== null || !waits)) {
    return (
      <Progress
        run={run}
        current={everything.machines}
        notes={waits ? null : notes}
        titleRef={titleRef}
        small={waits}
      />
    );
  }
  if (waits) {
    return (
      <Waiting
        chats={chats}
        othersUpdate={run !== null}
        titleRef={titleRef}
        onCancel={then(() => setWaits(false))}
        onNow={now}
      />
    );
  }

  const downloading = state?.status === "downloading";
  const updating = everything.rows.filter((row) => row.app !== null || row.providers.length > 0);
  const idle = updating.length === 0 && version === null && !downloading;
  const title =
    version !== null || downloading
      ? gt`A new version of Matter is ready`
      : updating.length > 0
        ? gt`${plural(
            { count: updating.length },
            {
              one: part`Update ${{ count: updating.length }} machine?`,
              other: part`Update ${{ count: updating.length }} machines?`,
            },
          )}`
        : checking
          ? gt`Checking for updates…`
          : everything.rows.length > 0
            ? gt`Nothing to update`
            : gt`Up to date`;
  const running = version === null ? 0 : (chats?.length ?? 0);
  const continues = everything.restarts.some(
    ({ environmentId, continuesThreads }) =>
      continuesThreads &&
      everything.machines.some(
        (machine) => machine.hostedByThisApp && machine.environmentId === environmentId,
      ),
  );
  const manual = state?.status === "manual" && !denial ? state.availableVersion : null;

  return (
    <>
      <Body notes={version === null ? null : notes} title={title} titleRef={titleRef} />
      <footer className="mud-foot" data-idle={idle ? "" : undefined}>
        <MatterSmoothHeight>
          <div className="mud-facts">
            <Problem />
            {version === null ? null : running > 0 ? (
              <>
                <p>
                  <strong>
                    {onMac
                      ? gt`${plural(
                          { count: running },
                          {
                            one: part`${{ count: running }} chat is running on this Mac.`,
                            other: part`${{ count: running }} chats are running on this Mac.`,
                          },
                        )}`
                      : gt`${plural(
                          { count: running },
                          {
                            one: part`${{ count: running }} chat is running on this computer.`,
                            other: part`${{ count: running }} chats are running on this computer.`,
                          },
                        )}`}
                  </strong>
                </p>
                <p className="mud-quiet">
                  {continues
                    ? gt`${plural(
                        { count: running },
                        {
                          one: "Updating now stops it. It can go on after the restart.",
                          other: "Updating now stops them. They can go on after the restart.",
                        },
                      )}`
                    : gt`${plural(
                        { count: running },
                        {
                          one: "Updating now stops it. You can continue it afterwards.",
                          other: "Updating now stops them. You can continue each one afterwards.",
                        },
                      )}`}
                </p>
              </>
            ) : (
              <p>
                <T>No chats are running. Matter closes and opens again.</T>
              </p>
            )}
            {manual ? (
              <p>{gt`Update T3 Code to ${{ version: manual }} manually on this machine.`}</p>
            ) : null}
            <Machines
              rows={everything.rows}
              restarts={everything.restarts.map((machine) => machine.environmentId)}
              version={everything.version}
              folds={version !== null}
              checking={checking}
            />
          </div>
        </MatterSmoothHeight>
        <div className="mud-buttons">
          {idle ? (
            <Button variant="outline" onClick={closeMatterUpdate}>
              <T>Close</T>
            </Button>
          ) : (
            <>
              <Button variant={running > 0 ? "ghost" : "outline"} onClick={closeMatterUpdate}>
                <T>Later</T>
              </Button>
              {downloading ? (
                <Button disabled>
                  {state.downloadPercent === null
                    ? gt`Downloading`
                    : gt`Downloading ${{ percent: Math.floor(state.downloadPercent) }}%`}
                </Button>
              ) : running > 0 ? (
                <>
                  <Button variant="outline" onClick={now}>
                    <T>Update now</T>
                  </Button>
                  <Button onClick={wait}>
                    <T>Update when they finish</T>
                  </Button>
                </>
              ) : (
                <Button onClick={now}>{gt({
                  context: "verb, confirms the update",
                })`Update`}</Button>
              )}
            </>
          )}
        </div>
      </footer>
    </>
  );
}

/** Why this app's own update did not go through, and what to do about it. */
function Problem() {
  const context = useDesktopUpdateState()?.errorContext;
  if (context !== "download" && context !== "install") return null;
  return (
    <p className="mud-problem">
      {context === "download" ? (
        <T>The download didn’t finish. Check your connection and try again.</T>
      ) : (
        <T>The update could not be installed. Try again, or get it from All releases.</T>
      )}
    </p>
  );
}

/** Looks for more while the dialog is open: a newer build, or agents that have an update. */
function useCheckOnOpen(checksApp: boolean): boolean {
  const checkProviders = useCheckProviderUpdates();
  const [checking, setChecking] = useState(true);
  const check = useEffectEvent(() =>
    Promise.allSettled([
      checksApp ? window.desktopBridge?.checkForUpdate() : undefined,
      checkProviders({ quiet: true }),
    ]),
  );
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- one look at the machines each time the dialog opens
  useEffect(() => {
    let open = true;
    void check().then(() => open && setChecking(false));
    return () => {
      open = false;
    };
  }, []);
  return checking;
}

const APP_LABELS = {
  "this-app": "Matter",
  server: msg("Server"),
  "desktop-app": msg("Desktop app"),
} as const;

function Machines({
  rows,
  restarts,
  version,
  folds,
  checking,
}: {
  readonly rows: ReadonlyArray<UpdateEverythingRow>;
  readonly restarts: ReadonlyArray<NonNullable<UpdateEverythingRow["environmentId"]>>;
  readonly version: string | null;
  /** This app's own update leads; without one the machines are what the dialog is about. */
  readonly folds: boolean;
  readonly checking: boolean;
}) {
  const gt = useGT();
  const m = useMessages();
  const id = useId();
  const [open, setOpen] = useState(false);
  const updating = rows.filter((row) => row.app !== null || row.providers.length > 0);
  const others = updating.filter((row) => row.app !== "this-app");
  const elsewhere = restarts.filter((restart) =>
    others.some((row) => row.environmentId === restart),
  );
  const stopped = useAtomValue(runningThreadCountAtom(elsewhere.join("\n")));
  const agents = [...new Set(updating.flatMap((row) => row.providers))];
  const agentNames =
    agents.length > 3
      ? gt`${{ count: agents.length }} agents`
      : formatConjunctionList(agents, getLocale(), m);
  const label =
    others.length === 0
      ? agents.length === 0
        ? gt`About this update`
        : gt`Also updates ${{ agents: agentNames }}`
      : agents.length === 0
        ? gt`${plural(
            { count: others.length },
            {
              one: part`Also updates ${{ count: others.length }} other machine`,
              other: part`Also updates ${{ count: others.length }} other machines`,
            },
          )}`
        : gt`${plural(
            { count: others.length },
            {
              one: part`Also updates ${{ agents: agentNames }} on ${{ count: others.length }} other machine`,
              other: part`Also updates ${{ agents: agentNames }} on ${{ count: others.length }} other machines`,
            },
          )}`;
  const list =
    rows.length === 0 || (folds && rows.length === 1 && agents.length === 0) ? null : (
      <ul className="mud-rows" aria-label={gt`Machines`}>
        {rows.map((row) => (
          <li key={row.environmentId ?? "this-app"}>
            <span className="mud-name" dir="auto">
              {row.label}
            </span>
            <span className="mud-says">
              {[
                ...(row.app === null
                  ? []
                  : [
                      row.app === "this-app" && others.length > 0
                        ? gt`Matter, restarts last`
                        : m(APP_LABELS[row.app]),
                    ]),
                ...(row.providers.length === 0
                  ? []
                  : [formatConjunctionList(row.providers, getLocale(), m)]),
                ...(row.skipped === null ? [] : [gt`Skipped: ${{ reason: row.skipped }}`]),
              ].join(" · ")}
            </span>
          </li>
        ))}
      </ul>
    );
  const warning =
    stopped > 0 ? (
      <p>
        {gt`${plural(
          { count: stopped },
          {
            one: part`${{ count: stopped }} chat on the machines that restart stops too.`,
            other: part`${{ count: stopped }} chats on the machines that restart stop too.`,
          },
        )}`}
      </p>
    ) : null;
  const more = checking ? (
    <p className="mud-quiet">
      <T>Checking for more…</T>
    </p>
  ) : null;
  if (!folds) {
    return (
      <div className="mud-detail">
        {list}
        {warning}
        {rows.length > 0 ? more : null}
        <Release version={version} />
      </div>
    );
  }
  return (
    <>
      {warning}
      <MatterUpdateMore open={open} controls={id} onToggle={() => setOpen(!open)}>
        {label}
      </MatterUpdateMore>
      <div id={id} hidden={!open} className="mud-detail">
        {list}
        {more}
        <Release version={version} />
      </div>
    </>
  );
}

function Mark({ says, percent }: { readonly says: MarkState; readonly percent?: number | null }) {
  if (says === "done") return <CheckIcon aria-hidden className="mud-mark" data-says="done" />;
  if (says !== "working") return <span aria-hidden className="mud-mark" data-says={says} />;
  if (percent == null) {
    return (
      <span className="mud-mark">
        <Spinner aria-hidden size="sm" role={undefined} />
      </span>
    );
  }
  return (
    <svg aria-hidden viewBox="0 0 16 16" className="mud-mark" data-says="percent">
      <circle cx="8" cy="8" r="6" />
      <circle cx="8" cy="8" r="6" pathLength="100" strokeDasharray={`${percent} 100`} />
    </svg>
  );
}
type MarkState = "done" | "working" | "idle" | "needs" | "failed";

function Progress({
  run,
  current,
  notes,
  titleRef,
  small,
}: {
  readonly run: UpdateEverythingRun;
  readonly current: ReturnType<typeof useUpdateEverything>["machines"];
  readonly notes: MatterWhatsNew | null;
  readonly titleRef: TitleRef;
  readonly small: boolean;
}) {
  const gt = useGT();
  const m = useMessages();
  const state = useDesktopUpdateState();
  const machines = useUpdateRunMachineViews(run, current);
  const active = machines.some(({ status }) => status !== "done" && status !== "failed");
  const now = useNow(run.phase === "countdown" ? 1_000 : active ? 30_000 : null);
  const updateServer = useServerUpdate();
  const downloading = state?.status === "downloading";
  const local = downloading
    ? ({ status: "downloading", percent: state.downloadPercent } as const)
    : ({ status: "waiting" } as const);
  const finished = machines.filter(({ status }) => status === "done").length;
  const failed = machines.some(({ status }) => status === "failed");
  const settled = !active && run.localVersion === null;
  const rows = (
    <MatterSmoothHeight>
      <ul className="mud-rows" aria-label={gt`Machines`}>
        {run.localVersion === null ? null : (
          <li>
            <Mark
              says={downloading || run.phase !== "updating" ? "working" : "idle"}
              {...(downloading ? { percent: state.downloadPercent } : {})}
            />
            <span className="mud-name">{onMac ? gt`This Mac` : gt`This computer`}</span>
            <span className="mud-says">
              {active || downloading || run.phase !== "updating"
                ? localStatusLabel(run, local, now, m)
                : gt`restarting`}
            </span>
          </li>
        )}
        {machines.map(({ machine, status }) => (
          <li key={machine.environmentId} data-failed={status === "failed" ? "" : undefined}>
            <Mark
              says={
                status === "done"
                  ? "done"
                  : status === "failed"
                    ? "failed"
                    : status === "waiting"
                      ? "idle"
                      : "working"
              }
            />
            <span className="mud-name" dir="auto">
              {machine.label}
            </span>
            <span className="mud-says">
              {status === "providers" ? gt`Updating agents` : m(RUN_STATUS_LABELS[status])}
              {status === "done" || status === "failed" || status === "waiting"
                ? ""
                : ` ${formatUpdateElapsed(now - machine.startedAt, m)}`}
            </span>
            {machine.failure === null ? null : (
              <p className="mud-failure">{machine.failure.replace(`${machine.label} · `, "")}</p>
            )}
          </li>
        ))}
      </ul>
    </MatterSmoothHeight>
  );
  const retry = () => {
    const restored = new Map(
      machines.flatMap(({ machine, restoredRetry }) =>
        restoredRetry === null ? [] : [[machine.environmentId, restoredRetry] as const],
      ),
    );
    const servers = machines.some(
      ({ machine, status }) => status === "failed" && machine.server !== null,
    );
    // Only a server knows how to go again by itself. For the rest the choice is offered anew.
    if (servers || restored.size > 0) retryFailedUpdateRunServers(updateServer, restored, m);
    else dismissSettledUpdateRunMachines();
  };
  const buttons = (
    <div className="mud-buttons">
      {settled && failed ? (
        <>
          <Button
            variant="outline"
            onClick={() => {
              dismissSettledUpdateRunMachines();
              closeMatterUpdate();
            }}
          >
            <T>Close</T>
          </Button>
          {run.trackSwitch ? null : (
            <Button onClick={retry}>
              <T>Try again</T>
            </Button>
          )}
        </>
      ) : (
        <>
          <Button variant="outline" onClick={closeMatterUpdate}>
            {gt({ context: "button, closes the update window while the update goes on" })`Hide`}
          </Button>
          {run.phase === "countdown" ? (
            <Button variant="outline" onClick={postponeUpdateRestart}>
              <T>Don’t restart yet</T>
            </Button>
          ) : null}
        </>
      )}
    </div>
  );
  const announced = (
    <p role="status" className="sr-only">
      {machines.length === 0
        ? gt`Updating Matter`
        : gt`Updating. ${{ done: finished }} of ${{ total: machines.length }} machines up to date.`}
    </p>
  );
  if (small) {
    return (
      <Small title={gt`Updating Matter`} titleRef={titleRef}>
        {announced}
        <div className="mud-block">{rows}</div>
        {buttons}
      </Small>
    );
  }
  return (
    <>
      <Body
        notes={run.localVersion === null ? null : notes}
        title={settled && failed ? gt`Some updates failed` : gt`Updating`}
        titleRef={titleRef}
      />
      <footer className="mud-foot">
        {announced}
        <div>
          {run.localVersion === null ? <Problem /> : null}
          {rows}
        </div>
        {buttons}
      </footer>
    </>
  );
}

function Small({
  title,
  titleRef,
  children,
}: {
  readonly title: string;
  readonly titleRef: TitleRef;
  readonly children: React.ReactNode;
}) {
  return (
    <div className="mud-small">
      <header className="mud-small-head">
        <span aria-hidden className="mud-icon" />
        <DialogTitle ref={titleRef} tabIndex={-1}>
          {title}
        </DialogTitle>
      </header>
      {children}
    </div>
  );
}

const CHAT_LABELS = {
  needs: msg("Needs you"),
  running: msg("Running"),
  background: msg({ context: "a chat that waits for background work" })`Waiting`,
} as const;

function Waiting({
  chats,
  othersUpdate,
  titleRef,
  onCancel,
  onNow,
}: {
  readonly chats: ReadonlyArray<MatterUnfinishedChat> | null;
  readonly othersUpdate: boolean;
  readonly titleRef: TitleRef;
  readonly onCancel: () => void;
  readonly onNow: () => void;
}) {
  const gt = useGT();
  const m = useMessages();
  const navigate = useNavigate();
  // Chats that finish while the list is open stay in it, checked off.
  const [seen, setSeen] = useState<ReadonlyArray<MatterUnfinishedChat>>([]);
  const fresh = (chats ?? []).filter((chat) => !seen.some(({ key }) => key === chat.key));
  if (fresh.length > 0) setSeen([...seen, ...fresh]);
  const live = new Map((chats ?? []).map((chat) => [chat.key, chat]));
  const quiet = chats !== null && chats.length === 0;
  return (
    <Small title={gt`Matter will update when your chats finish`} titleRef={titleRef}>
      <p role="status" className="sr-only">
        {gt`Waiting. ${{ done: seen.length - live.size }} of ${{ total: seen.length }} chats finished.`}
      </p>
      <ScrollArea scrollFade>
        <div className="mud-block">
          <ul className="mud-rows" aria-label={gt`Chats`}>
            {seen.map((chat) => {
              const state = live.get(chat.key)?.state;
              return (
                <li key={chat.key} data-needs={state === "needs" ? "" : undefined}>
                  <Mark
                    says={state === undefined ? "done" : state === "needs" ? "needs" : "working"}
                  />
                  <button
                    type="button"
                    className="mud-name"
                    dir="auto"
                    onClick={() => {
                      const link = matterUnfinishedChatLink(chat);
                      closeMatterUpdate();
                      void navigate(link);
                    }}
                  >
                    {live.get(chat.key)?.title ?? chat.title}
                  </button>
                  <span className="mud-says">
                    {state === undefined ? gt`Finished` : m(CHAT_LABELS[state])}
                  </span>
                </li>
              );
            })}
          </ul>
          <p className="mud-quiet">
            {chats === null
              ? gt`Matter can’t see this computer’s chats right now, so it waits.`
              : othersUpdate && quiet
                ? gt`The other machines are still updating. This one restarts after them.`
                : quiet
                  ? gt`Everything is finished. Matter restarts after two quiet minutes, or as soon as you leave its window.`
                  : gt`You can keep working. Matter waits for anything you start meanwhile, too.`}
          </p>
        </div>
      </ScrollArea>
      <div className="mud-buttons">
        <Button variant="outline" onClick={onCancel}>
          <T>Don’t update</T>
        </Button>
        <Button variant="outline" onClick={onNow}>
          <T>Update now</T>
        </Button>
      </div>
    </Small>
  );
}
