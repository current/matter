const DEFAULT_MAX_LENGTH = 20;

const GENERIC_PREFIX_LABEL =
  /^(?:task|step|phase|part|subagent|worker|agent|child|job|run|todo|note)(?:\s+#?[a-z0-9]+)?$/i;

const BARE_VERB_LABEL =
  /^(?:fix|audit|review|check|implement|add|update|refactor|test|investigate|explore|delegate)$/i;

const LEADING_QUALIFIERS =
  /^(?:(?:independent|live|full|complete|comprehensive|detailed|deep|quick|initial|final|end-to-end|e2e|thorough)\s+)+/i;

const LEADING_ACTION_VERB =
  /^(?:please\s+)?(?:help\s+(?:me\s+)?)?(?:fix|resolve|address|handle|implement|add|create|build|write|update|upgrade|refactor|migrate|port|improve|polish|clean\s+up|verify|check|inspect|investigate(?:\s+and\s+fix)?|review|run|test|debug|explore|research|analyze|analyse|delegate|delegated|audit)\s+(?:all\s+)?(?:\d+\s+)?(?:the\s+|a\s+|an\s+)?/i;

const AUDIT_OF_PATTERN = /^(audit|review|check|test)\s+(?:of|for|on)\s+(?:the\s+)?(.+)$/i;

const FILLER_HYPHEN_SUFFIX = /-(?:grade|style|level|based|ready|like)\b/gi;

const TRAILING_CLAUSE =
  /\s+(?:and|&|plus|\+|across|in|for|on|of|with|from|into|to|during|when|after|before|without|under|over|about|through)\s+.+$/i;

const DANGLING_TAIL_WORD =
  /^(?:and|&|or|\+|of|in|for|on|to|with|from|into|at|by|across|the|a|an|this|that|-|—|–|:|\/)$/i;

const TRAILING_HASH =
  /(?:\s*(?:[-—–·@#]\s*)?|\s+)(?=[0-9a-f]{7,40}$)(?=.*\d)(?=.*[a-f])[0-9a-f]+$/i;

const LEADING_ARTICLE = /^(?:the|a|an|this|that|our|my|all)\s+/i;

const normalizeSpaces = (value: string) => value.trim().replace(/\s+/g, " ");

function stripIfNonEmpty(value: string, replace: (input: string) => string): string {
  const next = normalizeSpaces(replace(value));
  return next.length > 0 ? next : value;
}

function preserveOrSentenceCase(value: string, strippedLeading: boolean): string {
  if (!strippedLeading) return value;
  const match = /^([a-z]+)(?=\s|$)([\s\S]*)$/.exec(value);
  if (match === null) return value;
  const word = match[1]!;
  return `${word.charAt(0).toUpperCase()}${word.slice(1)}${match[2]}`;
}

function splitLabelDelimiter(
  value: string,
  maxLength: number,
): { text: string; stripped: boolean } {
  const match = /^(.+?)(?::\s+|\s+[—–|]\s+|\s+-\s+)(.+)$/.exec(value);
  if (match === null) return { text: value, stripped: false };
  const left = normalizeSpaces(match[1]!);
  const right = normalizeSpaces(match[2]!);
  if (left.length === 0 || right.length === 0) return { text: value, stripped: false };
  if (GENERIC_PREFIX_LABEL.test(left)) {
    return { text: right, stripped: true };
  }
  if (
    value.length > maxLength &&
    left.length >= 4 &&
    left.length <= maxLength &&
    !BARE_VERB_LABEL.test(left)
  ) {
    return { text: left, stripped: false };
  }
  return { text: value, stripped: false };
}

function fitWordBoundary(value: string, maxLength: number): string {
  const words = value.split(" ");
  if (words.length <= 1) return value;
  const kept: string[] = [];
  let length = 0;
  for (const word of words) {
    const nextLength = kept.length === 0 ? word.length : length + 1 + word.length;
    if (nextLength > maxLength) break;
    kept.push(word);
    length = nextLength;
  }
  if (kept.length === 0) return words[0]!;
  while (kept.length > 1 && DANGLING_TAIL_WORD.test(kept.at(-1)!)) {
    kept.pop();
  }
  return kept
    .join(" ")
    .replace(/[,;:\-–—]+$/, "")
    .trim();
}

/**
 * Condenses verbose subagent titles for nested Timeline sidebar rows so they sit cleanly beside
 * the live status text without mid-word ellipsis truncation. Full titles stay on aria-label,
 * tooltip, rename input, and the thread header.
 */
export function shortenSubagentTitle(rawTitle: string, maxLength = DEFAULT_MAX_LENGTH): string {
  const normalized = normalizeSpaces(rawTitle);
  if (normalized.length === 0) return "";

  let text = normalized;
  let strippedLeading = false;

  // Strip bracketed tags ([WIP]), parentheticals ((340163fee0)), and trailing commit hashes.
  const withoutBrackets = stripIfNonEmpty(text, (s) => s.replace(/\[[^\]]*\]/g, " "));
  if (withoutBrackets !== text && normalized.startsWith("[")) strippedLeading = true;
  text = withoutBrackets;
  text = stripIfNonEmpty(text, (s) => s.replace(/\([^)]*\)/g, " "));
  text = stripIfNonEmpty(text, (s) => s.replace(TRAILING_HASH, ""));

  const split = splitLabelDelimiter(text, maxLength);
  text = split.text;
  strippedLeading = strippedLeading || split.stripped;

  if (text.length <= maxLength) {
    return preserveOrSentenceCase(text, strippedLeading);
  }

  // Strip meta-qualifiers ("Independent live ...") before checking "audit of X" phrasing.
  const withoutQualifiers = normalizeSpaces(text.replace(LEADING_QUALIFIERS, ""));
  if (withoutQualifiers.length >= 6 && withoutQualifiers !== text) {
    text = withoutQualifiers;
    strippedLeading = true;
  }

  const auditMatch = AUDIT_OF_PATTERN.exec(text);
  if (auditMatch !== null) {
    const noun = auditMatch[1]!.toLowerCase();
    const subject = normalizeSpaces(auditMatch[2]!);
    if (subject.length > 0) {
      const inverted = `${subject} ${noun}`;
      if (inverted.length <= maxLength) {
        return preserveOrSentenceCase(inverted, true);
      }
      // If still too long, trim trailing clause on the subject and re-attach the noun when it fits.
      const shortSubject = normalizeSpaces(subject.replace(TRAILING_CLAUSE, ""));
      if (shortSubject.length >= 4 && `${shortSubject} ${noun}`.length <= maxLength) {
        return preserveOrSentenceCase(`${shortSubject} ${noun}`, true);
      }
    }
  }

  if (text.length <= maxLength) {
    return preserveOrSentenceCase(text, strippedLeading);
  }

  // Strip filler action + quantifier lead ("Fix all 4 ", "Implement ", "Delegate ").
  const withoutVerb = normalizeSpaces(text.replace(LEADING_ACTION_VERB, ""));
  if (withoutVerb.length >= 6 && withoutVerb !== text) {
    text = withoutVerb;
    strippedLeading = true;
  }

  if (text.length > maxLength) {
    const withoutArticle = normalizeSpaces(text.replace(LEADING_ARTICLE, ""));
    if (withoutArticle.length >= 6 && withoutArticle !== text) {
      text = withoutArticle;
      strippedLeading = true;
    }
  }

  if (text.length > maxLength) {
    const withoutFillerHyphen = normalizeSpaces(text.replace(FILLER_HYPHEN_SUFFIX, ""));
    if (withoutFillerHyphen.length >= 4) {
      text = withoutFillerHyphen;
    }
  }

  // Iteratively drop trailing conjunction/prepositional tails while keeping a clear core phrase.
  while (text.length > maxLength) {
    const trimmed = normalizeSpaces(text.replace(TRAILING_CLAUSE, ""));
    if (trimmed === text || trimmed.length < 8) break;
    text = trimmed;
  }

  if (text.length > maxLength) {
    text = fitWordBoundary(text, maxLength);
  }

  return preserveOrSentenceCase(text, strippedLeading);
}
