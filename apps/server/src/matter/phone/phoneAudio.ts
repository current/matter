import { linearToMulaw, mulawToLinear } from "./dtmf.ts";

/**
 * Phone audio is 8 kHz mu-law; Gemini Live takes 16 kHz PCM16 and speaks 24 kHz PCM16.
 * Dependency-free conversions, good enough for a narrowband phone line.
 */

/** 8 kHz mu-law to 16 kHz little-endian PCM16, by linear interpolation. */
export function mulaw8kToPcm16k(mulaw: Uint8Array): Uint8Array {
  const out = new Int16Array(mulaw.length * 2);
  for (let i = 0; i < mulaw.length; i++) {
    const current = mulawToLinear(mulaw[i]!);
    const next = i + 1 < mulaw.length ? mulawToLinear(mulaw[i + 1]!) : current;
    out[i * 2] = current;
    out[i * 2 + 1] = (current + next) >> 1;
  }
  return new Uint8Array(out.buffer);
}

/**
 * 24 kHz little-endian PCM16 to 8 kHz mu-law: each output sample averages three inputs, a box
 * filter that keeps most energy above the 4 kHz phone band from folding back as noise.
 * `carry` holds the bytes and samples a chunk ended mid-way through, for the next chunk.
 */
export class Pcm24kToMulaw8k {
  private leftover = new Uint8Array(0);

  convert(pcm: Uint8Array): Uint8Array {
    const bytes = new Uint8Array(this.leftover.length + pcm.length);
    bytes.set(this.leftover, 0);
    bytes.set(pcm, this.leftover.length);
    const sampleCount = Math.floor(bytes.length / 2);
    const usable = sampleCount - (sampleCount % 3);
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    const out = new Uint8Array(usable / 3);
    for (let i = 0; i < out.length; i++) {
      const a = view.getInt16(i * 6, true);
      const b = view.getInt16(i * 6 + 2, true);
      const c = view.getInt16(i * 6 + 4, true);
      out[i] = linearToMulaw((a + b + c) / 3);
    }
    this.leftover = bytes.slice(usable * 2);
    return out;
  }

  reset() {
    this.leftover = new Uint8Array(0);
  }
}
