import type { MatterVoiceWork } from "@t3tools/contracts";
import { voiceSpeech } from "./voiceSpeech.ts";

type Status = MatterVoiceWork["status"];
type Receipt = Pick<MatterVoiceWork, "taskId" | "turnId" | "environmentId" | "threadId" | "runId">;
export type WorkSnapshot = { status: Status; summary?: string; requestId?: string };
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
type Job = { event: MatterVoiceWork; next: number; busy: boolean };

export class VoiceWork {
  private launching = 0;
  reserve() {
    if (!this.canStart()) return null;
    this.launching++;
    return () => {
      this.launching--;
    };
  }
  private readonly jobs = new Map<string, Job>();
  private readonly stopping = new Set<string>();
  private readonly speech = new Map<string, MatterVoiceWork>();
  private emit: (event: MatterVoiceWork) => void = () => undefined;
  outstanding() {
    return [...this.jobs.values()]
      .filter((job) => !terminal(job.event.status))
      .map((job) => job.event);
  }
  recover(events: readonly MatterVoiceWork[]) {
    for (const event of events) this.jobs.set(event.taskId, { event, next: 0, busy: false });
  }
  attach(send: (event: MatterVoiceWork) => void) {
    this.emit = send;
    for (const { event } of this.jobs.values()) send(event);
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
  track(receipt: Receipt, now: number, queued = false) {
    if (
      this.jobs.has(receipt.taskId) ||
      [...this.jobs.values()].some(
        ({ event }) =>
          event.runId === receipt.runId && event.environmentId === receipt.environmentId,
      )
    )
      return;
    const status = queued ? "queued" : "running";
    const event: MatterVoiceWork = {
      ...receipt,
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
    this.jobs.set(event.taskId, { event, next: now + 8000, busy: false });
    this.emit(event);
  }
  private update(job: Job, snapshot: WorkSnapshot, now: number) {
    const { status, requestId } = snapshot;
    const previous = job.event;
    if (terminal(previous.status)) return;
    if (previous.status === "cancelling" && !terminal(status)) return;
    const changed = previous.status !== status || previous.requestId !== requestId;
    if (!changed && (now < job.next || status === "needsInput")) return;
    const spoken = voiceSpeech("")(snapshot.summary ?? "");
    const summary = spoken && spoken.length <= 300 ? spoken : lines[status];
    const event: MatterVoiceWork = {
      ...previous,
      status,
      summary,
      revision: previous.revision + 1,
      ...(requestId ? { requestId } : {}),
    };
    if (!requestId) Reflect.deleteProperty(event, "requestId");
    job.event = event;
    if (now >= job.next) job.next = now + 30000;
    this.emit(event);
    this.speech.set(event.taskId, event);
  }
  async refresh(now: number, read: (event: MatterVoiceWork) => Promise<WorkSnapshot | null>) {
    await Promise.all(
      [...this.jobs.values()].map(async (job) => {
        if (job.busy || terminal(job.event.status)) return;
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
  take() {
    const rank = (event: MatterVoiceWork) =>
      event.status === "needsInput" ? 0 : terminal(event.status) ? 1 : 2;
    const next = [...this.speech.values()].sort((a, b) => rank(a) - rank(b))[0];
    if (next) this.speech.delete(next.taskId);
    return next?.summary;
  }
}
