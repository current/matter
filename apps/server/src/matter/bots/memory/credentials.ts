export const REDACTED_MARKER = "[REDACTED]";

const SHAPES: { pattern: RegExp; random?: boolean; valueGroup?: number }[] = [
  // OpenAI, Anthropic, OpenRouter and other `sk-` keys (`sk-proj-`, `sk-ant-`, `sk-or-v1-`).
  {
    pattern: /(?<![\w-])sk-(?:ant-(?:api\d\d-)?|or-v1-|proj-)?([A-Za-z0-9_-]{20,})/g,
    random: true,
  },
  // A prefix with its own separator starts after anything but a letter or digit, so a key inside
  // `_emphasis_` or after `NAME_` is still found.
  { pattern: /(?<![A-Za-z0-9])gh[pousr]_[A-Za-z0-9]{36,}/g },
  { pattern: /(?<![A-Za-z0-9])github_pat_[A-Za-z0-9_]{22,}/g },
  { pattern: /(?<![A-Za-z0-9])xox[abposr]-[A-Za-z0-9-]{10,}/g },
  // AWS access key ids, long-term (AKIA) and temporary (ASIA).
  { pattern: /(?<![A-Za-z0-9])(?:AKIA|ASIA)[0-9A-Z]{16}(?![A-Za-z0-9])/g },
  { pattern: /(?<![A-Za-z0-9])AIza[0-9A-Za-z_-]{35}(?![0-9A-Za-z_-])/g },
  { pattern: /(?<![A-Za-z0-9])glpat-[A-Za-z0-9_-]{20,}/g },
  { pattern: /(?<![A-Za-z0-9])hf_[A-Za-z0-9]{30,}/g },
  // Stripe live secret and restricted keys.
  { pattern: /(?<![A-Za-z0-9])[rs]k_live_[A-Za-z0-9]{20,}/g },
  // Webhook signing secrets, including the ones this server gives task callbacks.
  { pattern: /(?<![A-Za-z0-9])whsec_[A-Za-z0-9+/]{24,}/g },
  // Rakazo server API keys and page-app tokens.
  { pattern: /(?<![A-Za-z0-9])rk(?:z|pa)_[A-Za-z0-9_-]{20,}/g },
  {
    pattern:
      /-----BEGIN [A-Z0-9 ]*PRIVATE KEY-----(?:[\s\S]*?-----END [A-Z0-9 ]*PRIVATE KEY-----|[^\r\n]*)/g,
  },
  { pattern: /\bbearer\s+([A-Za-z0-9._~+/-]{24,}=*)/gi, random: true, valueGroup: 1 },
];

// Leave the value available to scan as a header if it starts a new line.
// Include the first colon in the token so a URL scheme fails validation.
const API_KEY_HEADER =
  /(?:\b|_)api[-_]?key["'`]?[ \t]*:[ \t]*(?:\r?\n[ \t]*)?["'`]?(?=([^\s"'`,:;)\]}]+:?))/gi;
const API_KEY_VALUE = /^([A-Za-z0-9_+/-][A-Za-z0-9._+/-]{22,}[A-Za-z0-9_+/-])=*[.!?]*$/;
const LABELED_CREDENTIAL =
  /(\b(?:password|passwd|api[_-]?key|access[_-]?token|secret)\s*[:=]\s*)(\S+)/gi;

function random(value: string): boolean {
  return /[A-Za-z]/.test(value) && /\d/.test(value) && new Set(value).size > 4;
}

/**
 * Merged [start, end) spans of every credential-shaped stretch in `text`.
 * Overlapping matches combine into one span so no partial secret can remain readable.
 */
function credentialRanges(text: string): Array<[number, number]> {
  const found: Array<[number, number]> = [];
  LABELED_CREDENTIAL.lastIndex = 0;
  for (const match of text.matchAll(LABELED_CREDENTIAL)) {
    const prefix = match[1] ?? "";
    const value = match[2] ?? "";
    if (!value || value === REDACTED_MARKER) continue;
    const start = (match.index ?? 0) + prefix.length;
    found.push([start, start + value.length]);
  }
  for (const { pattern, random: needsRandom, valueGroup } of SHAPES) {
    pattern.lastIndex = 0;
    for (const match of text.matchAll(pattern)) {
      const candidate = match[1] ?? match[0];
      if (needsRandom && !random(candidate)) continue;
      if (valueGroup !== undefined && match[valueGroup] !== undefined) {
        const value = match[valueGroup];
        const offset = match[0].lastIndexOf(value);
        const start = (match.index ?? 0) + Math.max(offset, 0);
        found.push([start, start + value.length]);
      } else {
        const start = match.index ?? 0;
        found.push([start, start + match[0].length]);
      }
    }
  }
  API_KEY_HEADER.lastIndex = 0;
  for (const match of text.matchAll(API_KEY_HEADER)) {
    const token = match[1];
    const value = token?.match(API_KEY_VALUE)?.[1];
    if (!value || !random(value)) continue;
    const start = (match.index ?? 0) + match[0].length;
    found.push([start, start + value.length]);
  }
  if (found.length <= 1) return found;
  found.sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  const merged: Array<[number, number]> = [found[0]!];
  for (let i = 1; i < found.length; i += 1) {
    const [start, end] = found[i]!;
    const last = merged[merged.length - 1]!;
    if (start <= last[1]) {
      if (end > last[1]) last[1] = end;
    } else {
      merged.push([start, end]);
    }
  }
  return merged;
}

/** Never returns the value. */
export function looksLikeCredential(text: string): boolean {
  return credentialRanges(text).length > 0;
}

/** Replaces every credential-shaped span in `text` with `[REDACTED]`. */
export function maskMemoryCredentials(text: string): string {
  const ranges = credentialRanges(text);
  if (!ranges.length) return text;
  let output = "";
  let offset = 0;
  for (const [start, end] of ranges) {
    output += `${text.slice(offset, start)}${REDACTED_MARKER}`;
    offset = end;
  }
  return output + text.slice(offset);
}

/**
 * Masks every credential span across `lines` as a whole document, so a multi-line secret
 * (such as a PEM key or wrapped API header) stays masked on every line it touches.
 */
function maskMemoryLines(lines: readonly string[]): string[] {
  if (!lines.length) return [];
  const joined = lines.join("\n");
  const ranges = credentialRanges(joined);
  if (!ranges.length) return [...lines];
  const starts: number[] = [];
  let offset = 0;
  for (const line of lines) {
    starts.push(offset);
    offset += line.length + 1;
  }
  const lineAt = (at: number) => {
    let low = 0;
    let high = starts.length - 1;
    while (low < high) {
      const mid = Math.ceil((low + high) / 2);
      if (starts[mid]! <= at) low = mid;
      else high = mid - 1;
    }
    return low;
  };
  const spans = new Map<number, Array<[number, number]>>();
  for (const [start, end] of ranges) {
    for (let line = lineAt(start); line <= lineAt(Math.max(start, end - 1)); line += 1) {
      const from = Math.max(start - starts[line]!, 0);
      const to = Math.min(end - starts[line]!, lines[line]!.length);
      if (to <= from) continue;
      const covered = spans.get(line);
      if (covered) covered.push([from, to]);
      else spans.set(line, [[from, to]]);
    }
  }
  return lines.map((line, i) => {
    const covered = spans.get(i);
    if (!covered) return line;
    let shown = "";
    let at = 0;
    for (const [from, to] of covered) {
      shown += `${line.slice(at, from)}${REDACTED_MARKER}`;
      at = to;
    }
    return shown + line.slice(at);
  });
}

/**
 * Hides memory lines an edit error lists. A line that held part of a credential in the stored
 * document stays hidden even if an earlier operation in a rolled-back batch split it.
 */
export function errorMemoryLines(stored: string): (lines: string[]) => string[] {
  const storedLines = stored.replace(/\r\n/g, "\n").split("\n");
  return (lines) => {
    const shown = maskMemoryLines(lines);
    if (lines.join("\n") === storedLines.join("\n")) return shown;
    const storedShown = maskMemoryLines(storedLines);
    const hiddenBefore = new Map<string, string>();
    storedLines.forEach((line, i) => {
      if (storedShown[i] === line) return;
      const seen = hiddenBefore.get(line);
      hiddenBefore.set(
        line,
        seen === undefined || seen === storedShown[i] ? storedShown[i]! : REDACTED_MARKER,
      );
    });
    return shown.map((now, i) => {
      const before = hiddenBefore.get(lines[i]!);
      return before === undefined || before === now ? now : REDACTED_MARKER;
    });
  };
}
