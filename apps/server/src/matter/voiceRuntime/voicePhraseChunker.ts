// ElevenLabs answers a flushed phrase in about the same time whatever its length (12 to 90
// characters measured within 50 ms), so the first phrase goes out at the first clause and later
// phrases at sentence-sized pieces that keep the voice's intonation natural.
const FIRST_MIN = 12;
const FIRST_MAX = 40;
const NEXT_MIN = 30;
const NEXT_MAX = 90;

export interface VoicePhraseChunker {
  push(text: string): void;
  flush(): void;
}

export function createVoicePhraseChunker(
  onPhrase: (phrase: string, first: boolean) => void,
): VoicePhraseChunker {
  let buffer = "";
  let first = true;
  const emit = (phrase: string) => {
    const trimmed = phrase.trim();
    if (trimmed.length === 0) return;
    onPhrase(trimmed, first);
    first = false;
  };
  return {
    push(text) {
      buffer += text;
      for (;;) {
        const min = first ? FIRST_MIN : NEXT_MIN;
        const max = first ? FIRST_MAX : NEXT_MAX;
        const boundary = /[,.;:!?](\s|$)/g;
        let cut = -1;
        for (let match = boundary.exec(buffer); match; match = boundary.exec(buffer)) {
          // A boundary at the very end may be a decimal point or an abbreviation still streaming.
          if (match.index + 1 >= min && match.index + 1 < buffer.length) {
            cut = match.index + 1;
            break;
          }
        }
        if (cut < 0 && buffer.length >= max) {
          const space = buffer.lastIndexOf(" ", max);
          if (space > 8) cut = space;
        }
        if (cut < 0) return;
        emit(buffer.slice(0, cut));
        buffer = buffer.slice(cut);
      }
    },
    flush() {
      emit(buffer);
      buffer = "";
    },
  };
}
