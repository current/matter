const UNBOUNDED_SPEECH_REQUEST =
  /\b(detail(?:s|ed)?|elaborate|in depth|step by step|sing(?:ing)?|song|lyrics|rap|poem|poetry|story|stories|accent|impression|monologue|act out|perform|whisper(?:ing)?)\b/i;

const AUDIO_TAG_CONTENT = /^(?=[a-zA-Z0-9 ,'-]{1,48}$)(?=.*[a-zA-Z]).+$/;

// Never continue reading a code block just because a provider split it across phrases.
export function voiceSpeech(request: string) {
  let blocked = false;
  let remaining = UNBOUNDED_SPEECH_REQUEST.test(request) ? Infinity : 2;
  return (phrase: string) => {
    if (blocked || remaining <= 0) return "";
    if (
      /[`{};]|(?:https?:|www\.)|[\\/]|(?:\w+\.)+(?:ts[x]?|js[x]?|py|swift|json|md|com|org|net)\b|(?:=>|\w+\(|\bat \S+:\d+|Traceback|Error:)/i.test(
        phrase,
      )
    ) {
      blocked = true;
      return "The details are in the text.";
    }
    const clean = phrase
      .replace(/\[([^\]]+)\]\([^)]*\)/g, "$1")
      .replace(/[*_#~>|]/g, "")
      .replace(/\[([^[\]]*)\]|[[\]]/g, (_match, inner: string | undefined) => {
        if (inner === undefined) return "";
        const normalized = inner.trim();
        return AUDIO_TAG_CONTENT.test(normalized) ? `[${normalized}]` : normalized;
      })
      .trim();
    const pieces = clean.split(/(?<=[.!?])\s+/).slice(0, remaining);
    remaining -= pieces.filter((part) => /[.!?]$/.test(part)).length;
    return pieces.join(" ");
  };
}
