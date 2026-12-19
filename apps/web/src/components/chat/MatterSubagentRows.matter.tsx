import { useAtomValue } from "@effect/atom-react";
import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import { liveProgressPhrase } from "@t3tools/client-runtime/matter/live-activity-summary";
import {
  matterSubagentCounts,
  matterSubagentTone,
} from "@t3tools/client-runtime/matter/subagent-rows";
import {
  ASIDE_ADDON_ID,
  ThreadId,
  type EnvironmentId,
  type OrchestrationV2RemoteTaskChild,
  type OrchestrationV2TurnItem,
  type ProviderDriverKind,
  type ProviderInstanceId,
  type ServerProvider,
} from "@t3tools/contracts";
import { part, plural, useGT, useMessages } from "gt-react";
import { BotIcon, ChevronRightIcon, GlobeIcon } from "lucide-react";
import { type ReactNode, type TransitionEvent, useState } from "react";

import { useMatterLiveActivity } from "../../hooks/useMatterLiveActivity";
import { attachPresenceMotion, useMatterPresence } from "../../lib/matterPresence";
import { measureShimmer } from "../../lib/matterShimmer";
import { observeVisibleAnimation } from "../../lib/visibleAnimation";
import {
  brandProviderInstanceEntries,
  deriveProviderInstanceEntries,
  shouldShowInstanceBadge,
} from "../../providerInstances";
import { serverEnvironment } from "../../state/server";
import { MatterLiveText } from "../matter/MatterLiveText";
import { MiddleTruncate } from "../ui/middle-truncate";
import { ProviderInstanceIcon } from "./ProviderInstanceIcon";

export { MATTER_SUBAGENT_ROWS } from "./matterSubagentRowsMode.matter";

type Status = OrchestrationV2TurnItem["status"];

/** The provider a subagent runs on, and its account name when several accounts share a driver. */
function useMatterSubagentProvider(input: {
  readonly environmentId: EnvironmentId;
  readonly providerInstanceId: ProviderInstanceId;
  readonly driver: ProviderDriverKind | undefined;
  readonly remote: OrchestrationV2RemoteTaskChild | undefined;
}) {
  const environmentId = input.remote?.environmentId ?? input.environmentId;
  const providersAtom = serverEnvironment.providersValueAtom(environmentId);
  const settings = useAtomValue(serverEnvironment.settingsValueAtom(environmentId));
  const entries = (providers: ReadonlyArray<ServerProvider> | null | undefined) => {
    const derived = deriveProviderInstanceEntries(providers ?? []);
    return settings ? brandProviderInstanceEntries(derived, settings) : derived;
  };
  const driver = useAtomValue(
    providersAtom,
    (providers) =>
      providers?.find((provider) => provider.instanceId === input.providerInstanceId)?.driver,
  );
  const account = useAtomValue(providersAtom, (providers) => {
    const all = entries(providers);
    const entry = all.find((candidate) => candidate.instanceId === input.providerInstanceId);
    return entry !== undefined && shouldShowInstanceBadge(entry, all) ? entry.displayName : null;
  });
  return {
    driver: driver ?? (input.remote === undefined ? input.driver : undefined),
    account,
  };
}

/** A bare provider glyph: in color while its subagent works, gray once it settles. */
function MatterSubagentMark(props: {
  readonly driver: ProviderDriverKind | undefined;
  readonly live: boolean;
}) {
  return (
    <span aria-hidden data-matter-subagent-mark data-live={props.live || undefined}>
      {props.driver === ASIDE_ADDON_ID ? (
        <GlobeIcon className="size-3.5" />
      ) : props.driver ? (
        <ProviderInstanceIcon
          driverKind={props.driver}
          displayName={props.driver}
          iconClassName="size-3.5"
        />
      ) : (
        <BotIcon className="size-3.5" />
      )}
    </span>
  );
}

export function MatterSubagentRowContent(props: {
  readonly childThreadId: string | null;
  readonly environmentId: EnvironmentId;
  readonly providerInstanceId: ProviderInstanceId;
  readonly driver: ProviderDriverKind | undefined;
  readonly remote: OrchestrationV2RemoteTaskChild | undefined;
  readonly title: string;
  readonly detail: string | null;
  readonly attention?: boolean | undefined;
  readonly status: Status;
  /** A finished-task notice: what happened and when, in place of the live timer. */
  readonly event?: { readonly label: string; readonly timestamp: string } | undefined;
  readonly elapsed: ReactNode;
  readonly openable: boolean;
  readonly leaving?: boolean;
}) {
  const gt = useGT();
  const m = useMessages();
  const provider = useMatterSubagentProvider(props);
  const tone = matterSubagentTone(props.status);
  const leaving = props.leaving === true;
  const running = tone === "running" && !props.attention && !leaving;
  const meta = props.remote ? gt`on ${{ environment: props.remote.label }}` : provider.account;
  const step = useMatterLiveActivity(
    running && !props.event && props.childThreadId
      ? scopeThreadRef(props.environmentId, ThreadId.make(props.childThreadId))
      : null,
    props.title,
  );
  const detail =
    running && !props.event
      ? (step ?? liveProgressPhrase(props.detail, props.title, m))
      : props.detail;
  const settledPathDetail =
    !running && detail !== null && detail.includes("/") && !detail.includes(" ");
  const glint = !running ? null : detail === null ? "name" : "detail";
  const [detailArrived, setDetailArrived] = useState(false);
  const [prevDetail, setPrevDetail] = useState(detail);
  if (detail !== prevDetail) {
    setDetailArrived(prevDetail === null && detail !== null);
    setPrevDetail(detail);
  }
  const stateLabel = props.event
    ? props.event.label
    : tone === "failed"
      ? gt({ context: "subagent status" })`Failed`
      : tone === "stopped"
        ? gt({ context: "subagent status" })`Stopped`
        : tone === "idle"
          ? gt({ context: "subagent status" })`Idle`
          : "";
  return (
    <>
      <MatterSubagentMark driver={provider.driver} live={tone === "running"} />
      <span data-matter-subagent-text data-tone={tone}>
        <span
          ref={glint === "name" ? observeVisibleAnimation : undefined}
          data-matter-subagent-title
        >
          <span
            ref={glint === "name" ? measureShimmer : undefined}
            data-matter-subagent-name
            data-matter-shimmer={glint === "name" || undefined}
          >
            {props.title}
          </span>
          {meta ? <span data-matter-subagent-meta>{meta}</span> : null}
        </span>
        {settledPathDetail ? (
          <span data-matter-subagent-detail>
            <MiddleTruncate value={detail} showTitle={false} className="flex" />
          </span>
        ) : (
          <span
            data-matter-subagent-detail
            data-detail-enter={detailArrived || undefined}
            hidden={detail === null}
          >
            <MatterLiveText text={detail ?? ""} live={glint === "detail"} hold={leaving} />
          </span>
        )}
      </span>
      <span data-matter-subagent-state data-tone={props.event ? "event" : tone}>
        <MatterLiveText data-matter-subagent-state-label text={stateLabel} hold={leaving} />
        {props.event ? (
          <span data-matter-subagent-time>{props.event.timestamp}</span>
        ) : tone === "idle" ? null : (
          <span data-matter-subagent-time>{props.elapsed}</span>
        )}
      </span>
      {props.openable ? (
        <span aria-hidden data-matter-wl-chevron>
          <ChevronRightIcon className="size-3" />
        </span>
      ) : null}
    </>
  );
}

function HeaderMark(props: {
  readonly environmentId: EnvironmentId;
  readonly providerInstanceId: ProviderInstanceId;
  readonly driver: ProviderDriverKind | undefined;
  readonly remote: OrchestrationV2RemoteTaskChild | undefined;
  readonly live: boolean;
}) {
  const provider = useMatterSubagentProvider(props);
  return <MatterSubagentMark driver={provider.driver} live={props.live} />;
}

/** A batch's counts after its label: "· 2 running · 1 done", none once every agent is done. */
export function MatterSubagentTally(props: {
  readonly statuses: ReadonlyArray<Status>;
  /** Children waiting on an approval or an answer. */
  readonly needYou?: number | undefined;
}) {
  const gt = useGT();
  const counts = matterSubagentCounts(props.statuses);
  const needYou = props.needYou ?? 0;
  const parts = [
    needYou > 0
      ? {
          tone: "attention",
          text: gt`${plural(
            { count: needYou },
            {
              one: part`${{ count: needYou }} needs you`,
              other: part`${{ count: needYou }} need you`,
            },
          )}`,
        }
      : null,
    counts.running > 0 ? { tone: "running", text: gt`${{ count: counts.running }} running` } : null,
    counts.failed > 0 ? { tone: "failed", text: gt`${{ count: counts.failed }} failed` } : null,
    counts.done > 0 ? { tone: "done", text: gt`${{ count: counts.done }} done` } : null,
    counts.stopped > 0 ? { tone: "stopped", text: gt`${{ count: counts.stopped }} stopped` } : null,
    counts.idle > 0 ? { tone: "idle", text: gt`${{ count: counts.idle }} idle` } : null,
  ].filter((part) => part !== null);
  // "2 subagents · 2 done" says the count twice; a settled batch needs no tally.
  const tally = parts.length === 1 && parts[0]?.tone === "done" ? [] : parts;
  // useMatterPresence snapshots items on key changes only, so keep each tone's latest text for exits.
  const [lastText, setLastText] = useState<ReadonlyMap<string, string>>(
    () => new Map(tally.map((item) => [item.tone, item.text])),
  );
  if (tally.some((item) => lastText.get(item.tone) !== item.text)) {
    const next = new Map(lastText);
    for (const item of tally) next.set(item.tone, item.text);
    setLastText(next);
  }
  const presence = useMatterPresence(tally, (item) => item.tone);
  return presence.entries.map(({ key, item, phase }) => {
    const leaving = phase === "exit";
    const text = leaving ? (lastText.get(key) ?? item.text) : item.text;
    return (
      <span
        key={key}
        ref={(element) =>
          attachPresenceMotion(
            element,
            phase === "enter" ? "open" : leaving ? "close" : null,
            phase === "enter" ? "matter-sub-count-in" : "matter-sub-count-out",
            phase === "enter" || leaving
              ? () => (leaving ? presence.exited(key) : presence.entered(key))
              : undefined,
          )
        }
        data-matter-subagent-count
        data-tone={item.tone}
        data-presence={phase === "steady" ? undefined : phase}
        onAnimationEnd={(event) => {
          if (event.target !== event.currentTarget || phase === "steady") return;
          if (leaving) presence.exited(key);
          else presence.entered(key);
        }}
      >
        <MatterLiveText text={text} live={item.tone === "running" && !leaving} hold={leaving} />
      </span>
    );
  });
}

/** Rows stagger in only on an open from rest: a fold turned back mid-close keeps them as they are. */
export function batchOpensFromRest(panel: HTMLElement | null) {
  if (panel?.isConnected === true && panel.hasAttribute("data-ending-style")) return false;
  return !window.matchMedia("(prefers-reduced-motion: reduce)").matches;
}

/**
 * Ends a batch's opening motion when its panel's height transition ends, or is cancelled with no
 * new one taking over: hiding the chat cancels it and never ends it.
 */
export function endBatchMotion(event: TransitionEvent<HTMLElement>, end: () => void) {
  // React hands transitioncancel over as a plain event, without propertyName.
  if (event.target !== event.currentTarget || event.nativeEvent.propertyName !== "height") return;
  const running = event.currentTarget
    .getAnimations()
    .some(
      (animation) =>
        animation instanceof CSSTransition && animation.transitionProperty === "height",
    );
  if (!running) end();
}

export function MatterSubagentGroupHeader(props: {
  readonly environmentId: EnvironmentId;
  readonly agents: ReadonlyArray<{
    readonly item: Extract<OrchestrationV2TurnItem, { type: "subagent" }>;
    readonly status: Status;
  }>;
  readonly label: string;
  readonly needYou?: number | undefined;
  readonly elapsed: ReactNode;
}) {
  const statuses = props.agents.map(({ status }) => status);
  const live = statuses.some((status) => matterSubagentTone(status) === "running");
  // One mark per provider: three identical glyphs say less than one.
  const marks = props.agents.filter(
    (agent, index) =>
      props.agents.findIndex(
        (other) => other.item.providerInstanceId === agent.item.providerInstanceId,
      ) === index,
  );
  return (
    <>
      <span data-matter-subagent-marks>
        {marks.slice(0, 3).map(({ item }) => (
          <HeaderMark
            key={item.providerInstanceId}
            environmentId={props.environmentId}
            providerInstanceId={item.providerInstanceId}
            driver={item.driver}
            remote={item.remoteChild}
            live={live}
          />
        ))}
      </span>
      <span data-matter-subagent-heading>
        <MatterLiveText data-matter-wl-verb text={props.label} />
        <MatterSubagentTally statuses={statuses} needYou={props.needYou} />
        <ChevronRightIcon aria-hidden data-matter-subagent-chevron className="size-3.5" />
      </span>
      <span data-matter-wl-duration>{props.elapsed}</span>
    </>
  );
}
