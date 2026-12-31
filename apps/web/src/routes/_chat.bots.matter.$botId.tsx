import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import type { MatterBotMemoryOwnerScope } from "@t3tools/contracts/matterNativeBots";
import { createFileRoute, redirect } from "@tanstack/react-router";
import { MatterBotHostUnavailable } from "../components/bots/matter/MatterBotHostUnavailable";

import { MatterBotPage, type MatterBotTab } from "../components/bots/matter/MatterBotPage";
import { useMatterBotHost, matterBotHostSearch } from "../components/bots/matter/matterBotHosts";

interface MatterBotSearch {
  /** Only an omitted host means the primary environment. */
  readonly environmentId?: EnvironmentId | undefined;
  readonly invalidHost?: true;
  readonly file?: string;
  /** With `file`: the 1-based line the memory editor selects. */
  readonly line?: number;
  readonly scope?: MatterBotMemoryOwnerScope;
  readonly topic?: string | undefined;
  readonly tab?: Exclude<MatterBotTab, "chat"> | undefined;
}

const TABS = new Set([
  "overview",
  "computer",
  "files",
  "memory",
  "email",
  "routines",
  "calls",
  "settings",
]);

function matterBotSearch(search: Record<string, unknown>): MatterBotSearch {
  const { tab, file, topic, line, scope } = search;
  const lineNumber = typeof line === "string" ? Number(line) : line;
  const host = matterBotHostSearch(search);
  // A topic link must name its computer. An invalid selection never opens Main implicitly.
  if (topic !== undefined && !host.environmentId) return { invalidHost: true };
  return {
    ...host,
    ...(topic !== undefined ? { topic: typeof topic === "string" ? topic : "" } : {}),
    ...(tab === "memory" && typeof file === "string" ? { file } : {}),
    ...(tab === "memory" && (scope === "personal" || scope === "shared") ? { scope } : {}),
    ...(tab === "memory" &&
    typeof file === "string" &&
    typeof lineNumber === "number" &&
    Number.isSafeInteger(lineNumber) &&
    lineNumber >= 1
      ? { line: lineNumber }
      : {}),
    ...(typeof tab === "string" && TABS.has(tab) ? { tab: tab as MatterBotSearch["tab"] } : {}),
  };
}

function MatterBotRoute() {
  const { botId } = Route.useParams();
  const { environmentId, invalidHost, tab, file, line, scope, topic } = Route.useSearch();
  const host = useMatterBotHost(invalidHost ? null : environmentId);
  const canRecover = host.status === "disconnected" && tab === "overview";
  if (host.status !== "enabled" && !canRecover) {
    return <MatterBotHostUnavailable host={host} />;
  }
  return (
    <MatterBotPage
      key={JSON.stringify([host.environmentId, botId])}
      botId={botId}
      environmentId={environmentId ?? null}
      memoryFile={file}
      memoryLine={line}
      memoryScope={scope}
      topic={topic}
      tab={tab ?? "chat"}
    />
  );
}

export const Route = createFileRoute("/_chat/bots/matter/$botId")({
  validateSearch: matterBotSearch,
  beforeLoad: ({ location }) => {
    // Health was a tab here before it moved to the Bots page.
    if (new URLSearchParams(location.searchStr).get("tab") === "health")
      throw redirect({ to: "/bots", replace: true });
  },
  component: MatterBotRoute,
});
