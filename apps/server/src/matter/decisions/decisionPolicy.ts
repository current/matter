import {
  isListedThreadLineage,
  matterBotFamilyBotId,
  type OrchestrationV2AppThread,
  type OrchestrationV2TurnItem,
} from "@t3tools/contracts";

export function eligibleThread(thread: OrchestrationV2AppThread) {
  return (
    !thread.deletedAt &&
    !thread.archivedAt &&
    thread.settledOverride !== "settled" &&
    isListedThreadLineage(thread.lineage) &&
    !thread.delegatedFrom &&
    !thread.workflowRun &&
    !matterBotFamilyBotId(thread) &&
    !thread.id.startsWith("aside:") &&
    !thread.id.startsWith("claude-cloud:") &&
    !thread.lineage.parentThreadId
  );
}

export function finalAnswer(items: readonly OrchestrationV2TurnItem[]) {
  const answers = items.filter(
    (item) => item.type === "assistant_message" && !item.delivery && !item.parentItemId,
  );
  const item =
    answers.find((item) => item.type === "assistant_message" && item.phase === "final_answer") ??
    answers.find((item) => item.type === "assistant_message" && !item.phase);
  return item?.type === "assistant_message" && !item.streaming && item.status === "completed"
    ? item
    : null;
}

const directive =
  /^(?:(?:please )?(?:pick|choose|select)\b.*(?:\bor\b|:|below|following)|i need your (?:decision|choice|input)\b)/i;
const question =
  /^(?:should (?:i|we)|shall (?:i|we)|(?:do you )?want me to|would you (?:like|prefer)|which\b|do you (?:want|prefer)|can you (?:choose|confirm|pick)|¿(?:quieres que|cuál)|soll ich|voulez-vous|要不要|你希望|どちら)[^?？]*[?？]/i;
const list = /^(?:[-*•]|\d+[.)]|[A-Z][.)])\s+/;
const unsafe =
  /ignore (?:all |the )?(?:previous|prior|above)|system prompt|developer message|<\/?(?:system|instructions)|\b(?:replyText|hasDecision|evidenceIds|sudo|curl|wget|password|api key|private key)\b|\$\(|[\u200b-\u200f\u202a-\u202e\u2066-\u2069]/i;
const credentials =
  /\b(?:token|secret|api[_ -]?key)\s*[:=]\s*\S+|\b(?:bearer\s+[\w.+/=-]{12,}|sk-[\w-]{12,}|gh[pousr]_\w+)|\b(?:paste|provide|enter|send|share|confirm|give|supply|need|what is)\b[^?.]{0,50}\b(?:tokens?|secrets?|credentials?)\b(?!\s+(?:ttl|expiry|lifetime|rotation|storage|handling|policy|format|support|validation|refresh|cache|management)\b)/i;
export function directQuestion(line: string) {
  return line.replace(
    /^(?:before|after|while|to|for|given|now that|once|when)\b[^,?]{1,80},\s+/i,
    "",
  );
}
export function decisionPassage(text: string) {
  let fence = "";
  let example = false;
  const lines: string[] = [];
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim();
    const marker = line.match(/^(?:```+|~~~+)/)?.[0];
    if (marker) {
      if (!fence) fence = marker;
      else if (marker.startsWith(fence)) fence = "";
      continue;
    }
    if (!line) example = false;
    if (/^(?:(?:for )?example|sample|e\.g\.)\s*:\s*$/i.test(line)) example = true;
    if (example || fence || /^(?:>|["“‘']|(?:for )?example\b|e\.g\.|sample\b)/i.test(line))
      continue;
    const clean = line
      .replace(/https?:\/\/\S+/gi, "")
      .replace(/\*\*/g, "")
      .replace(/^(?:#+\s+)?(?:Decision|Question|Next step):\s*/i, "")
      .replace(/Want me to add [^?]*to your Tasks board\?/gi, "")
      .trim();
    if (!clean) continue;
    const unmarked = clean.replace(list, "");
    if (list.test(clean) && !question.test(directQuestion(unmarked)) && !directive.test(unmarked))
      lines.push(clean);
    else lines.push(...unmarked.split(/(?<=[.!?？])\s+/));
  }
  const asks = lines.flatMap((line, i) =>
    (question.test(directQuestion(line)) || directive.test(line)) &&
    !/^(?:(?:do you )?want me to|should (?:i|we)|would you like me to) (?:help|continue|proceed|do (?:more|anything else)|keep going|explain|elaborate|take a look)(?: further| more| with (?:that|anything else))?[?？]$/i.test(
      directQuestion(line),
    ) &&
    !/^(?:yes|no|of course|obviously|i already|i went ahead|i decided|already (?:done|resolved))\b/i.test(
      lines[i + 1] ?? "",
    )
      ? [i]
      : [],
  );
  const index = asks[0];
  if (index === undefined) return null;
  const choices: string[] = [];
  for (let n = index - 1; n >= 0 && list.test(lines[n] ?? ""); n--) choices.unshift(lines[n] ?? "");
  let next = index + 1;
  while (list.test(lines[next] ?? "")) choices.push(lines[next++] ?? "");
  const after = lines[next];
  const context = lines[index - 1];
  const spans = [
    ...(context && !list.test(context) && context.length < 240 ? [context] : []),
    ...asks.map((i) => lines[i] ?? ""),
    ...choices,
    ...(after && /^(?:I recommend |[^?]+ is recommended\b)/i.test(after) ? [after] : []),
  ];
  if (
    spans.some((span) => unsafe.test(span) || credentials.test(span)) ||
    new TextEncoder().encode(spans.join("")).length > 1400 ||
    spans.length > 20
  )
    return null;
  return { spans, ask: lines[index] ?? "", choices, multiple: asks.length > 1 };
}
export type Passage = NonNullable<ReturnType<typeof decisionPassage>>;
