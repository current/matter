import { isWindowsAbsolutePath } from "@t3tools/shared/path";

/**
 * What a guest reads in place of the host's own paths: a path in the shared project is relative to
 * it, and the owner's home folder, which holds their account name, is `~`.
 */
export interface GuestPaths {
  readonly text: (text: string) => string;
  /** A record as the guest gets it, titles, inputs, outputs and all. Unchanged parts keep identity. */
  readonly record: <A>(value: A) => A;
  /** A command's output as it runs, where a path can arrive in two pieces. */
  readonly output: () => <
    F extends {
      readonly kind: "replace" | "append";
      readonly text: string;
      readonly truncated: boolean;
      readonly running: boolean;
    },
  >(
    frame: F,
  ) => F;
}

// A separator as JSON, a URL or HTML can write it. A path starts at the first slash of a run or at
// any one separator, never at a run cut short, so a long run is read once instead of from each slash.
const ENCODED_SLASH = String.raw`%(?:25)*2F|&(?:#(?:47|x2F)|sol);`;
const SEPARATOR = String.raw`(?:\\*/|\\+u002F|${ENCODED_SLASH})+`;
const FIRST_SEPARATOR = String.raw`(?:(?<!/)/{2,}|\\{0,4}/|\\{1,4}u002F|${ENCODED_SLASH})`;
const ENCODED_BACKSLASH = String.raw`\\u00(?:5C|2F)|%(?:25)*5C|&(?:#(?:92|x5C)|bsol);`;
const WINDOWS_SEPARATOR = String.raw`(?:${ENCODED_BACKSLASH}|[\\/]|${ENCODED_SLASH})+`;
const FIRST_WINDOWS_SEPARATOR = String.raw`(?:(?<![\\/])[\\/]{2,}|${ENCODED_BACKSLASH}|[\\/]|${ENCODED_SLASH})`;
/** A character sent as an escape can itself be cut off. */
const CUT_OFF = String.raw`(?:%[\da-f]?|\\+(?:u[\da-f]{0,3})?|&(?:#(?:x?[\da-f]{0,2})?|[a-z]{0,4})?)?$`;
/** Text that is about to grow. The rest of a record is complete as it arrives. */
const GROWING_FIELDS = new Set(["text", "markdown", "output"]);

function characterPattern(character: string): string {
  if (character === " ") return String.raw`(?:\\* |%20)`;
  const plain = RegExp.escape(character);
  const encoded = /[\w.~-]/.test(character) ? character : encodeURIComponent(character);
  const unicode =
    character > "\u007f"
      ? Array.from(
          { length: character.length },
          (_, index) =>
            String.raw`\\+u${character.charCodeAt(index).toString(16).padStart(4, "0")}`,
        ).join("")
      : null;
  const forms = [plain, ...(encoded === character ? [] : [encoded]), ...(unicode ? [unicode] : [])];
  return forms.length === 1 ? plain : `(?:${forms.join("|")})`;
}

/** One pattern per character or separator, so a path cut off anywhere can be told too. */
function pathTokens(path: string): ReadonlyArray<string> {
  const windows = isWindowsAbsolutePath(path);
  const separator = windows ? WINDOWS_SEPARATOR : SEPARATOR;
  const first = windows ? FIRST_WINDOWS_SEPARATOR : FIRST_SEPARATOR;
  const drive = windows ? /^([a-z]):/i.exec(path)?.[1] : undefined;
  const rest = drive === undefined ? path : path.slice(2);
  return [
    // `C:`, and `/c` or `/mnt/c` in the shells that name a drive that way.
    ...(drive === undefined ? [] : [String.raw`(?:${drive}(?::|%3A)|/(?:mnt/)?${drive})`]),
    ...rest
      .split(windows ? /([\\/]+)/ : /(\/+)/)
      .flatMap((part, index) =>
        part === ""
          ? []
          : index % 2 === 0
            ? Array.from(part, characterPattern)
            : [index === 1 && drive === undefined ? first : separator],
      ),
  ];
}

interface HiddenPath {
  readonly shown: "." | "~";
  readonly path: string;
  readonly tokens: ReadonlyArray<string>;
  readonly separator: string;
  readonly before: string;
  readonly after: string;
}

// `src/app` is not `/app`. The letter before a path can also be a flag's (`-I/app`), or end an
// escape (`\n`, `%3D`), a colour code (`\x1b[90m`) or a scheme (`/@fs/app`, `vscode://file/app`).
const STARTS_HERE = String.raw`(?:(?<![\p{L}\p{N}_.~-])|(?<=(?<![^\s"'])-[a-z]|\\[nrtbfv]|\[[\d;:]*[mK]|%[\da-f]{2}|/@fs|://file))`;
const NOT_LONGER = String.raw`(?![\p{L}\p{N}_-]|\.[\p{L}\p{N}_])`;

function hiddenForms(shown: "." | "~", input: string): ReadonlyArray<HiddenPath> {
  const path = input.replace(/[\\/]+$/, "");
  // The root of a disk is no one's folder.
  if (path === "" || /^[a-z]:$/i.test(path)) return [];
  const separator = isWindowsAbsolutePath(path) ? WINDOWS_SEPARATOR : SEPARATOR;
  // Two names in a row are the owner's wherever they show, whatever stands before them: a leak is
  // worse than a longer path that reads oddly. One name, as in `/app`, is common in other paths.
  const anywhere = path.split(/[\\/]+/).filter(Boolean).length > 1;
  // macOS stores names decomposed, and a tool can print either form.
  const spellings = [...new Set([path, path.normalize("NFC"), path.normalize("NFD")])];
  return [
    ...spellings.map((spelling) => ({
      shown,
      path,
      tokens: pathTokens(spelling),
      separator,
      before: anywhere ? "" : STARTS_HERE,
      after: NOT_LONGER,
    })),
    // Claude names a project's folder after its path, with every other character a dash.
    {
      shown,
      path,
      tokens: Array.from(path.replace(/[^a-z0-9]/gi, "-"), (character) => RegExp.escape(character)),
      separator: "/",
      before: anywhere ? (shown === "~" ? "" : STARTS_HERE) : "(?<=/)",
      after: String.raw`(?![\p{L}\p{N}])`,
    },
  ];
}

export function makeGuestPaths(input: {
  readonly roots: Iterable<string>;
  readonly homes: Iterable<string>;
}): GuestPaths {
  // The longest path wins, so a project in the home folder reads as the project.
  const hidden = [
    ...[...new Set(input.roots)].flatMap((path) => hiddenForms(".", path)),
    ...[...new Set(input.homes)].flatMap((path) => hiddenForms("~", path)),
  ].toSorted((a, b) => b.path.length - a.path.length);
  if (hidden.length === 0) {
    return { text: (text) => text, record: (value) => value, output: () => (frame) => frame };
  }

  const whole = new RegExp(
    hidden
      .map(({ shown, tokens, separator, before, after }) => {
        const file = String.raw`(?:file:(?://localhost(?=/)|/{0,3}(?=[a-z]:))?)?`;
        const inside = shown === "." ? String.raw`(${separator}(?=[^\s"'\x60<>|,;:)\]}&]))?` : "()";
        return `${before}${file}${tokens.join("")}${after}${inside}`;
      })
      .join("|"),
    "giu",
  );
  const text = (value: string) =>
    value.replace(whole, (...match: ReadonlyArray<unknown>) => {
      const index = hidden.findIndex((_, group) => match[group + 1] !== undefined);
      if (index !== -1) return hidden[index]!.shown === "~" ? "~" : "";
      return ".";
    });

  const cutOffAfter = (least: number) =>
    new RegExp(
      hidden
        .map(({ tokens }) =>
          tokens.reduceRight(
            (rest, token, index) => `(?:${index >= least ? `${CUT_OFF}|` : ""}${token}${rest})`,
            CUT_OFF,
          ),
        )
        .join("|"),
      "iu",
    );
  // A record is sent whole again once its path is known, so a lone `/` can show until then.
  const cutOffRecord = cutOffAfter(2);
  const cutOffOutput = cutOffAfter(0);
  const longest = Math.max(...hidden.map(({ tokens }) => tokens.length)) * 6;
  /** Where text that is still arriving ends in the start of a hidden path. */
  const settledLength = (value: string, cutOff: RegExp) => {
    const tail = value.slice(-longest);
    const start = tail.search(cutOff);
    if (start === -1) return value.length;
    // A path that is already whole reads as itself, whatever follows.
    const rest = tail.slice(start);
    const [match] = rest.matchAll(whole);
    return match?.index === 0 && match[0].length === rest.length
      ? value.length
      : value.length - tail.length + start;
  };
  /** Output that kept only its end can start inside a hidden path. */
  const withoutCutHead = (value: string) => {
    for (const { shown, path } of hidden) {
      for (let index = 1; index < path.length; index += 1) {
        const end = path.slice(index);
        if (value.startsWith(end) && /^[\\/]/.test(value.slice(end.length))) {
          return `${shown}${value.slice(end.length)}`;
        }
      }
    }
    return value;
  };

  const seen = new WeakMap<object, unknown>();
  const visit = (value: unknown): unknown => {
    if (typeof value === "string") return text(value);
    if (typeof value !== "object" || value === null) return value;
    const known = seen.get(value);
    if (known !== undefined) return known;
    let result: unknown = value;
    if (Array.isArray(value)) {
      const items = value.map(visit);
      if (items.some((item, index) => item !== value[index])) result = items;
    } else if (Object.getPrototypeOf(value) === Object.prototype) {
      const growing =
        ("streaming" in value && value.streaming === true) ||
        ("status" in value &&
          (value.status === "running" || value.status === "draft" || value.status === "active"));
      let changed = false;
      const entries = Object.entries(value).map(([key, field]) => {
        const name = text(key);
        const shown = visit(
          growing && GROWING_FIELDS.has(key) && typeof field === "string"
            ? field.slice(0, settledLength(field, cutOffRecord))
            : field,
        );
        if (name !== key || shown !== field) changed = true;
        return [name, shown] as const;
      });
      if (changed) result = Object.fromEntries(entries);
    }
    seen.set(value, result);
    return result;
  };

  return {
    text,
    record: <A>(value: A) => visit(value) as A,
    output: () => {
      let waiting = "";
      return (frame) => {
        const arrived =
          frame.kind === "append"
            ? waiting + frame.text
            : frame.truncated
              ? withoutCutHead(frame.text)
              : frame.text;
        const settled = frame.running ? settledLength(arrived, cutOffOutput) : arrived.length;
        waiting = arrived.slice(settled);
        return { ...frame, text: text(arrived.slice(0, settled)) };
      };
    },
  };
}
