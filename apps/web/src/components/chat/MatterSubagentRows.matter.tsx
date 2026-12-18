import { useAtomValue } from "@effect/atom-react";
import {
  matterSubagentCounts,
  matterSubagentTone,
} from "@t3tools/client-runtime/matter/subagent-rows";
import {
  ASIDE_ADDON_ID,
  type EnvironmentId,
  type OrchestrationV2RemoteTaskChild,
  type OrchestrationV2TurnItem,
  type ProviderDriverKind,
  type ProviderInstanceId,
  type ServerProvider,
} from "@t3tools/contracts";
import { part, plural, useGT } from "gt-react";
import { BotIcon, ChevronRightIcon, GlobeIcon } from "lucide-react";
import type { ReactNode } from "react";

import {
  brandProviderInstanceEntries,
  deriveProviderInstanceEntries,
  shouldShowInstanceBadge,
} from "../../providerInstances";
import { serverEnvironment } from "../../state/server";
import { observeVisibleAnimation } from "../../lib/visibleAnimation";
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
  readonly environmentId: EnvironmentId;
  readonly providerInstanceId: ProviderInstanceId;
  readonly driver: ProviderDriverKind | undefined;
  readonly remote: OrchestrationV2RemoteTaskChild | undefined;
  readonly title: string;
  readonly detail: string | null;
  readonly status: Status;
  /** A finished-task notice: what happened and when, in place of the live timer. */
  readonly event?: { readonly label: string; readonly timestamp: string } | undefined;
  readonly elapsed: ReactNode;
  readonly openable: boolean;
}) {
  const gt = useGT();
  const provider = useMatterSubagentProvider(props);
  const tone = matterSubagentTone(props.status);
  const meta = props.remote ? gt`on ${{ environment: props.remote.label }}` : provider.account;
  const pathDetail =
    props.detail !== null && props.detail.includes("/") && !props.detail.includes(" ");
  // A path's middle truncation clips in scroll containers, which `background-clip: text` paints
  // blank, so a path step leaves the glint on the name.
  const glint = tone !== "running" ? null : props.detail === null || pathDetail ? "name" : "detail";
  return (
    <>
      <MatterSubagentMark driver={provider.driver} live={tone === "running"} />
      <span data-matter-subagent-text data-tone={tone}>
        <span data-matter-subagent-title>
          {/* Like the Timeline's nested rows, a running subagent glints on its step, or on its
              name while it has none. */}
          <span
            ref={glint === "name" ? observeVisibleAnimation : undefined}
            data-matter-subagent-name
            data-matter-pulse={glint === "name" || undefined}
          >
            {props.title}
          </span>
          {meta ? <span data-matter-subagent-meta>{meta}</span> : null}
        </span>
        {props.detail === null ? null : (
          <span data-matter-subagent-detail>
            {pathDetail ? (
              <MiddleTruncate value={props.detail} showTitle={false} className="flex" />
            ) : glint === "detail" ? (
              <span ref={observeVisibleAnimation} data-matter-pulse>
                {props.detail}
              </span>
            ) : (
              props.detail
            )}
          </span>
        )}
      </span>
      <span data-matter-subagent-state data-tone={props.event ? "event" : tone}>
        {props.event ? (
          <>
            <span>{props.event.label}</span>
            <span data-matter-subagent-time>{props.event.timestamp}</span>
          </>
        ) : tone === "running" || tone === "done" ? (
          <span data-matter-subagent-time>{props.elapsed}</span>
        ) : (
          <>
            <span>
              {tone === "failed"
                ? gt({ context: "subagent status" })`Failed`
                : tone === "stopped"
                  ? gt({ context: "subagent status" })`Stopped`
                  : gt({ context: "subagent status" })`Idle`}
            </span>
            {tone === "idle" ? null : <span data-matter-subagent-time>{props.elapsed}</span>}
          </>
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
  return tally.map((part) => (
    <span
      key={part.tone}
      ref={part.tone === "running" ? observeVisibleAnimation : undefined}
      data-matter-subagent-count
      data-tone={part.tone}
      data-matter-pulse={part.tone === "running" || undefined}
    >
      {part.text}
    </span>
  ));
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
        <span data-matter-wl-verb>{props.label}</span>
        <MatterSubagentTally statuses={statuses} needYou={props.needYou} />
        <ChevronRightIcon aria-hidden data-matter-subagent-chevron className="size-3.5" />
      </span>
      <span data-matter-wl-duration>{props.elapsed}</span>
    </>
  );
}
