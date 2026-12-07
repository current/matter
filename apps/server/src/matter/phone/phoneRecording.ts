import { mulawToLinear, PHONE_SAMPLE_RATE } from "./dtmf.ts";

const MULAW_SILENCE = 0xff;

const grow = (buffer: Uint8Array<ArrayBuffer>, needed: number): Uint8Array<ArrayBuffer> => {
  if (needed <= buffer.length) return buffer;
  const next = new Uint8Array(Math.max(needed, buffer.length * 2)).fill(MULAW_SILENCE);
  next.set(buffer);
  return next;
};

/**
 * Records a call from its media stream: what the line sends us is the clock (it arrives in real
 * time), and what we send is laid down from where it starts playing. Mixed to an 8 kHz PCM16 WAV
 * when the call ends. Recording here, not at the provider, needs no extra credentials and works
 * the same on every provider.
 */
export class CallRecorder {
  private heard = new Uint8Array(PHONE_SAMPLE_RATE * 60).fill(MULAW_SILENCE);
  private said = new Uint8Array(PHONE_SAMPLE_RATE * 60).fill(MULAW_SILENCE);
  private heardLength = 0;
  /** Where the next audio we send starts playing, and the furthest it has reached. */
  private sayAt = 0;
  private saidEnd = 0;
  private readonly maxSamples: number;

  constructor(maxSeconds: number) {
    this.maxSamples = Math.ceil(maxSeconds * PHONE_SAMPLE_RATE);
  }

  hear(mulaw: Uint8Array) {
    const end = Math.min(this.maxSamples, this.heardLength + mulaw.length);
    if (end <= this.heardLength) return;
    this.heard = grow(this.heard, end);
    this.heard.set(mulaw.subarray(0, end - this.heardLength), this.heardLength);
    this.heardLength = end;
  }

  say(mulaw: Uint8Array) {
    const start = Math.max(this.sayAt, this.heardLength);
    const end = Math.min(this.maxSamples, start + mulaw.length);
    if (end <= start) return;
    this.said = grow(this.said, end);
    this.said.set(mulaw.subarray(0, end - start), start);
    this.sayAt = end;
    this.saidEnd = Math.max(this.saidEnd, end);
  }

  /** Audio we sent but the line dropped (barge-in) never played. */
  clear() {
    if (this.sayAt > this.heardLength) this.said.fill(MULAW_SILENCE, this.heardLength, this.sayAt);
    this.saidEnd = Math.min(this.saidEnd, this.heardLength);
    this.sayAt = this.heardLength;
  }

  get seconds() {
    return Math.max(this.heardLength, this.saidEnd) / PHONE_SAMPLE_RATE;
  }

  wav(): Uint8Array {
    const samples = Math.max(this.heardLength, this.saidEnd);
    const out = new Uint8Array(44 + samples * 2);
    const view = new DataView(out.buffer);
    const ascii = (offset: number, text: string) => {
      for (let i = 0; i < text.length; i++) out[offset + i] = text.charCodeAt(i);
    };
    ascii(0, "RIFF");
    view.setUint32(4, 36 + samples * 2, true);
    ascii(8, "WAVEfmt ");
    view.setUint32(16, 16, true);
    view.setUint16(20, 1, true);
    view.setUint16(22, 1, true);
    view.setUint32(24, PHONE_SAMPLE_RATE, true);
    view.setUint32(28, PHONE_SAMPLE_RATE * 2, true);
    view.setUint16(32, 2, true);
    view.setUint16(34, 16, true);
    ascii(36, "data");
    view.setUint32(40, samples * 2, true);
    for (let i = 0; i < samples; i++) {
      const a = i < this.heard.length ? mulawToLinear(this.heard[i]!) : 0;
      const b = i < this.said.length ? mulawToLinear(this.said[i]!) : 0;
      view.setInt16(44 + i * 2, Math.max(-32768, Math.min(32767, a + b)), true);
    }
    return out;
  }
}
