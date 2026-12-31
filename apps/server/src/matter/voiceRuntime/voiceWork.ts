import type { MatterVoiceWork } from "@t3tools/contracts/matterVoiceSession";
import { voiceSpeech } from "./voiceSpeech.ts";

type Status = MatterVoiceWork["status"];
type Receipt = Pick<MatterVoiceWork, "taskId" | "turnId" | "environmentId" | "threadId" | "runId">;
export type WorkSnapshot = {
  status: Status;
  summary?: string;
  requestId?: string;
  /** The run the words were moved into, when it is no longer the one they started. */
  runId?: string;
  /** True when `summary` is the bot's actual reply rather than a short status update. */
  isAnswer?: boolean;
  /** Quick answers the busy turn gave, by the message each one answers. */
  quick?: ReadonlyArray<{ readonly messageId: string; readonly text: string }>;
};
export type VoiceWorkSpeech = {
  readonly text: string;
  readonly kind: "answer" | "status";
};
export type VoiceWorkAnnouncement = VoiceWorkSpeech & {
  readonly status: Status;
  readonly taskId: string;
  readonly threadId: string;
};
const terminal = (status: Status) => ["completed", "failed", "cancelled"].includes(status);
const lines: Record<Status, string> = {
  queued: "The task is queued.",
  running: "The task is running.",
  needsInput: "A task needs your input in chat.",
  cancelling: "I requested a stop.",
  cancelled: "The task stopped.",
  completed: "The task finished. See the result in chat.",
  failed: "The task failed. See chat for details.",
};

/** Said once while a chat's agent works on; after it, silence until the reply. */
const STILL_WORKING = "Still working on it.";

const ANSWER_SPEECH_MAX_CHARS = 650;
const REST_IN_CHAT = "The rest is in the chat.";

/**
 * Prepares a completed assistant reply for spoken playback without discarding replies longer than
 * 300 characters or aborting on inline links/code: cleans markdown into natural speech and trims
 * long answers at a sentence or word boundary with a short "The rest is in the chat." tail.
 */
export function formatVoiceAnswerForSpeech(
  raw: string,
  maxChars = ANSWER_SPEECH_MAX_CHARS,
): string {
  const withoutFences = raw.replace(/```[\s\S]*?```/g, " ");
  const cleaned = withoutFences
    // Preserve link labels, drop raw URLs.
    .replace(/\[([^\]]+)\]\((?:https?:\/\/|mailto:)[^)]+\)/g, "$1")
    .replace(/https?:\/\/\S+|www\.\S+/g, "")
    // Strip markdown punctuation while keeping readable prose.
    .replace(/^#{1,6}\s+/gm, "")
    .replace(/^\s*[-*+•]\s+/gm, "")
    .replace(/^\s*\d+\.\s+/gm, "")
    .replace(/[`*_~>|]/g, "")
    .replace(/\s+/g, " ")
    .trim();
  if (!cleaned) {
    return raw.trim() ? "I posted the details in the chat." : "";
  }
  if (cleaned.length <= maxChars) return cleaned;
  const budget = Math.max(80, maxChars - REST_IN_CHAT.length - 1);
  const head = cleaned.slice(0, budget);
  const sentenceEnd = Math.max(
    head.lastIndexOf(". "),
    head.lastIndexOf("! "),
    head.lastIndexOf("? "),
  );
  if (sentenceEnd >= Math.floor(budget * 0.45)) {
    return `${head.slice(0, sentenceEnd + 1).trim()} ${REST_IN_CHAT}`;
  }
  const wordEnd = head.lastIndexOf(" ");
  const clipped = (wordEnd >= 40 ? head.slice(0, wordEnd) : head).replace(/[,;:\s]+$/, "");
  const punctuated = /[.!?]$/.test(clipped) ? clipped : `${clipped}.`;
  return `${punctuated} ${REST_IN_CHAT}`;
}

type Job = {
  event: MatterVoiceWork;
  next: number;
  busy: boolean;
  pollAfter: number;
  /** The run answers what was said in its own chat: the messages whose quick answer is still to be spoken. */
  asked?: Set<string>;
};
type QueuedSpeech = {
  readonly event: MatterVoiceWork;
  readonly kind: "answer" | "status";
  readonly text: string;
};

export class VoiceWork {
  private launching = 0;
  reserve(threadId?: string) {
    if (!this.canStart(threadId)) return null;
    this.launching++;
    return () => {
      this.launching--;
    };
  }
  private readonly jobs = new Map<string, Job>();
  private readonly stopping = new Set<string>();
  private readonly speech = new Map<string, QueuedSpeech>();
  private readonly listeners = new Set<(event: MatterVoiceWork) => void>();
  private emit(event: MatterVoiceWork) {
    for (const send of this.listeners) send(event);
  }
  outstanding() {
    return [...this.jobs.values()]
      .filter((job) => !terminal(job.event.status))
      .map((job) => job.event);
  }
  /** The chat's own run is at work, so what was said in it still has a reply to come. */
  owesReply() {
    return [...this.jobs.values()].some(
      ({ asked, event }) => asked && (event.status === "running" || event.status === "queued"),
    );
  }
  retire() {
    for (const [id, job] of this.jobs) if (terminal(job.event.status)) this.jobs.delete(id);
    this.speech.clear();
    return this.launching > 0 || this.jobs.size > 0;
  }
  attach(send: (event: MatterVoiceWork) => void) {
    this.listeners.add(send);
    for (const { event } of this.jobs.values()) send(event);
    return () => this.listeners.delete(send);
  }
  dependsOn(threadId: string) {
    return [...this.jobs.values()].some(
      ({ event }) => event.threadId === threadId && !terminal(event.status),
    );
  }
  canStart(threadId?: string) {
    const active = [...this.jobs.values()].filter(({ event }) => !terminal(event.status));
    return (
      active.length + this.launching < 4 && !active.some(({ event }) => event.threadId === threadId)
    );
  }
  /** `messageId`: the message said in the run's own chat, which makes the run its reply. */
  track(receipt: Receipt, now: number, queued = false, messageId?: string) {
    const known = [...this.jobs.values()].find(
      ({ event }) => event.runId === receipt.runId && event.environmentId === receipt.environmentId,
    );
    if (known) {
      if (messageId !== undefined) (known.asked ??= new Set()).add(messageId);
      return;
    }
    if (this.outstanding().length >= 4) return;
    let taskId = receipt.taskId;
    for (let suffix = 2; this.jobs.has(taskId); suffix++) taskId = `${receipt.taskId}-${suffix}`;
    const status = queued ? "queued" : "running";
    const event: MatterVoiceWork = {
      ...receipt,
      taskId,
      type: "work",
      status,
      summary: lines[status],
      revision: 1,
    };
    if (this.jobs.size >= 64) {
      for (const [id, job] of this.jobs) {
        if (terminal(job.event.status)) {
          this.jobs.delete(id);
          this.speech.delete(id);
          break;
        }
      }
    }
    this.jobs.set(event.taskId, {
      event,
      next: now + 8000,
      busy: false,
      pollAfter: 0,
      ...(messageId === undefined ? {} : { asked: new Set([messageId]) }),
    });
    this.emit(event);
  }
  private update(job: Job, snapshot: WorkSnapshot, now: number) {
    const { status, requestId } = snapshot;
    if (terminal(job.event.status)) return;
    if (snapshot.runId) job.event = { ...job.event, runId: snapshot.runId };
    const previous = job.event;
    for (const { messageId, text } of snapshot.quick ?? []) {
      const spoken = job.asked?.delete(messageId) ? formatVoiceAnswerForSpeech(text) : "";
      if (spoken)
        this.speech.set(`${previous.taskId}:${messageId}`, {
          event: previous,
          kind: "answer",
          text: spoken,
        });
    }
    if (previous.status === "cancelling" && !terminal(status)) return;
    const changed = previous.status !== status || previous.requestId !== requestId;
    job.pollAfter = !changed && status === "needsInput" ? now + 8000 : 0;
    if (!changed && (now < job.next || status === "needsInput")) return;
    let summary: string;
    let kind: "answer" | "status" = "status";
    if (status === "completed" && snapshot.summary?.trim()) {
      const spokenAnswer = formatVoiceAnswerForSpeech(snapshot.summary);
      if (spokenAnswer) {
        summary = spokenAnswer;
        kind = "answer";
      } else {
        summary = lines.completed;
      }
    } else {
      const spoken = voiceSpeech("")(snapshot.summary ?? "");
      summary = spoken && spoken.length <= 300 ? spoken : lines[status];
    }
    const event: MatterVoiceWork = {
      ...previous,
      status,
      summary,
      revision: previous.revision + 1,
      ...(requestId ? { requestId } : {}),
    };
    if (!requestId) Reflect.deleteProperty(event, "requestId");
    job.event = event;
    const due = now >= job.next;
    if (due) job.next = job.asked ? Infinity : now + 30000;
    this.emit(event);
    const working = job.asked !== undefined && (status === "running" || status === "queued");
    if (working && !due) return;
    this.speech.set(event.taskId, { event, kind, text: working ? STILL_WORKING : summary });
  }
  async refresh(now: number, read: (event: MatterVoiceWork) => Promise<WorkSnapshot | null>) {
    await Promise.all(
      [...this.jobs.values()].map(async (job) => {
        if (job.busy || now < job.pollAfter || terminal(job.event.status)) return;
        job.busy = true;
        const previous = job.event;
        try {
          const snapshot = await read(previous);
          if (snapshot && job.event === previous) this.update(job, snapshot, now);
        } finally {
          job.busy = false;
        }
      }),
    );
  }
  async cancel(
    id: string,
    now: number,
    stop: (event: MatterVoiceWork) => Promise<WorkSnapshot | null>,
  ) {
    const job = this.jobs.get(id);
    if (!job) return false;
    if (terminal(job.event.status) || job.event.status === "cancelling") {
      this.emit(job.event);
      return true;
    }
    if (this.stopping.has(id)) return true;
    this.stopping.add(id);
    const snapshot = await stop(job.event).finally(() => this.stopping.delete(id));
    if (!snapshot) return false;
    this.update(job, snapshot, now);
    return true;
  }
  takeAnnouncement(): VoiceWorkAnnouncement | undefined {
    const rank = (entry: QueuedSpeech) =>
      entry.event.status === "needsInput" ? 0 : terminal(entry.event.status) ? 1 : 2;
    const [key, next] = [...this.speech].sort(([, a], [, b]) => rank(a) - rank(b))[0] ?? [];
    if (key !== undefined) this.speech.delete(key);
    return next
      ? {
          text: next.text,
          kind: next.kind,
          status: next.event.status,
          taskId: next.event.taskId,
          threadId: next.event.threadId,
        }
      : undefined;
  }
  takeSpeech(): VoiceWorkSpeech | undefined {
    const next = this.takeAnnouncement();
    return next ? { text: next.text, kind: next.kind } : undefined;
  }
  take() {
    return this.takeSpeech()?.text;
  }
}
