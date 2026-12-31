// oxlint-disable effecttsgo/global-timers, effecttsgo/crypto-random-uuid -- Runs on the media socket's callback loop.
import type {
  MatterGlobalVoiceActionRequest as Request,
  MatterGlobalVoiceActionResult as Result,
  MatterGlobalVoiceDestination as Destination,
  MatterGlobalVoiceStart,
} from "@t3tools/contracts/matterGlobalVoice";
import type { VoiceRuntimeServerMessage } from "../../../../../matter/voice-assistant/runtimeProtocol.ts";
import { hasExplicitDelegationIntent, requestedVoiceDriver } from "./voiceDelegationGuard.ts";

type Intent = Pick<Request, "operation" | "query" | "text" | "destination" | "provider">;
const uncertain = "I couldn't verify delivery.";
const refusal = "Please handle that in chat.";
export const unsafeVoiceTask = (text: string) =>
  /\b(?:approve|deny|accept|allow|grant|authorize|permit|permissions?|sudo|rm|format disk|disable safeguards|skip approval|go ahead|full access|bypass|delete|destroy|wipe|erase|remove|drop|reset|revoke|force push|restart|shutdown|shut down|never mind|no wait|cancel that)\b/i.test(
    text,
  );

function intentFor(raw: string): Intent | string | null {
  const text = raw
    .trim()
    .replace(/^(?:hey[, ]+)?(?:matter[, ]+)?(?:(?:please|can you|could you|would you)[, ]+)*/i, "")
    .replace(/[.!?]+$/, "")
    .trim();
  if (unsafeVoiceTask(text)) return refusal;
  const send =
    /^send (?:a message )?to (?:the )?(.+?)(?: thread)?(?:[, ]+(?:a message (?:that|saying)|saying|that) | thread[,：:]? |: )(.+)$/i.exec(
      text,
    );
  if (send) {
    const body = send[2]!.trim();
    if (
      !body ||
      /^(?:a message(?: that| saying)?|that|saying|something|it|this)$/i.test(body) ||
      /^(?:this|that|current|active|last|it|a|any)$/i.test(send[1]!) ||
      /\b(?:or|and)\b/i.test(send[1]!) ||
      /\b(?:and then|also send|instead|actually|scratch that|wait no)\b/i.test(body)
    )
      return refusal;
    return {
      operation: "send_to_thread",
      query: send[1]!.trim(),
      text:
        body.charAt(0).toUpperCase() +
        body.slice(1) +
        (/[.!?]$/.test(raw.trim()) ? raw.trim().slice(-1) : "."),
    };
  }
  if (/^(?:list|show)(?: me)?(?: my| the| all)?(?: active| running)? threads$/i.test(text))
    return { operation: "list_threads" };
  const namedStatus =
    /^(?:what(?:'s| is) )?(?:the )?(?:thread )?status (?:of|on|for) (?:the )?(.+?)(?: thread)?$/i.exec(
      text,
    );
  if (namedStatus) return { operation: "thread_status", query: namedStatus[1]! };
  const status = /^(?:check(?: on)?|how(?:'s| is)) (?:the )?(.+?) thread(?: doing)?$/i.exec(text);
  if (status) return { operation: "thread_status", query: status[1]! };
  const launch =
    /^(?:start|create|launch|open) (?:a )?(?:new )?(?:(claude|codex) )?thread in (?:the )?(.+?)(?: project)? (?:to|for) (.+)$/i.exec(
      text,
    );
  if (launch) {
    const provider = requestedVoiceDriver(launch[1] ?? "");
    return {
      operation: "launch_thread",
      query: launch[2]!,
      text: launch[3]!,
      ...(provider ? { provider } : {}),
    };
  }
  if (hasExplicitDelegationIntent(text)) return "Name a project and a task to start a new thread.";
  if (/^(?:send|tell|message|approve|confirm|forward)\b|\bsend .+ thread\b/i.test(text))
    return "Please name one thread and say the message.";
  return null;
}

type FollowUp = { intent: Intent; choices: readonly Destination[]; expires: number };
export class GlobalVoice {
  private followUp: FollowUp | null = null;
  private pending: { request: Request; finish: (result: Result | null) => void } | null = null;
  private readonly start: MatterGlobalVoiceStart;
  private readonly send: (frame: VoiceRuntimeServerMessage) => void;
  private readonly now: () => number;
  private readonly work: import("./voiceWork.ts").VoiceWork | undefined;
  private readonly environmentId: string | undefined;
  constructor(
    start: MatterGlobalVoiceStart,
    send: (frame: VoiceRuntimeServerMessage) => void,
    now: () => number,
    work?: import("./voiceWork.ts").VoiceWork,
    environmentId?: string,
  ) {
    this.start = start;
    this.work = work;
    this.environmentId = environmentId;
    this.send = send;
    this.now = now;
  }
  cancel(clear = false) {
    if (clear) this.followUp = null;
    const current = this.pending;
    if (!current) return;
    const { sessionId, turnId, actionId } = current.request;
    current.finish(null);
    this.send({ type: "global-action-cancel", sessionId, turnId, actionId });
  }
  result(result: Result) {
    const request = this.pending?.request;
    if (
      request &&
      request.sessionId === result.sessionId &&
      request.actionId === result.actionId &&
      request.turnId === result.turnId &&
      request.operation === result.operation &&
      request.deadlineMs === result.deadlineMs &&
      this.now() < request.deadlineMs
    )
      this.pending?.finish(result);
  }
  private ask(turnId: number, intent: Intent, phase: Request["phase"]) {
    const { sessionId, target } = this.start;
    const request: Request = {
      ...intent,
      type: "global-action",
      phase,
      sessionId,
      target,
      turnId,
      actionId: crypto.randomUUID(),
      deadlineMs: Math.floor(this.now() + 5000),
    };
    return new Promise<Result | null>((resolve) => {
      const timeout = setTimeout(() => this.cancel(), 5000);
      this.pending = {
        request,
        finish: (result) => {
          clearTimeout(timeout);
          this.pending = null;
          resolve(result);
        },
      };
      this.send(request);
    });
  }
  async route(
    turnId: number,
    raw: string,
    computer: boolean,
    live: () => boolean,
  ): Promise<string | null> {
    const { sessionId, target } = this.start;
    const progress = (actionPill: string, state: "acting" | "choosing" = "acting") =>
      this.send({ type: "global-progress", turnId, sessionId, state, actionPill });
    const previous = this.followUp;
    this.followUp = null;
    let intent = intentFor(raw);
    const answer = raw
      .toLowerCase()
      .replace(/[.!?]+$/, "")
      .replace(/^the /, "");
    if (previous && previous.expires > this.now()) {
      if (previous.intent.operation === "launch_thread" && /^(yes|start it|confirm)$/.test(answer))
        intent = previous.intent;
      else {
        const index = ["first", "first one", "one", "1"].includes(answer)
          ? 0
          : ["second", "second one", "two", "2"].includes(answer)
            ? 1
            : -1;
        const destination = previous.choices[index];
        if (destination) intent = { ...previous.intent, destination };
        else if (!intent || index >= 0) return "Cancelled.";
      }
    } else if (/^(first|second)( one)?$/.test(answer)) return "Please name the destination again.";
    if (typeof intent === "string") return intent;
    if (!intent) {
      if (computer) return "Computer controls are off in Global Voice Mode.";
      if (target.kind === "general") return null;
      intent = { operation: "primary_bot_turn", text: raw };
    }
    const { operation } = intent;
    if (operation === "launch_thread" && intent !== previous?.intent) {
      this.followUp = { intent, choices: [], expires: this.now() + 20000 };
      progress("Confirm launch", "choosing");
      return `Start a thread in ${intent.query} to ${intent.text}? Say yes or cancel.`;
    }
    if ((operation === "send_to_thread" || operation === "thread_status") && !intent.destination) {
      progress("Finding · " + intent.query);
      const result = await this.ask(turnId, { operation, query: intent.query! }, "resolve");
      if (!live() || !result) return "I couldn't reach the destination.";
      if (result.outcome !== "ok" && result.outcome !== "choice")
        return result.summary || "I couldn't find that thread.";
      const choices = result.candidates?.slice(0, 2) ?? [];
      if (!choices.length) return "I couldn't find that thread.";
      if (result.outcome === "choice" || choices.length > 1) {
        this.followUp = { intent, choices, expires: this.now() + 20000 };
        const labels = choices
          .map((d) => [d.displayName, d.hostLabel].filter(Boolean).join(" on "))
          .join(" or ");
        progress(labels, "choosing");
        return `Which one, ${labels}? Say first${choices.length > 1 ? " or second" : ""}.`;
      }
      intent = { ...intent, destination: choices[0]! };
    }
    if (!live()) return null;
    const d = intent.destination;
    progress(
      [
        operation === "send_to_thread"
          ? "Sending"
          : operation === "launch_thread"
            ? "Starting"
            : operation === "primary_bot_turn"
              ? "Asking"
              : "Checking",
        d?.displayName ??
          (target.kind === "primary_bot" && operation === "primary_bot_turn"
            ? target.botName
            : intent.query),
        d?.hostLabel,
      ]
        .filter(Boolean)
        .join(" · "),
    );
    const release =
      operation === "thread_status" || operation === "list_threads"
        ? undefined
        : this.work?.reserve(d?.threadId);
    if (release === null) return "Please wait for the current work to finish.";
    let result: Result | null;
    try {
      result = await this.ask(turnId, intent, "execute");
    } finally {
      release?.();
    }
    if (!result || result.outcome === "unknown") return uncertain;
    const { receipt, summary } = result;
    if (result.outcome !== "ok") return summary || "The destination is unavailable.";
    if (operation === "list_threads" || operation === "thread_status") return summary.slice(0, 500);
    if (
      !receipt ||
      (d && (receipt.environmentId !== d.environmentId || receipt.threadId !== d.threadId)) ||
      (operation === "primary_bot_turn" &&
        target.kind === "primary_bot" &&
        receipt.environmentId !== target.environmentId)
    )
      return uncertain;
    if (receipt.delivery === "unknown") return uncertain;
    if (receipt.delivery === "failed") return summary || "Delivery failed.";
    if (receipt.runId && receipt.environmentId === this.environmentId) {
      this.work?.track(
        {
          taskId: result.actionId,
          turnId,
          environmentId: receipt.environmentId,
          threadId: receipt.threadId,
          runId: receipt.runId,
        },
        this.now(),
        receipt.delivery === "queued",
      );
    }
    if (receipt.delivery === "waiting")
      return summary.slice(0, 500) || "Still waiting for a reply.";
    if (!receipt.messageId && !receipt.runId) return uncertain;
    if (receipt.delivery === "queued") return `Queued that for ${receipt.displayName}.`;
    if (operation === "primary_bot_turn")
      return summary.slice(0, 500) || "Still waiting for a reply.";
    return operation === "launch_thread"
      ? "Started the thread."
      : `Done, I sent that to ${receipt.displayName}.`;
  }
}
