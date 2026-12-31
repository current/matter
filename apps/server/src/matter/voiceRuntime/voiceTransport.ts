// oxlint-disable effecttsgo/global-timers, effecttsgo/crypto-random-uuid -- Socket leases expire independently of the disconnected request scope.
import type { MatterVoiceResume } from "@t3tools/contracts/matterVoiceSession";
import type { VoiceRuntimeServerMessage } from "../../../../../matter/voice-assistant/runtimeProtocol.ts";
import { encodeTurnAudio } from "../../../../../matter/voice-assistant/runtimeProtocol.ts";
import { VoiceWork } from "./voiceWork.ts";

export class VoiceOutbound {
  private frames: (VoiceRuntimeServerMessage | Uint8Array)[] = [];
  private bytes = 0;
  get length() {
    return this.frames.length;
  }
  audio(turnId: number, pcm: Uint8Array) {
    if (this.bytes + pcm.length + 4 > 384000 || this.frames.length >= 512) return false;
    const frame = encodeTurnAudio(turnId, pcm);
    this.bytes += frame.length;
    this.frames.push(frame);
    return true;
  }
  control(message: VoiceRuntimeServerMessage) {
    if (message.type === "flush") {
      this.frames = this.frames.filter((frame) => {
        if (frame instanceof Uint8Array) {
          if (new DataView(frame.buffer, frame.byteOffset).getUint32(0, true) !== message.turnId)
            return true;
          this.bytes -= frame.length;
          return false;
        }
        return frame.type !== "end-of-turn-audio" || frame.turnId !== message.turnId;
      });
      this.frames.unshift(message);
    } else this.frames.push(message);
  }
  take() {
    const frame = this.frames.shift();
    if (frame instanceof Uint8Array) this.bytes -= frame.length;
    return frame;
  }
}

type Lease = {
  key: MatterVoiceResume;
  scope: string;
  work: VoiceWork;
  unsubscribe?: () => void;
  history: import("./voiceLlm.ts").VoiceLlmMessage[];
  recoveryKey: string;
  muted: boolean;
  turnId: number;
  lastActivity: number;
};
export class VoiceLeases {
  private readonly active = new Map<string, { work: VoiceWork; calls: number }>();
  private readonly unfinished = new Map<string, VoiceWork>();
  private readonly detached = new Map<
    string,
    { lease: Lease; expires: number; timer: ReturnType<typeof setTimeout> }
  >();
  open(
    environmentId: string,
    ownerId: string,
    scope: string,
    now: number,
    resume?: MatterVoiceResume,
    sessionId?: string,
  ): Lease | null {
    if (!resume) {
      const recoveryKey = JSON.stringify([environmentId, ownerId, scope]);
      // Keep the work object alive through launch receipts that arrive after the socket closes.
      const entry = this.active.get(recoveryKey) ?? {
        work: this.unfinished.get(recoveryKey) ?? new VoiceWork(),
        calls: 0,
      };
      entry.calls++;
      this.active.set(recoveryKey, entry);
      const { work } = entry;
      this.unfinished.delete(recoveryKey);
      return {
        recoveryKey,
        history: [],
        key: {
          sessionId: sessionId ?? crypto.randomUUID(),
          environmentId,
          ownerId,
          epoch: 1,
          resumeHandle: crypto.randomUUID(),
          micSeq: 0,
          eventSeq: 0,
          playedSamples: 0,
        },
        scope,
        work,
        muted: false,
        turnId: Math.max(0, ...work.outstanding().map((event) => event.turnId)),
        lastActivity: now,
      };
    }
    const item = this.detached.get(resume.resumeHandle);
    if (!item || item.expires <= now) return null;
    const { lease } = item;
    const { key } = lease;
    if (
      lease.scope !== scope ||
      key.ownerId !== ownerId ||
      key.environmentId !== environmentId ||
      resume.epoch !== key.epoch ||
      resume.sessionId !== key.sessionId ||
      resume.ownerId !== ownerId ||
      resume.environmentId !== environmentId ||
      resume.micSeq > key.micSeq ||
      resume.eventSeq > key.eventSeq ||
      resume.playedSamples > key.playedSamples
    )
      return null;
    this.detached.delete(resume.resumeHandle);
    clearTimeout(item.timer);
    lease.key = { ...key, epoch: key.epoch + 1, resumeHandle: crypto.randomUUID() };
    return lease;
  }
  finish(lease: Lease) {
    lease.unsubscribe?.();
    const entry = this.active.get(lease.recoveryKey);
    if (!entry || entry.work !== lease.work || --entry.calls > 0) return;
    this.active.delete(lease.recoveryKey);
    if (!lease.work.retire()) return;
    if (this.unfinished.size >= 128) this.unfinished.delete(this.unfinished.keys().next().value!);
    this.unfinished.set(lease.recoveryKey, lease.work);
  }
  detach(lease: Lease, now: number) {
    lease.unsubscribe?.();
    delete lease.unsubscribe;
    const handle = lease.key.resumeHandle;
    this.detached.set(handle, {
      lease,
      expires: now + 30000,
      timer: setTimeout(() => {
        this.detached.delete(handle);
        this.finish(lease);
      }, 30000),
    });
  }
}
