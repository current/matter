import { VOICE_PLAYBACK_SAMPLE_RATE } from "../../../../../matter/voice-assistant/runtimeProtocol.ts";

// Flux can deliver the tail of a reply well after the speaker has drained.
const ECHO_TAIL_MS = 1_800;
const USER_REPLY =
  /^(?:yes|yeah|yep|yup|sure|okay|ok|no|nope|right|correct|exactly|please|stop|cancel|wait|abort|enough|never ?mind|hold on|do not|dont|go ahead|do it|be quiet|shut up|thank you|thanks)(?: please| thanks)?$/;

function words(text: string) {
  return (
    text
      .toLowerCase()
      .replace(/['’]/g, "")
      .match(/[\p{L}\p{N}]+/gu) ?? []
  );
}

// Match one contiguous passage. Allow one internal recognition error in a longer passage,
// keeping both ends anchored so a correction or new instruction can break the match.
function matchesPassage(heard: string[], said: string[]) {
  return said.some((word, start) => {
    if (word !== heard[0]) return false;
    let i = 1;
    while (i < heard.length && heard[i] === said[start + i]) i++;
    if (i === heard.length) return true;
    if (heard.length < 5 || i === heard.length - 1) return false;
    const restMatches = (from: number, offset: number) => {
      for (let j = from; j < heard.length; j++) {
        if (heard[j] !== said[start + j + offset]) return false;
      }
      return true;
    };
    if (restMatches(i, 1)) return true;
    if (/^(?:stop|cancel|wait|no|not|dont|never|instead)$/.test(heard[i]!)) return false;
    return restMatches(i + 1, -1) || (heard.length >= 6 && restMatches(i + 1, 0));
  });
}

/** One reply, eligible only once the client reports playback. All times are server receipt times. */
export class VoiceEchoGuard {
  private spoken = "";
  private audioMs = 0;
  private startedAt: number | null = null;
  private endedAt: number | null = null;

  readonly turnId: number;

  constructor(turnId: number) {
    this.turnId = turnId;
  }

  audio(text: string, bytes: number) {
    this.spoken = text;
    this.audioMs += (bytes * 1_000) / (2 * VOICE_PLAYBACK_SAMPLE_RATE);
  }

  start(at: number) {
    this.startedAt ??= at;
  }

  end(at: number) {
    this.endedAt ??= at;
  }

  classify(text: string, at: number, partial: boolean) {
    if (this.startedAt === null || at < this.startedAt || !this.audioMs) return null;
    // A missing drain must not turn the last reply into a permanent filter.
    const end = Math.min(this.endedAt ?? Infinity, this.startedAt + this.audioMs);
    if (at > end + ECHO_TAIL_MS) return null;

    const heard = words(text);
    if (!heard.length || USER_REPLY.test(heard.join(" "))) return null;
    const said = words(this.spoken);
    if (!matchesPassage(heard, said)) return null;
    // A shared opening ("the build ...") may still become a real interruption.
    if (partial && heard.length <= 2 && heard.length < said.length) return "pending";
    if (heard.length === 1 && said.length > 1) return null;
    return "echo";
  }
}
