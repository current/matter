import {
  MatterGlobalVoiceActionResult,
  type MatterGlobalVoiceActionRequest as Request,
  type MatterGlobalVoiceHostEvent as Event,
  type MatterGlobalVoiceDestination as Destination,
} from "@t3tools/contracts/matterGlobalVoice";
import * as Schema from "effect/Schema";
import { msg, getMessages } from "gt-react";
import { rankVoiceTargets, voiceName } from "@t3tools/client-runtime/matter/global-voice";
import { MatterApiError, matterApiRequest } from "../addons/matterApi";
import { matterBotVoiceRefusal } from "../components/bots/matter/matterBotsApi";
import { globalBotTalk, primaryVoiceBot } from "../components/bots/matter/globalBotTalk";
import { liveVoiceTargets, voiceHosts, type VoiceHost } from "./globalVoiceTargets";

type Result = MatterGlobalVoiceActionResult;
const isApiError = Schema.is(MatterApiError);
const decode = Schema.decodeUnknownSync(MatterGlobalVoiceActionResult);
const botUnavailable = msg(
  "Select the current primary bot or switch to General Assistant in Voice settings.",
);
const unavailable = msg("Connect or update the destination machine and try again.");

async function post(host: VoiceHost, request: Request, signal: AbortSignal) {
  const write = request.phase === "execute" && request.operation !== "thread_status";
  if (!host.config || !host.current(write) || signal.aborted || Date.now() >= request.deadlineMs)
    return null;
  const result = decode(
    await matterApiRequest(host.config, "/api/mattr/voice-assistant/thread-action", {
      method: "POST",
      body: { ...request, environmentId: host.id, target: { kind: "general" } },
      signal,
    }),
  );
  if (
    !host.current(write) ||
    result.sessionId !== request.sessionId ||
    result.actionId !== request.actionId ||
    result.operation !== request.operation ||
    result.turnId !== request.turnId ||
    result.deadlineMs !== request.deadlineMs ||
    (result.receipt &&
      (result.receipt.environmentId !== host.id ||
        (request.destination && result.receipt.threadId !== request.destination.threadId)))
  )
    throw new Error("Unverified destination");
  return result.receipt
    ? { ...result, receipt: { ...result.receipt, hostLabel: host.hostLabel } }
    : result;
}

export async function routeGlobalVoice(
  request: Request,
  signal: AbortSignal,
  hosts = voiceHosts(),
): Promise<Result> {
  const {
    operation,
    actionId,
    sessionId,
    turnId,
    deadlineMs,
    phase,
    target,
    destination,
    query = "",
  } = request;
  const frame = { operation, actionId, sessionId, turnId, deadlineMs };
  const reply = (
    outcome: Result["outcome"],
    summary: string,
    candidates?: readonly Destination[],
  ): Result => ({
    ...frame,
    type: "global-action-result",
    outcome,
    summary,
    ...(candidates ? { candidates } : {}),
  });
  const m = await getMessages();
  const offline = reply("unavailable", m(unavailable));
  const botError = reply("unavailable", m(botUnavailable));
  if (signal.aborted || Date.now() >= deadlineMs) return offline;
  try {
    if (operation === "primary_bot_turn") {
      if (target.kind !== "primary_bot" || phase !== "execute" || !request.text) return botError;
      const host = hosts.find((h) => h.id === target.environmentId);
      if (!host?.current(true)) return offline;
      const result = await globalBotTalk(host, target, request.text, actionId, deadlineMs, signal);
      return result ? { ...reply("ok", result.summary), receipt: result.receipt } : botError;
    }
    if (operation === "launch_thread") {
      const [project, machine, ...extra] = voiceName(query).split(" on ");
      const matches = hosts.flatMap((host) =>
        host.projects
          .filter(
            (p) =>
              voiceName(p.title) === project?.replace(/ project$/, "") &&
              (!machine ||
                [host.machine, host.hostLabel].some((label) => voiceName(label) === machine)),
          )
          .map((p) => ({ host, projectId: p.id })),
      );
      const match = matches[0];
      if (
        phase !== "execute" ||
        extra.length ||
        !match ||
        matches.length !== 1 ||
        (!machine && hosts.some((h) => !h.current()))
      )
        return reply("unavailable", m(msg("Name one project and machine.")));
      return (
        (await post(match.host, { ...request, projectId: match.projectId }, signal)) ?? offline
      );
    }
    if (destination) {
      const host = hosts.find((h) => h.id === destination.environmentId);
      if (!host || !liveVoiceTargets(host.id, [destination]).length) return offline;
      return (await post(host, request, signal)) ?? offline;
    }
    if (phase !== "resolve" && operation !== "list_threads") return offline;
    let incomplete = false;
    const groups = await Promise.all(
      hosts.map(async (host) => {
        const timeout = AbortSignal.timeout(Math.max(0, Math.floor(deadlineMs - Date.now() - 550)));
        const result = await post(
          host,
          { ...frame, type: "global-action", phase: "resolve", target: { kind: "general" } },
          AbortSignal.any([signal, timeout]),
        ).catch(() => null);
        if (!result?.candidates || result.outcome !== "ok") {
          incomplete = true;
          return [];
        }
        return liveVoiceTargets(host.id, result.candidates).map((d) => ({
          ...d,
          machine: host.machine,
          hostLabel: host.hostLabel,
          project: host.projects.find((p) => p.id === d.projectId)?.title ?? "",
        }));
      }),
    );
    const all = groups.flatMap((group, index) => {
      if (!hosts[index]?.current()) {
        incomplete = true;
        return [];
      }
      return group;
    });
    if (!all.length && incomplete) return offline;
    if (operation === "list_threads")
      return reply(
        "ok",
        all
          .sort((a, b) => b.updated - a.updated)
          .slice(0, 4)
          .map((d) => d.displayName + " · " + d.hostLabel)
          .join(", ") || m(msg("No active threads.")),
      );
    const { unique, candidates } = rankVoiceTargets(query, all);
    if (!candidates.length)
      return incomplete ? offline : reply("failed", m(msg("I couldn't find that thread.")));
    return reply(
      unique && !incomplete ? "ok" : "choice",
      "",
      candidates.map(
        ({
          environmentId,
          threadId,
          displayName,
          hostLabel = environmentId,
          projectId,
          project,
        }) => ({
          environmentId,
          threadId,
          displayName,
          hostLabel: candidates.length > 1 && project ? hostLabel + " · " + project : hostLabel,
          ...(projectId ? { projectId } : {}),
        }),
      ),
    );
  } catch (error) {
    if (isApiError(error) && error.status < 500) {
      if (operation !== "primary_bot_turn") return offline;
      const refusal = matterBotVoiceRefusal(error);
      if (refusal?.error === "request_waiting")
        return reply("failed", m(msg("A request needs your attention in chat.")));
      if (refusal?.error === "request_unknown")
        return reply("failed", m(msg("I couldn't check requests on a linked machine.")));
      if (error.status === 429)
        return reply("failed", m(msg("The bot has reached its limit. Try again later.")));
      return error.status === 404 || error.code === "conflict" ? botError : offline;
    }
    return reply("unknown", m(msg("I couldn't verify delivery.")));
  }
}

export function globalVoiceBroker(
  send: (result: Result) => void,
  origin: (id: string | null) => void,
  error: (message: string) => void,
) {
  let session: string | null = null;
  let targetKey = "";
  const seen = new Set<string>();
  const key = (target: Request["target"]) =>
    target.kind === "general"
      ? "general"
      : JSON.stringify([target.environmentId, target.expectedBotId]);
  const actions = new Map<string, AbortController>();
  let start: AbortController | null = null;
  function end() {
    start?.abort();
    for (const action of actions.values()) action.abort();
    actions.clear();
    seen.clear();
    session = null;
    origin(null);
  }
  function handle(event: Event) {
    if (event.type === "global-configuration-error") return error(event.message);
    if (event.type === "starting" && event.origin === "global") {
      if (session === event.sessionId) return;
      end();
      session = event.sessionId;
      origin(session);
      const target = event.target;
      targetKey = key(target);
      if (target.kind === "primary_bot") {
        start = new AbortController();
        const host = voiceHosts().find((h) => h.id === target.environmentId);
        const check = host
          ? primaryVoiceBot(host, AbortSignal.any([start.signal, AbortSignal.timeout(4000)]))
          : Promise.resolve(null);
        void check
          .catch(() => null)
          .then(async (bot) => {
            const m = await getMessages();
            if (session === event.sessionId && bot?.expectedBotId !== target.expectedBotId)
              error(m(botUnavailable));
          });
      }
      return;
    }
    if (!session || event.sessionId !== session) return;
    if (event.type === "global-ended") return end();
    if (event.type === "global-action-cancel") return actions.get(event.actionId)?.abort();
    if (
      event.type !== "global-action" ||
      key(event.target) !== targetKey ||
      seen.has(event.actionId) ||
      event.deadlineMs <= Date.now()
    )
      return;
    const action = new AbortController();
    seen.add(event.actionId);
    actions.set(event.actionId, action);
    const signal = AbortSignal.any([
      action.signal,
      AbortSignal.timeout(Math.max(0, Math.floor(event.deadlineMs - Date.now()))),
    ]);
    void routeGlobalVoice(event, signal)
      .then((result) => {
        if (!signal.aborted && session === event.sessionId) send(result);
      })
      .finally(() => {
        if (actions.get(event.actionId) === action) actions.delete(event.actionId);
      });
  }
  return { handle, end };
}
