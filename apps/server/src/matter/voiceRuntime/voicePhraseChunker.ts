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

function isInsideBracket(text: string, index: number): boolean {
  let open = false;
  for (let i = 0; i < index; i++) {
    if (text[i] === "[") open = true;
    else if (text[i] === "]") open = false;
  }
  return open;
}

function hasSpokenText(text: string): boolean {
  return text.replace(/\[[^[\]]*\]/g, "").trim().length > 0;
}

export function createVoicePhraseChunker(
  onPhrase: (phrase: string, first: boolean) => void,
): VoicePhraseChunker {
  let buffer = "";
  let first = true;
  const emit = (phrase: string) => {
    const trimmed = phrase.trim();
    if (trimmed.length === 0 || !hasSpokenText(trimmed)) return;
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
          const end = match.index + 1;
          // A boundary at the very end may be a decimal point or an abbreviation still streaming.
          if (
            end >= min &&
            end < buffer.length &&
            !isInsideBracket(buffer, end) &&
            hasSpokenText(buffer.slice(0, end))
          ) {
            cut = end;
            break;
          }
        }
        if (cut < 0 && buffer.length >= max) {
          let searchFrom = max;
          while (searchFrom > 8) {
            const space = buffer.lastIndexOf(" ", searchFrom);
            if (space <= 8) break;
            if (!isInsideBracket(buffer, space) && hasSpokenText(buffer.slice(0, space))) {
              cut = space;
              break;
            }
            searchFrom = space - 1;
          }
          if (cut < 0) {
            let pos = max;
            while (pos < buffer.length) {
              const space = buffer.indexOf(" ", pos);
              if (space < 0) break;
              if (!isInsideBracket(buffer, space) && hasSpokenText(buffer.slice(0, space))) {
                cut = space;
                break;
              }
              pos = space + 1;
            }
          }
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
