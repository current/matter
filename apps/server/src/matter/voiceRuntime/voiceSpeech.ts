// Never continue reading a code block just because a provider split it across phrases.
export function voiceSpeech(request: string) {
  let blocked = false;
  let remaining = /\b(detail(?:s|ed)?|elaborate|in depth|step by step)\b/i.test(request)
    ? Infinity
    : 2;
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
    const clean = phrase.replace(/[*_#~>|[\]]/g, "").trim();
    const pieces = clean.split(/(?<=[.!?])\s+/).slice(0, remaining);
    remaining -= pieces.filter((part) => /[.!?]$/.test(part)).length;
    return pieces.join(" ");
  };
}
