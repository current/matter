/**
 * In-band DTMF for 8 kHz mu-law phone audio: the keypad's two-tone pairs, encoded as the media
 * stream's own audio, so pressing keys needs no change to the live call.
 */

export const PHONE_SAMPLE_RATE = 8000;

const ROW_HZ = [697, 770, 852, 941] as const;
const COL_HZ = [1209, 1336, 1477, 1633] as const;
const KEYPAD = ["123A", "456B", "789C", "*0#D"] as const;

/** The row and column frequency of a key, or null for anything that isn't a keypad key. */
export function dtmfFrequencies(key: string): readonly [number, number] | null {
  for (let row = 0; row < KEYPAD.length; row++) {
    const col = KEYPAD[row]!.indexOf(key.toUpperCase());
    if (col !== -1) return [ROW_HZ[row]!, COL_HZ[col]!];
  }
  return null;
}

/** G.711 mu-law encoding of one 16-bit linear sample. */
export function linearToMulaw(input: number): number {
  const BIAS = 0x84;
  const CLIP = 32635;
  let sample = Math.max(-32768, Math.min(32767, Math.round(input)));
  const sign = sample < 0 ? 0x80 : 0;
  if (sign) sample = -sample;
  if (sample > CLIP) sample = CLIP;
  sample += BIAS;
  let exponent = 7;
  for (let mask = 0x4000; (sample & mask) === 0 && exponent > 0; mask >>= 1) exponent--;
  const mantissa = (sample >> (exponent + 3)) & 0x0f;
  return ~(sign | (exponent << 4) | mantissa) & 0xff;
}

/** G.711 mu-law decoding of one byte to a 16-bit linear sample. */
export function mulawToLinear(byte: number): number {
  const value = ~byte & 0xff;
  const sign = value & 0x80;
  const exponent = (value >> 4) & 0x07;
  const mantissa = value & 0x0f;
  const magnitude = (((mantissa << 3) + 0x84) << exponent) - 0x84;
  return sign ? -magnitude : magnitude;
}

const MULAW_SILENCE = 0xff;

/**
 * Mu-law audio that presses `digits` in order: 120 ms of tone and 100 ms of silence per key
 * (well above the 40 ms minimums receivers need), with `w` as a half-second pause.
 */
export function dtmfMulaw(digits: string, toneMs = 120, gapMs = 100): Uint8Array {
  const toneSamples = Math.round((PHONE_SAMPLE_RATE * toneMs) / 1000);
  const gapSamples = Math.round((PHONE_SAMPLE_RATE * gapMs) / 1000);
  const out: number[] = [];
  for (const key of digits) {
    if (key === "w" || key === "W") {
      for (let i = 0; i < PHONE_SAMPLE_RATE / 2; i++) out.push(MULAW_SILENCE);
      continue;
    }
    const pair = dtmfFrequencies(key);
    if (pair === null) continue;
    const [low, high] = pair;
    for (let i = 0; i < toneSamples; i++) {
      const t = i / PHONE_SAMPLE_RATE;
      // -7 dBm0-ish per tone, high group slightly louder (twist) as the standard expects.
      const sample =
        0.32 * Math.sin(2 * Math.PI * low * t) + 0.38 * Math.sin(2 * Math.PI * high * t);
      out.push(linearToMulaw(sample * 16000));
    }
    for (let i = 0; i < gapSamples; i++) out.push(MULAW_SILENCE);
  }
  return Uint8Array.from(out);
}

/** Keys an agent may press: digits, star, pound, and `w` for a pause. */
export const sanitizeDtmfDigits = (raw: string) => raw.replace(/[^0-9*#wW]/g, "").slice(0, 32);
