import { matterSubagentDriver } from "./matterThreadRibbon.logic";
import { useAtomValue } from "@effect/atom-react";
import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import { liveProgressPhrase } from "@t3tools/client-runtime/matter/live-activity-summary";
import {
  matterSubagentCounts,
  matterSubagentTone,
  type MatterSubagentBatchNames,
} from "@t3tools/client-runtime/matter/subagent-rows";
import { ThreadId, type EnvironmentId } from "@t3tools/contracts/baseSchemas";
import { ASIDE_ADDON_ID } from "@t3tools/contracts/matterAside";
import type {
  OrchestrationV2RemoteTaskChild,
  OrchestrationV2TurnItem,
} from "@t3tools/contracts/orchestrationV2";
import type { ProviderDriverKind, ProviderInstanceId } from "@t3tools/contracts/providerInstance";
import type { ServerProvider } from "@t3tools/contracts/server";
import { part, plural, useGT, useMessages } from "gt-react";
import { BotIcon, ChevronRightIcon, GlobeIcon } from "lucide-react";
import { type ReactNode, type TransitionEvent, useState } from "react";

import { useMatterLiveActivity } from "../../hooks/useMatterLiveActivity";
import { attachPresenceMotion, useMatterPresence } from "../../lib/matterPresence";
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

export type MatterSubagentRowMode = "timeline" | "batch-member" | "workflow-member";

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
    driver:
      driver ??
      (input.remote === undefined
        ? input.driver
        : matterSubagentDriver(input.driver, input.providerInstanceId)),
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
  /** A finished-task notice: what happened and when, in place of the duration. */
  readonly event?:
    | {
        readonly label: string;
        readonly timestamp: string;
        readonly status?: OrchestrationV2TurnItem["status"] | null;
      }
    | undefined;
  /** Calm creation timestamp shown for standalone running rows in the timeline. */
  readonly startedTimestamp?: string | null | undefined;
  readonly mode?: MatterSubagentRowMode | undefined;
  readonly elapsed: ReactNode;
  readonly openable: boolean;
  readonly leaving?: boolean;
}) {
  const gt = useGT();
  const m = useMessages();
  const mode: MatterSubagentRowMode = props.mode ?? "timeline";
  const provider = useMatterSubagentProvider(props);
  const tone = matterSubagentTone(props.status);
  const leaving = props.leaving === true;
  const running = tone === "running" && !props.attention && !leaving;
  const showLiveStep = mode !== "timeline" && running && !props.event;
  const meta = props.remote ? gt`on ${{ environment: props.remote.label }}` : provider.account;
  const step = useMatterLiveActivity(
    showLiveStep
      ? (props.remote ??
          (props.childThreadId
            ? scopeThreadRef(props.environmentId, ThreadId.make(props.childThreadId))
            : null))
      : null,
    props.title,
  );
  // Standalone running rows stay calm in chat scrollback (composer tray owns live streaming steps);
  // explicitly expanded batch members and workflows still show calm non-shimmering step text.
  const detail = props.attention
    ? props.detail
    : showLiveStep
      ? (step ?? liveProgressPhrase(props.detail, props.title, m))
      : running && !props.event
        ? null
        : props.detail;
  const settledPathDetail =
    !running &&
    !props.attention &&
    detail !== null &&
    detail.includes("/") &&
    !detail.includes(" ");
  const [detailArrived, setDetailArrived] = useState(false);
  const [prevDetail, setPrevDetail] = useState(detail);
  if (detail !== prevDetail) {
    setDetailArrived(prevDetail === null && detail !== null);
    setPrevDetail(detail);
  }
  const timelineRunning = mode === "timeline" && tone === "running" && !props.event;
  const memberRunning =
    (mode === "batch-member" || mode === "workflow-member") && tone === "running" && !props.event;
  const stateLabel = props.event
    ? props.event.label
    : timelineRunning
      ? props.status === "pending"
        ? gt({ context: "subagent status" })`Queued`
        : gt({ context: "subagent status" })`Started`
      : memberRunning
        ? props.status === "pending"
          ? gt({ context: "subagent status" })`Queued`
          : gt({ context: "subagent status" })`Running`
        : tone === "failed"
          ? gt({ context: "subagent status" })`Failed`
          : tone === "stopped"
            ? gt({ context: "subagent status" })`Stopped`
            : tone === "idle"
              ? gt({ context: "subagent status" })`Idle`
              : "";
  // The row tells what happened then; the agent may have run again since.
  const outcome = props.event?.status ? matterSubagentTone(props.event.status) : tone;
  const stateTone =
    outcome === "failed"
      ? "failed"
      : props.attention
        ? "attention"
        : props.event || timelineRunning
          ? "event"
          : tone;
  return (
    <>
      <MatterSubagentMark driver={provider.driver} live={tone === "running"} />
      <span data-matter-subagent-text data-tone={tone}>
        <span data-matter-subagent-title>
          <span data-matter-subagent-name>{props.title}</span>
          {meta ? <span data-matter-subagent-meta>{meta}</span> : null}
        </span>
        {settledPathDetail ? (
          <span data-matter-subagent-detail>
            <MiddleTruncate value={detail} showTitle={false} className="flex" />
          </span>
        ) : (
          <span
            data-matter-subagent-detail
            data-attention={props.attention || undefined}
            data-detail-enter={detailArrived || undefined}
            hidden={detail === null}
          >
            <MatterLiveText text={detail ?? ""} hold={leaving} />
          </span>
        )}
      </span>
      <span data-matter-subagent-state data-tone={stateTone} data-outcome={outcome}>
        <MatterLiveText data-matter-subagent-state-label text={stateLabel} hold={leaving} />
        {props.event ? (
          <span data-matter-subagent-time>{props.event.timestamp}</span>
        ) : timelineRunning ? (
          props.startedTimestamp ? (
            <span data-matter-subagent-time>{props.startedTimestamp}</span>
          ) : null
        ) : memberRunning || tone === "idle" ? null : (
          <span data-matter-subagent-time>{props.elapsed}</span>
        )}
      </span>
      {props.openable ? (
        <span aria-hidden data-matter-wl-chevron>
          <ChevronRightIcon className="size-3 shrink-0" />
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

/** A workflow's calm status tally: "· 2 running · 1 done", none once every agent is done. */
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
        <MatterLiveText text={text} hold={leaving} />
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
  readonly namesPreview?: MatterSubagentBatchNames | null | undefined;
  readonly expanded?: boolean | undefined;
  readonly needYou?: number | undefined;
  readonly startedTimestamp?: string | null | undefined;
  readonly elapsed: ReactNode;
}) {
  const gt = useGT();
  const statuses = props.agents.map(({ status }) => status);
  const counts = matterSubagentCounts(statuses);
  const live = counts.running > 0;
  const needYou = props.needYou ?? 0;
  const allQueued = live && props.agents.every(({ status }) => status === "pending");
  // One mark per provider: three identical glyphs say less than one.
  const marks = props.agents.filter(
    (agent, index) =>
      props.agents.findIndex(
        (other) => other.item.providerInstanceId === agent.item.providerInstanceId,
      ) === index,
  );
  const previewText =
    !props.expanded && props.namesPreview
      ? props.namesPreview.overflow > 0
        ? gt({
            context: "subagent batch preview with remaining count",
          })`${{ names: props.namesPreview.names }}, +${{ count: props.namesPreview.overflow }}`
        : props.namesPreview.names
      : null;

  let trailingTone: "attention" | "failed" | "event" | "done" | "stopped" = "done";
  let trailingLabel = "";
  let trailingTime: ReactNode = null;
  if (needYou > 0) {
    trailingTone = "attention";
    trailingLabel = gt`${plural(
      { count: needYou },
      {
        one: part`${{ count: needYou }} needs you`,
        other: part`${{ count: needYou }} need you`,
      },
    )}`;
  } else if (counts.failed > 0) {
    trailingTone = "failed";
    trailingLabel = gt`${{ count: counts.failed }} failed`;
    if (!live) trailingTime = props.elapsed;
  } else if (live && counts.done > 0) {
    trailingTone = "event";
    trailingLabel = gt({
      context: "subagent batch partial completion",
    })`${{ done: counts.done }}/${{ total: props.agents.length }} done`;
  } else if (live) {
    trailingTone = "event";
    trailingLabel = allQueued
      ? gt({ context: "subagent status" })`Queued`
      : gt({ context: "subagent status" })`Started`;
    trailingTime = props.startedTimestamp ?? null;
  } else if (counts.stopped > 0 && counts.done === 0) {
    trailingTone = "stopped";
    trailingLabel = gt({ context: "subagent status" })`Stopped`;
    trailingTime = props.elapsed;
  } else {
    trailingTone = "done";
    trailingTime = props.elapsed;
  }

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
        {previewText ? (
          <span data-matter-subagent-preview>
            <span data-matter-subagent-preview-text>{previewText}</span>
          </span>
        ) : null}
        <ChevronRightIcon aria-hidden data-matter-subagent-chevron className="size-3.5 shrink-0" />
      </span>
      <span data-matter-subagent-state data-tone={trailingTone}>
        {trailingLabel ? (
          <MatterLiveText data-matter-subagent-state-label text={trailingLabel} />
        ) : null}
        {trailingTime ? <span data-matter-subagent-time>{trailingTime}</span> : null}
      </span>
    </>
  );
}
