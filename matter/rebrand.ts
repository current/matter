// oxlint-disable effecttsgo/node-builtin-import -- Build-time Vite/tsdown plugin runs in plain Node outside Effect.
import * as NodeCrypto from "node:crypto";
import * as NodeFS from "node:fs";
import * as NodeModule from "node:module";
import * as NodePath from "node:path";
import type { Plugin } from "vite-plus";

import {
  automationTerms,
  rebrandAutomationText,
  SCHEDULED_TASK_FILE,
  translateAutomationTerms,
} from "./automationTerms.ts";
import { CHAT_WORDING } from "./chatTerms.ts";
import { rebrandLinks } from "./linkRules.ts";
import {
  machineTerms,
  OWN_WORDING,
  rebrandMachineText,
  translateMachineTerms,
} from "./machineTerms.ts";

// Rewrites upstream's product names in the client bundle at build time, so the rebrand
// covers every new upstream string without editing (and conflicting with) upstream files.
// JSX can wrap a name across lines; keeping its newlines keeps line numbers and spacing.
const keepNewlines = (whitespace: string) => whitespace.replace(/[^\n]/g, "");
const REPLACEMENTS: ReadonlyArray<
  readonly [RegExp, (match: string, whitespace: string, noun?: string) => string]
> = [
  // Upstream names its year in review with and without the product; Matter always names it.
  [
    /(?:\bT3(?:\s+)Code(\s+))?(?<!\bMatter )\bWrapped 2026\b/g,
    (_match, whitespace) => `Matter${whitespace || " "}Wrapped 2026`,
  ],
  [/\bT3(\s+)Connect\b/g, (_match, whitespace) => `Matter${whitespace}Connect`],
  [/\bT3 CONNECT\b/g, () => "MATTER CONNECT"],
  // No trailing \b so suffixed forms ("T3 Codes") match. The GitHub App keeps its real name.
  [/\bT3(\s+)Code(?! for GitHub)/g, (_match, whitespace) => `Matter${keepNewlines(whitespace)}`],
  [/\bT3%20Code\b/g, () => "Matter"],
  [/\bT3(\s+)Chat\b/g, (_match, whitespace) => `Matter${whitespace}Chat`],
  [/\bT3(\s+)Tools([’'])/g, (_match, _whitespace, apos) => `Matter${apos ?? "'"}s`],
  [/\bT3(\s+)Tools\b/g, (_match, whitespace) => `Matter${keepNewlines(whitespace)}`],
  [/\bT3([’'])s\b/g, (_match, apos) => `Matter${apos}s`],
  [/\bT3(\s+)Nitro\b/g, (_match, whitespace) => `Matter${whitespace}Nitro`],
  [
    /\bT3(\s+)(Accounts?\b|accounts?\b|team\b|threads?\b|desktop\b|home\b|process\b|system footprint\b|operations\b|tools?\b|feedback\b|project file\b|requests zero data retention\b|could not\b|couldn['’]t\b|cannot\b|can['’]t\b|environments?\b|runtime\b|backend\b|worktree\b|relay\b|capability\b|adds\b|is\b|accepted\b|shows\b|wakes\b|stops\b)/g,
    (_match, whitespace, noun) => `Matter${whitespace}${noun ?? ""}`,
  ],
  [
    /\b(Open|Start|Restart|in|from|run)(\s+)T3\b(?!(?:\s*(?:Code|Connect|Chat|Account|account|team|Tools|thread|desktop|home|process|system|operations|tool|feedback|project|server|Server|environment|runtime|backend|worktree|relay|capability|Nitro)\b)|['’.]|-)/g,
    (_match, verb, whitespace) => `${verb}${whitespace}Matter`,
  ],
  [/\[T3:/g, () => "[Matter:"],
  [/(?<!https?:\/\/)\bt3\.chat\b/g, () => "Matter Chat"],
  // Upstream copy that reads badly, reworded here so its files stay untouched.
  [
    /\bThis prompt had hidden characters, it may be malicious\b/g,
    () => "This prompt had hidden characters and may be malicious",
  ],
  [/\b(Delete|Unpin) thread "this thread"\?/g, (_match, verb) => `${verb} this thread?`],
  [/ settled hidden\)/g, () => " settled)"],
];

const SERVER_NAME_REPLACEMENT: readonly [
  RegExp,
  (match: string, whitespace: string, noun: string) => string,
] = [/\bT3(\s+)([Ss]erver\b)/g, (_match, whitespace, noun) => `Matter${whitespace}${noun}`];

const GITHUB_APP_PLACEHOLDER = "\uE000T3_GITHUB_APP\uE001";

/**
 * Rebrands translated copy inside non-English JSON catalogs (values only, never keys), where
 * compound forms such as German "T3-Code-Server" or Japanese "T3 スレッド" use localized nouns.
 */
export function rebrandCatalogText(text: string): string {
  const protectedText = text.replace(/\bT3 Code for GitHub\b/g, GITHUB_APP_PLACEHOLDER);
  const replaced = rebrandCopy(protectedText)
    .replace(/\bT3([-–])Connect\b/g, "Matter$1Connect")
    .replace(/\bT3([-–])Code\b/g, "Matter")
    .replace(/\bT3([-–])Chat\b/g, "Matter$1Chat")
    .replace(/\bT3([-–])Tools\b/g, "Matter")
    .replace(/\bT3\b/g, "Matter");
  return replaced.replaceAll(GITHUB_APP_PLACEHOLDER, "T3 Code for GitHub");
}

// The project file is matter.json now. A string that is exactly "t3.json" is a settings-source id
// shared with the server (except the inheritance label), and the schema URL must stay upstream's.
const PROJECT_FILE_COPY = /(?<!schema\/)\bt3\.json\b/g;
const rebrandProjectFile = (text: string) =>
  text
    .replace(PROJECT_FILE_COPY, (match, offset: number, whole: string) => {
      const before = whole[offset - 1];
      const isWholeString =
        before !== undefined && `"'\``.includes(before) && whole[offset + match.length] === before;
      return isWholeString ? match : "matter.json";
    })
    .replace(/\blabel: "t3\.json"/g, 'label: "matter.json"');

const CLIENT_SOURCE = /\/(apps\/(?:web|mobile|mobile-nitro)\/src|packages\/[^/]+\/src)\//;
// ZIP files, projects, Matter Design canvases, bot rooms, Aside chats and Claude Cloud sessions keep a real Archive;
// only threads' Archive became Hide.
const ZIP_OR_PROJECT_FILE =
  /\/(components\/files\/|components\/matterDesign\/|components\/bots\/matter\/(?:MatterBot(?:Archived)?Room|matterBotMemoryLines\.logic\.ts$)|sidebar\/matter\/MatterCrewRooms\.tsx$|components\/aside\/|components\/cloud\/|addons\/[Aa]side[A-Za-z]*\.tsx?$|sidebar\/matter\/MatterAsideCrew\.tsx$|sidebar\/matter\/MatterSidebarActions\.matter\.tsx$|zip\/|ProjectSettingsPanel\.tsx$|features\/projects\/addProject\.ts$)/;
const STREAM_ANIMATION_FILE = /\/(matterStreamAnimation\.ts|MatterStreamAnimationSetting\.tsx)$/;
const PROJECT_ARCHIVE_PHRASE = /\b(?:un)?archiv(?:e|ed|ing)\s+projects?\b/i;

const ARCHIVE_TO_HIDE: ReadonlyArray<readonly [RegExp, string]> = [
  // The noun: "Hide" would read as the verb.
  [/\bLoading archive\b/g, "Loading hidden threads"],
  [/\bCould not load every archive\b/g, "Could not load all hidden threads"],
  [/\bUnarchive\b/g, "Unhide"],
  [/\bunarchive\b/g, "unhide"],
  [/\bUnarchiving\b/g, "Unhiding"],
  [/\bunarchiving\b/g, "unhiding"],
  [/\bUnarchived\b/g, "Unhidden"],
  [/\bunarchived\b/g, "unhidden"],
  [/\bArchiving\b/g, "Hiding"],
  [/\barchiving\b/g, "hiding"],
  [/\bArchived\b/g, "Hidden"],
  [/\barchived\b/g, "hidden"],
  [/\bArchives\b/g, "Hides"],
  [/\barchives\b/g, "hides"],
  [/\bArchive\b/g, "Hide"],
  [/\barchive\b/g, "hide"],
];

const SETTLE_TO_ARCHIVE: ReadonlyArray<readonly [RegExp, string]> = [
  [/\bwhen the thread settles\b/g, "when the thread is archived"],
  [/\bafter their thread settles\b/g, "after their thread is archived"],
  [/\bUn-?settling\b/g, "Unarchiving"],
  [/\bun-?settling\b/g, "unarchiving"],
  [/\bUn-?settles\b/g, "Unarchives"],
  [/\bun-?settles\b/g, "unarchives"],
  [/\bUn-?settled\b/g, "Unarchived"],
  [/\bun-?settled\b/g, "unarchived"],
  [/\bUn-?settle\b/g, "Unarchive"],
  [/\bun-?settle\b/g, "unarchive"],
  [/\bAuto-settle\b/g, "Auto-archive"],
  [/\bauto-settle\b/g, "auto-archive"],
  [/\bSettling\b/g, "Archiving"],
  [/\bsettling\b/g, "archiving"],
  [/\bSettles\b/g, "Archives"],
  [/\bsettles\b/g, "archives"],
  [/\bSettled\b/g, "Archived"],
  [/\bsettled\b/g, "archived"],
  [/\bSettle\b/g, "Archive"],
  [/\bsettle\b/g, "archive"],
  [/\bSettlement\b/g, "Archiving"],
  [/\bsettlement\b/g, "archiving"],
];

// Upstream's Diagnostics page is in title case, unlike the rest of Settings.
const SENTENCE_CASE: ReadonlyMap<string, string> = new Map(
  [
    "Live processes",
    "Child processes",
    "Resource history",
    "CPU time",
    "Max mem",
    "Peak mem",
    "Read total",
    "Write total",
    "Logical read",
    "Logical write",
    "Trace diagnostics",
    "Slow spans",
    "Parse errors",
    "Latest failures",
    "Most common failures",
    "Slowest spans",
    "Span logs",
    "Top span names",
    "Last seen",
  ].map((text) => [text.replace(/ [a-z]/g, (start) => start.toUpperCase()), text]),
);

const ICU_SETTLED_PLACEHOLDER = "\uE000SETTLED_VAR\uE001";

export interface RebrandTerminologyOptions {
  readonly skipArchiveToHide?: boolean;
  readonly skipSettleToArchive?: boolean;
  readonly isSettingsNavTitle?: boolean;
  readonly isScheduledTaskFile?: boolean;
}

/**
 * Chain-renames user-facing terminology: the thread "Archive" to "Hide" (never ZIP or project
 * archives), then "Settle" to "Archive", scheduled tasks and routines to "Automations"
 * (automationTerms.ts) and "environment" to "machine" (machineCopy.ts, machineTerms.ts).
 */
export function rebrandTerminologyText(
  text: string,
  options: RebrandTerminologyOptions = {},
): string {
  let result = SENTENCE_CASE.get(text) ?? text;

  if (!options.skipArchiveToHide && !PROJECT_ARCHIVE_PHRASE.test(result)) {
    if (options.isSettingsNavTitle && result === "Archive") {
      return "Hidden";
    }
    for (const [pattern, replacement] of ARCHIVE_TO_HIDE) {
      result = result.replace(pattern, replacement);
    }
  }

  if (!options.skipSettleToArchive) {
    // Keep ICU placeholder variables such as `{settled}/{count} agent` intact.
    const hasSettledPlaceholder = result.includes("{settled}");
    if (hasSettledPlaceholder) {
      result = result.replaceAll("{settled}", ICU_SETTLED_PLACEHOLDER);
    }
    for (const [pattern, replacement] of SETTLE_TO_ARCHIVE) {
      result = result.replace(pattern, replacement);
    }
    if (hasSettledPlaceholder) {
      result = result.replaceAll(ICU_SETTLED_PLACEHOLDER, "{settled}");
    }
  }

  return rebrandMachineText(rebrandAutomationText(result, options.isScheduledTaskFile));
}

/** Rewrites plain text segments inside a `<T>...</T>` body without touching `{...}` or child tags. */
function rewriteJsxTextSegments(body: string, transform: (segment: string) => string): string {
  let output = "";
  let textStart = 0;
  let i = 0;

  const flush = (end: number) => {
    if (end > textStart) {
      output += transform(body.slice(textStart, end));
    }
  };

  while (i < body.length) {
    const ch = body[i];
    if (ch === "{") {
      flush(i);
      const start = i;
      let depth = 1;
      i++;
      while (i < body.length && depth > 0) {
        const c = body[i];
        if (c === '"' || c === "'" || c === "`") {
          const quote = c;
          i++;
          while (i < body.length && body[i] !== quote) {
            if (body[i] === "\\") i++;
            i++;
          }
        } else if (c === "{") {
          depth++;
        } else if (c === "}") {
          depth--;
        }
        i++;
      }
      output += body.slice(start, i);
      textStart = i;
      continue;
    }
    if (ch === "<") {
      flush(i);
      const start = i;
      let braceDepth = 0;
      i++;
      while (i < body.length) {
        const c = body[i];
        if (c === '"' || c === "'" || c === "`") {
          const quote = c;
          i++;
          while (i < body.length && body[i] !== quote) {
            if (body[i] === "\\") i++;
            i++;
          }
        } else if (c === "{") {
          braceDepth++;
        } else if (c === "}") {
          if (braceDepth > 0) braceDepth--;
        } else if (c === ">" && braceDepth === 0) {
          i++;
          break;
        }
        i++;
      }
      output += body.slice(start, i);
      textStart = i;
      continue;
    }
    i++;
  }

  flush(body.length);
  return output;
}

const I18N_STRING_CALL = /\b(msg|gt)\(\s*("(?:[^"\\]|\\.)*"|'(?:[^'\\]|\\.)*')/g;
const JSX_T_ELEMENT = /(<T(?:\s[^>]*)?>)([\s\S]*?)(<\/T>)/g;
const NITRO_SETTINGS_INDEX = /\/mobile-nitro\/src\/features\/settings\/SettingsScreen\.tsx$/;
const SETTINGS_ARCHIVED_KEY = /"\/settings\/archived"\s*:\s*$/;

interface AstNode {
  readonly type: string;
  readonly start: number;
  readonly end: number;
  readonly [key: string]: unknown;
}

export interface MessageCopy {
  /** The message's context names a project (`gt({ context: "…project…" })`). */
  readonly projectContext: boolean;
  /** Every literal segment of the message, joined, for phrases a hole splits. */
  readonly text: string;
  /** Offset of the message's tag in the source. */
  readonly start: number;
}

type ParseSync = typeof import("vite-plus").parseSync;
let parseSync: ParseSync | undefined;
// Loaded on first use: the mobile Babel plugin imports this module for its word lists only.
const parseSource = (filePath: string, code: string) => {
  parseSync ??= (
    NodeModule.createRequire(import.meta.url)("vite-plus") as typeof import("vite-plus")
  ).parseSync;
  return parseSync(filePath, code).program as unknown as AstNode;
};

const PART_TAGS = new Set(["part", "gtPart"]);
const MESSAGE_TAGS = new Set(["msg", "gt", ...PART_TAGS]);
const OPTIONS_TAGS = new Set(["msg", "gt"]);
const BRANCH_HELPERS = new Set(["plural", "select", "ordinal"]);

const isNode = (value: unknown): value is AstNode =>
  typeof value === "object" && value !== null && typeof (value as AstNode).type === "string";
const unwrap = (node: AstNode): AstNode =>
  node.type === "ParenthesizedExpression" ? unwrap(node.expression as AstNode) : node;
const identifierName = (node: unknown) =>
  isNode(node) && node.type === "Identifier" ? (node.name as string) : undefined;
const isStringLiteral = (node: AstNode) =>
  node.type === "Literal" && typeof node.value === "string";

/** `gt`, `msg`, `part` or `gt({ … })` / `msg({ … })`: the options, or null for a bare tag. */
function messageTagOptions(tag: AstNode): AstNode | null | undefined {
  const node = unwrap(tag);
  if (MESSAGE_TAGS.has(identifierName(node) ?? "")) return null;
  if (node.type !== "CallExpression" || !OPTIONS_TAGS.has(identifierName(node.callee) ?? "")) {
    return undefined;
  }
  const [options] = node.arguments as AstNode[];
  return options?.type === "ObjectExpression" ? options : undefined;
}

function hasProjectContext(options: AstNode | null): boolean {
  return (
    (options?.properties as AstNode[] | undefined)?.some((property) => {
      const key = property.key as AstNode | undefined;
      const value = property.value as AstNode | undefined;
      return (
        property.type === "Property" &&
        (identifierName(key) ?? key?.value) === "context" &&
        value !== undefined &&
        isStringLiteral(value) &&
        /project/i.test(value.value as string)
      );
    }) ?? false
  );
}

/**
 * Rewrites the literal text of every GT message template (`` gt`…` ``, `` msg({ context })`…` ``,
 * `` part`…` ``) and the string branches of `plural`/`select`/`ordinal` inside one. Code in `${…}`
 * holes (variable names, branch keys, values) is never handed to `rewrite`.
 */
export function rewriteMessageTemplates(
  code: string,
  filePath: string,
  rewrite: (text: string, message: MessageCopy) => string,
): string {
  const edits: Array<readonly [number, number, string]> = [];
  const replaceText = (start: number, end: number, message: MessageCopy) => {
    const text = code.slice(start, end);
    const next = rewrite(text, message);
    if (next !== text) edits.push([start, end, next]);
  };
  const rewriteQuasis = (template: AstNode, message: MessageCopy) => {
    for (const quasi of template.quasis as AstNode[]) {
      const start = quasi.start + 1;
      replaceText(start, start + (quasi.value as { raw: string }).raw.length, message);
    }
  };
  const visitBranches = (call: AstNode, message: MessageCopy) => {
    const [variable, branches] = call.arguments as AstNode[];
    walk(variable);
    if (branches?.type !== "ObjectExpression") return walk(branches);
    for (const property of branches.properties as AstNode[]) {
      const value = property.value as AstNode | undefined;
      if (!value) {
        walk(property);
      } else if (isStringLiteral(value)) {
        replaceText(value.start + 1, value.end - 1, message);
      } else if (value.type === "TemplateLiteral") {
        rewriteQuasis(value, message);
        (value.expressions as AstNode[]).forEach(walk);
      } else if (
        value.type === "TaggedTemplateExpression" &&
        PART_TAGS.has(identifierName(value.tag) ?? "")
      ) {
        visitMessage(value, message.projectContext);
      } else {
        walk(value);
      }
    }
  };
  const visitMessage = (node: AstNode, projectContext: boolean) => {
    const quasi = node.quasi as AstNode;
    const text = (quasi.quasis as AstNode[])
      .map((element) => (element.value as { raw: string }).raw)
      .join(" ");
    const message = { projectContext, text, start: node.start };
    rewriteQuasis(quasi, message);
    for (const hole of quasi.expressions as AstNode[]) {
      const expression = unwrap(hole);
      if (
        expression.type === "CallExpression" &&
        BRANCH_HELPERS.has(identifierName(expression.callee) ?? "")
      ) {
        visitBranches(expression, message);
      } else {
        walk(hole);
      }
    }
  };
  const walk = (value: unknown): void => {
    if (Array.isArray(value)) return value.forEach(walk);
    if (!isNode(value)) return;
    if (value.type === "TaggedTemplateExpression") {
      const options = messageTagOptions(value.tag as AstNode);
      if (options !== undefined) return visitMessage(value, hasProjectContext(options));
    }
    for (const key in value) {
      const child = value[key];
      if (typeof child === "object" && child !== null) walk(child);
    }
  };

  walk(parseSource(filePath, code));
  if (edits.length === 0) return code;
  edits.sort((a, b) => a[0] - b[0]);
  let output = "";
  let cursor = 0;
  for (const [start, end, text] of edits) {
    output += code.slice(cursor, start) + text;
    cursor = end;
  }
  return output + code.slice(cursor);
}

const TERMINOLOGY_WORD =
  /archiv|settl|routine|schedul|environment|computer|Live Processes|project (?:grouping|order)|deregister|mobile clients|agent activity|(?:T3|Matter) Connect|approval for new|in-app sign-in/i;

const RUNTIME_SERVER_ERROR_HELPER = `
import { rebrandMachineServerText as __matterMachineText } from "../../../../matter/machineCopy.ts";
function __matterRebrandServerError(text: string): string {
  let result = text
    .replace(/\\bT3(\\s+)Connect\\b/g, "Matter$1Connect")
    .replace(/\\bT3\\s+Code(?! for GitHub)/g, "Matter")
    .replace(/\\bT3(\\s+)Chat\\b/g, "Matter$1Chat")
    .replace(/\\bT3(\\s+)Tools([’'])/g, "Matter$2s")
    .replace(/\\bT3(\\s+)Tools\\b/g, "Matter")
    .replace(/\\bT3([’'])s\\b/g, "Matter$1s")
    .replace(/\\bT3(\\s+)(Accounts?|accounts?|team|threads?|[Ss]erver|home|desktop|tools?|process|environments?|runtime|backend|worktree|relay|could not|couldn['’]t|cannot|can['’]t|is|adds|shows|wakes|stops)\\b/g, "Matter$1$2")
    .replace(/\\b(Open|Start|Restart|in|from|run)(\\s+)T3\\b(?!(?:\\s*(?:Code|Connect|Chat|Account|account|team|Tools|thread|desktop|home|process|tool|[Ss]erver|environment|runtime|backend|worktree|relay)\\b)|['’.]|-)/g, "$1$2Matter");
  if (/\\bThread\\b.*\\barchiv/i.test(result)) {
    result = result
      .replace(/\\barchiving\\b/g, "hiding")
      .replace(/\\barchived\\b/g, "hidden");
  }
  if (/\\b(?:Thread|thread|Un-?settle|settling|settlement)\\b/.test(result)) {
    result = result
      .replace(/\\bUn-?settle\\b/g, "Unarchive")
      .replace(/\\bun-?settle\\b/g, "unarchive")
      .replace(/\\bsettling\\b/g, "archiving")
      .replace(/\\bsettled\\b/g, "archived")
      .replace(/\\bthen settle\\b/g, "then archive")
      .replace(/\\bbefore settlement\\b/g, "before archiving");
  }
  return __matterMachineText(result);
}
`;

/** A sentence with its own wording, found even where JSX wraps it. Keeps its line count. */
function ownJsxWording(segment: string): string | null {
  const [, lead, text, tail] = /^(\s*)([\s\S]*?)(\s*)$/.exec(segment)!;
  const sentence = text!.replace(/\s*\n\s*/g, " ");
  if (sentence === text || !Object.hasOwn(OWN_WORDING, sentence)) {
    return Object.hasOwn(OWN_WORDING, text!) ? `${lead}${OWN_WORDING[text!]!.en}${tail}` : null;
  }
  return `${lead}${OWN_WORDING[sentence]!.en}${"\n".repeat(text!.split("\n").length - 1)}${tail}`;
}

/** Rewrites user-facing copy in TS/TSX source without touching code identifiers, keys, or routes. */
export function rebrandTerminologyInSource(code: string, filePath: string): string {
  const isZipOrProjectFile = ZIP_OR_PROJECT_FILE.test(filePath);
  const isStreamAnimationFile = STREAM_ANIMATION_FILE.test(filePath);
  const isScheduledTaskFile = SCHEDULED_TASK_FILE.test(filePath);
  const isSettingsSearch = /\/settingsSearch\.ts$/.test(filePath);

  const isSettingsNavTitle = (source: string, offset: number) =>
    NITRO_SETTINGS_INDEX.test(filePath) ||
    (isSettingsSearch &&
      SETTINGS_ARCHIVED_KEY.test(source.slice(Math.max(0, offset - 40), offset)));

  let next =
    code.includes("`") && TERMINOLOGY_WORD.test(code)
      ? rewriteMessageTemplates(code, filePath, (text, message) =>
          rebrandTerminologyText(text, {
            skipArchiveToHide:
              isZipOrProjectFile ||
              message.projectContext ||
              PROJECT_ARCHIVE_PHRASE.test(message.text),
            skipSettleToArchive: isStreamAnimationFile,
            isSettingsNavTitle: isSettingsNavTitle(code, message.start),
            isScheduledTaskFile,
          }),
        )
      : code;

  next = next.replace(
    I18N_STRING_CALL,
    (full, _fn: string, literal: string, offset: number, source: string) => {
      const quote = literal[0]!;
      const inner = literal.slice(1, -1);
      const replaced = rebrandTerminologyText(inner, {
        skipArchiveToHide: isZipOrProjectFile,
        skipSettleToArchive: isStreamAnimationFile,
        isSettingsNavTitle: isSettingsNavTitle(source, offset),
        isScheduledTaskFile,
      });
      if (replaced === inner) return full;
      return `${full.slice(0, full.length - literal.length)}${quote}${replaced}${quote}`;
    },
  );

  if (filePath.endsWith(".tsx")) {
    next = next.replace(JSX_T_ELEMENT, (full, open: string, body: string, close: string) => {
      const replaced = rewriteJsxTextSegments(
        body,
        (segment) =>
          ownJsxWording(segment) ??
          rebrandTerminologyText(segment, {
            skipArchiveToHide: isZipOrProjectFile,
            skipSettleToArchive: isStreamAnimationFile,
            isScheduledTaskFile,
          }),
      );
      return replaced === body ? full : `${open}${replaced}${close}`;
    });
  }

  if (/\/archivedThreads\.ts$/.test(filePath)) {
    next = next.replace('"Failed to load archived threads."', '"Failed to load hidden threads."');
  }

  if (/\/errors\/translatable\.ts$/.test(filePath)) {
    const wrapped = next
      .replace(
        "? error.message\n    : null;",
        "? __matterRebrandServerError(error.message)\n    : null;",
      )
      .replace(
        "return text === undefined ? error.message : resolveMarkedText(text, resolve);",
        "return text === undefined ? __matterRebrandServerError(error.message) : resolveMarkedText(text, resolve);",
      );
    if (wrapped !== next) {
      next = `${RUNTIME_SERVER_ERROR_HELPER}\n${wrapped}`;
    }
  }

  return next;
}

export function rebrandCopy(text: string, options?: { readonly skipServerName?: boolean }): string {
  const replaced = REPLACEMENTS.reduce(
    (result, [pattern, replacement]) => result.replace(pattern, replacement),
    rebrandLinks(text),
  );
  const withServer = options?.skipServerName
    ? replaced
    : replaced.replace(SERVER_NAME_REPLACEMENT[0], SERVER_NAME_REPLACEMENT[1]);
  return rebrandProjectFile(withServer);
}

const TRANSLATION_CATALOG_FILE = /\/i18n\/translations\/(?!en\.json$)[^/]+\.json$/;
const REBRANDABLE_CATALOG_ENTRY =
  /T3|t3\.json|t3\.chat|settl|archiv|routine|\btasks?\b|environment|computer|hidden characters, it|"this thread/i;
const SOURCE_CONTEXT_LITERAL = /\bcontext\s*(?::|=)\s*"([^"]+)"/g;

function gtStableStringify(node: unknown): string | undefined {
  if (node === undefined) return undefined;
  if (node === null) return "null";
  if (typeof node === "number") return Number.isFinite(node) ? `${node}` : "null";
  if (typeof node !== "object") return JSON.stringify(node);
  if (Array.isArray(node)) {
    let out = "[";
    for (let i = 0; i < node.length; i++) {
      if (i > 0) out += ",";
      out += gtStableStringify(node[i]) || "null";
    }
    return `${out}]`;
  }
  const record = node as Record<string, unknown>;
  const keys = Object.keys(record).sort();
  let out = "";
  for (const key of keys) {
    const value = gtStableStringify(record[key]);
    if (!value) continue;
    if (out) out += ",";
    out += `${JSON.stringify(key)}:${value}`;
  }
  return `{${out}}`;
}

function gtSanitizeJsxChild(child: unknown): unknown {
  if (child && typeof child === "object" && !Array.isArray(child)) {
    const record = child as Record<string, unknown>;
    if (typeof record.v === "string") {
      return {
        ...(record.k ? { k: record.k } : {}),
        v: record.v,
      };
    }
    const next: Record<string, unknown> = {};
    if ("c" in record && record.c) next.c = gtSanitizeJsx(record.c);
    if ("d" in record && record.d && typeof record.d === "object") {
      const gt = record.d as Record<string, unknown>;
      if (gt.b && typeof gt.b === "object") {
        next.b = Object.fromEntries(
          Object.entries(gt.b as Record<string, unknown>).map(([key, value]) => [
            key,
            gtSanitizeJsx(value),
          ]),
        );
      }
      if (gt.t !== undefined) next.t = gt.t;
    }
    return next;
  }
  return child;
}

function gtSanitizeJsx(children: unknown): unknown {
  return Array.isArray(children) ? children.map(gtSanitizeJsxChild) : gtSanitizeJsxChild(children);
}

/** Matches `generaltranslation/id`'s `hashSource` for GT v12 catalog keys. */
export function gtHashCatalogEntry(input: {
  readonly source: unknown;
  readonly dataFormat: "MESSAGE_TREE" | "JSX";
  readonly context?: string;
}): string {
  const sanitizedData = {
    source: input.dataFormat === "JSX" ? gtSanitizeJsx(input.source) : input.source,
    ...(input.context ? { context: input.context } : {}),
    dataFormat: input.dataFormat,
  };
  return NodeCrypto.createHash("sha256")
    .update(gtStableStringify(sanitizedData) ?? "", "utf8")
    .digest("hex")
    .slice(0, 16);
}

function rebrandCatalogNode(
  node: unknown,
  dataFormat: "MESSAGE_TREE" | "JSX",
  transform: (text: string) => string,
): unknown {
  if (typeof node === "string") return transform(node);
  if (Array.isArray(node)) {
    let changed = false;
    const mapped = node.map((item) => {
      if (typeof item === "string") {
        const next = transform(item);
        if (next !== item) changed = true;
        return next;
      }
      if (dataFormat === "MESSAGE_TREE") {
        if (
          Array.isArray(item) &&
          item.length >= 3 &&
          typeof item[1] === "string" &&
          (item[1] === "plural" || item[1] === "select" || item[1] === "selectordinal") &&
          item[2] !== null &&
          typeof item[2] === "object" &&
          !Array.isArray(item[2])
        ) {
          const branches = item[2] as Record<string, unknown>;
          let branchesChanged = false;
          const nextBranches: Record<string, unknown> = {};
          for (const [branchKey, branchValue] of Object.entries(branches)) {
            const nextValue = rebrandCatalogNode(branchValue, "MESSAGE_TREE", transform);
            if (nextValue !== branchValue) branchesChanged = true;
            nextBranches[branchKey] = nextValue;
          }
          if (branchesChanged) {
            changed = true;
            return [item[0], item[1], nextBranches, ...item.slice(3)];
          }
        }
        return item;
      }
      const next = rebrandCatalogNode(item, "JSX", transform);
      if (next !== item) changed = true;
      return next;
    });
    return changed ? mapped : node;
  }
  if (dataFormat === "JSX" && node !== null && typeof node === "object") {
    const record = node as Record<string, unknown>;
    if (typeof record.v === "string") return node;
    let changed = false;
    let nextC = record.c;
    if ("c" in record && record.c !== undefined) {
      nextC = rebrandCatalogNode(record.c, "JSX", transform);
      if (nextC !== record.c) changed = true;
    }
    let nextD = record.d;
    if (
      "d" in record &&
      record.d !== null &&
      typeof record.d === "object" &&
      !Array.isArray(record.d)
    ) {
      const gt = record.d as Record<string, unknown>;
      if (gt.b !== null && typeof gt.b === "object" && !Array.isArray(gt.b)) {
        const branches = gt.b as Record<string, unknown>;
        let branchesChanged = false;
        const nextBranches: Record<string, unknown> = {};
        for (const [branchKey, branchValue] of Object.entries(branches)) {
          const nextValue = rebrandCatalogNode(branchValue, "JSX", transform);
          if (nextValue !== branchValue) branchesChanged = true;
          nextBranches[branchKey] = nextValue;
        }
        if (branchesChanged) {
          changed = true;
          nextD = { ...gt, b: nextBranches };
        }
      }
    }
    return changed
      ? {
          ...record,
          ...("c" in record ? { c: nextC } : {}),
          ...("d" in record ? { d: nextD } : {}),
        }
      : node;
  }
  return node;
}

function collectSourceContexts(translationsDir: string): ReadonlySet<string> {
  const contexts = new Set<string>();
  const appSrcDir = NodePath.resolve(translationsDir, "../..");
  const roots = [appSrcDir];
  const clientRuntimeSrc = NodePath.resolve(appSrcDir, "../../../packages/client-runtime/src");
  if (NodeFS.existsSync(clientRuntimeSrc)) roots.push(clientRuntimeSrc);

  const walk = (dir: string) => {
    let entries: NodeFS.Dirent[];
    try {
      entries = NodeFS.readdirSync(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const entry of entries) {
      const full = NodePath.join(dir, entry.name);
      if (entry.isDirectory()) {
        if (
          entry.name === "node_modules" ||
          entry.name === "dist" ||
          entry.name === "translations"
        ) {
          continue;
        }
        walk(full);
      } else if (/\.(ts|tsx)$/.test(entry.name) && !/\.test\.(ts|tsx)$/.test(entry.name)) {
        let text: string;
        try {
          text = NodeFS.readFileSync(full, "utf8");
        } catch {
          continue;
        }
        if (!text.includes("context")) continue;
        for (const match of text.matchAll(SOURCE_CONTEXT_LITERAL)) {
          if (match[1]) contexts.add(match[1]);
        }
      }
    }
  };

  for (const root of roots) walk(root);
  return contexts;
}

interface CatalogTerms {
  readonly automation: ReturnType<typeof automationTerms>;
  readonly machine: ReturnType<typeof machineTerms>;
}
const NO_TERMS: CatalogTerms = { automation: null, machine: null };

interface CatalogAlias {
  readonly oldKey: string;
  readonly newKey: string;
  /** What the translation needs renamed. */
  readonly terms: CatalogTerms;
}

const catalogAliasCache = new Map<
  string,
  {
    readonly mtimeMs: number;
    readonly aliases: ReadonlyArray<CatalogAlias>;
    readonly hiddenKeys: ReadonlySet<string>;
  }
>();

/**
 * Aliases from upstream's keys to the keys of the copy Matter shows. `hiddenKeys` are upstream's
 * thread "Archive" entries, whose translations say Hide.
 */
function getCatalogKeyAliases(translationsDir: string): {
  readonly aliases: ReadonlyArray<CatalogAlias>;
  readonly hiddenKeys: ReadonlySet<string>;
} {
  const none = { aliases: [], hiddenKeys: new Set<string>() };
  const enPath = NodePath.join(translationsDir, "en.json");
  let stat: NodeFS.Stats;
  try {
    stat = NodeFS.statSync(enPath);
  } catch {
    return none;
  }
  const cached = catalogAliasCache.get(translationsDir);
  if (cached && cached.mtimeMs === stat.mtimeMs) return cached;

  let enCatalog: Record<string, unknown>;
  try {
    enCatalog = JSON.parse(NodeFS.readFileSync(enPath, "utf8")) as Record<string, unknown>;
  } catch {
    return none;
  }

  const contexts = collectSourceContexts(translationsDir);
  // The build renames the product inside contexts too, which changes the key of any text.
  const brandedContexts = [...contexts].filter((context) => rebrandCopy(context) !== context);
  const aliases: CatalogAlias[] = [];
  const navTitleAliases: CatalogAlias[] = [];
  const hiddenKeys = new Set<string>();
  // Mobile says a plain "Archived" of projects and rooms only, so "Hidden" can't take its translation.
  const archivedChatsKey = gtHashCatalogEntry({
    source: "Archived",
    dataFormat: "MESSAGE_TREE",
    context: "page title, hidden chats",
  });
  if (Object.hasOwn(enCatalog, archivedChatsKey)) {
    const newKey = gtHashCatalogEntry({ source: "Hidden", dataFormat: "MESSAGE_TREE" });
    aliases.push({ oldKey: archivedChatsKey, newKey, terms: NO_TERMS });
  }
  const rebrandProductNames = (text: string) => rebrandCopy(text);
  const transforms: ReadonlyArray<(text: string) => string> = [
    (text) => rebrandTerminologyText(rebrandCopy(text)),
    (text) => rebrandTerminologyText(rebrandCopy(text), { skipArchiveToHide: true }),
    rebrandProductNames,
  ];
  const scheduledTaskFileTransform = (text: string) =>
    rebrandTerminologyText(rebrandCopy(text), { isScheduledTaskFile: true });
  /** The strongest rename any text in the entry needs. */
  const termsIn = (enValue: unknown, dataFormat: "MESSAGE_TREE" | "JSX", isTaskFile: boolean) => {
    let automation: CatalogTerms["automation"] = null;
    let machine: CatalogTerms["machine"] = null;
    rebrandCatalogNode(enValue, dataFormat, (text) => {
      const found = automationTerms(text, isTaskFile);
      if (automation !== "task") automation = found ?? automation;
      machine ??= machineTerms(rebrandCopy(text));
      return text;
    });
    return { automation, machine } satisfies CatalogTerms;
  };

  for (const [oldKey, enValue] of Object.entries(enCatalog)) {
    const rebrandable =
      REBRANDABLE_CATALOG_ENTRY.test(JSON.stringify(enValue)) ||
      (typeof enValue === "string" &&
        (SENTENCE_CASE.has(enValue) ||
          Object.hasOwn(OWN_WORDING, enValue) ||
          Object.hasOwn(CHAT_WORDING, enValue))) ||
      // A sentence that ends in a value: "Give this URL to an agent running on this machine: {url}".
      (Array.isArray(enValue) &&
        typeof enValue[0] === "string" &&
        Object.hasOwn(OWN_WORDING, enValue[0]));
    let dataFormat: "MESSAGE_TREE" | "JSX" | null = null;
    let context: string | undefined;

    if (gtHashCatalogEntry({ source: enValue, dataFormat: "MESSAGE_TREE" }) === oldKey) {
      dataFormat = "MESSAGE_TREE";
    } else if (gtHashCatalogEntry({ source: enValue, dataFormat: "JSX" }) === oldKey) {
      dataFormat = "JSX";
    } else {
      for (const candidate of rebrandable ? contexts : brandedContexts) {
        if (
          gtHashCatalogEntry({
            source: enValue,
            dataFormat: "MESSAGE_TREE",
            context: candidate,
          }) === oldKey
        ) {
          dataFormat = "MESSAGE_TREE";
          context = candidate;
          break;
        }
        if (
          gtHashCatalogEntry({ source: enValue, dataFormat: "JSX", context: candidate }) === oldKey
        ) {
          dataFormat = "JSX";
          context = candidate;
          break;
        }
      }
    }
    if (dataFormat === null || (!rebrandable && !context)) continue;
    const newContext = context && rebrandCopy(context);
    const chat =
      typeof enValue === "string" && Object.hasOwn(CHAT_WORDING, enValue)
        ? CHAT_WORDING[enValue]
        : undefined;

    const seen = new Set<string>([oldKey]);
    const emitVariant = (variant: unknown, terms: CatalogTerms, list = aliases) => {
      if (variant === enValue && newContext === context) return;
      const newKey = gtHashCatalogEntry({
        source: variant,
        dataFormat,
        ...(newContext ? { context: newContext } : {}),
      });
      if (!seen.has(newKey)) {
        seen.add(newKey);
        list.push({ oldKey, newKey, terms });
      }
    };

    const hides = (text: string) => {
      const kept = rebrandTerminologyText(text, { skipArchiveToHide: true });
      if (rebrandTerminologyText(text) !== kept) hiddenKeys.add(oldKey);
      return text;
    };
    if (rebrandable) rebrandCatalogNode(enValue, dataFormat, hides);
    if (chat) emitVariant(chat.en, { automation: null, machine: chat });
    const named = termsIn(enValue, dataFormat, false);
    for (const transform of transforms) {
      // The last one is copy no terminology reaches, so it keeps upstream's word.
      const terms = transform === rebrandProductNames ? { ...named, machine: null } : named;
      emitVariant(rebrandCatalogNode(enValue, dataFormat, transform), terms);
    }
    emitVariant(
      rebrandCatalogNode(enValue, dataFormat, scheduledTaskFileTransform),
      termsIn(enValue, dataFormat, true),
    );
    if (enValue === "Archive") {
      emitVariant(
        rebrandCatalogNode(enValue, dataFormat, (text) =>
          rebrandTerminologyText(rebrandCopy(text), { isSettingsNavTitle: true }),
        ),
        NO_TERMS,
        navTitleAliases,
      );
    }
  }

  // Last, so a page titled "Hidden" takes the translation of "Archived" over the verb's.
  aliases.push(...navTitleAliases);
  const result = { mtimeMs: stat.mtimeMs, aliases, hiddenKeys };
  catalogAliasCache.set(translationsDir, result);
  return result;
}

/**
 * Rebrands a non-English GT translation catalog and emits hash aliases for every English entry
 * whose rebranded copy hashes to a new GT catalog key, so non-English locales keep resolving
 * instead of falling back to English.
 */
function rebrandCatalogValue(node: unknown, transform: (text: string) => string): unknown {
  if (typeof node === "string") return transform(node);
  if (Array.isArray(node)) {
    let changed = false;
    const mapped = node.map((item) => {
      if (typeof item === "string") {
        const next = transform(item);
        if (next !== item) changed = true;
        return next;
      }
      if (Array.isArray(item)) {
        if (
          item.length >= 3 &&
          typeof item[1] === "string" &&
          (item[1] === "plural" || item[1] === "select" || item[1] === "selectordinal") &&
          item[2] !== null &&
          typeof item[2] === "object" &&
          !Array.isArray(item[2])
        ) {
          const branches = item[2] as Record<string, unknown>;
          let branchesChanged = false;
          const nextBranches: Record<string, unknown> = {};
          for (const [branchKey, branchValue] of Object.entries(branches)) {
            const nextValue = rebrandCatalogValue(branchValue, transform);
            if (nextValue !== branchValue) branchesChanged = true;
            nextBranches[branchKey] = nextValue;
          }
          if (branchesChanged) {
            changed = true;
            return [item[0], item[1], nextBranches, ...item.slice(3)];
          }
        }
        // Keep MESSAGE_TREE variable tuples such as `["host"]` untouched.
        return item;
      }
      if (item !== null && typeof item === "object") {
        const next = rebrandCatalogValue(item, transform);
        if (next !== item) changed = true;
        return next;
      }
      return item;
    });
    return changed ? mapped : node;
  }
  if (node !== null && typeof node === "object") {
    const record = node as Record<string, unknown>;
    if (typeof record.v === "string") return node;
    let changed = false;
    let nextC = record.c;
    if ("c" in record && record.c !== undefined) {
      nextC = rebrandCatalogValue(record.c, transform);
      if (nextC !== record.c) changed = true;
    }
    let nextD = record.d;
    if (
      "d" in record &&
      record.d !== null &&
      typeof record.d === "object" &&
      !Array.isArray(record.d)
    ) {
      const gt = record.d as Record<string, unknown>;
      if (gt.b !== null && typeof gt.b === "object" && !Array.isArray(gt.b)) {
        const branches = gt.b as Record<string, unknown>;
        let branchesChanged = false;
        const nextBranches: Record<string, unknown> = {};
        for (const [branchKey, branchValue] of Object.entries(branches)) {
          const nextValue = rebrandCatalogValue(branchValue, transform);
          if (nextValue !== branchValue) branchesChanged = true;
          nextBranches[branchKey] = nextValue;
        }
        if (branchesChanged) {
          changed = true;
          nextD = { ...gt, b: nextBranches };
        }
      }
    }
    return changed
      ? {
          ...record,
          ...("c" in record ? { c: nextC } : {}),
          ...("d" in record ? { d: nextD } : {}),
        }
      : node;
  }
  return node;
}

/**
 * Rewrites a translation a sentence at a time, each value in it shown to `transform` as `{h0}`: a
 * word's gender or case can follow from one on the other side of a name.
 */
function rebrandCatalogSentence(node: unknown, transform: (text: string) => string): unknown {
  const branches = (record: object) =>
    Object.fromEntries(
      Object.entries(record).map(([key, value]) => [key, rebrandCatalogSentence(value, transform)]),
    );
  const hole = (item: unknown): unknown => {
    if (Array.isArray(item)) {
      const [name, kind, options, ...rest] = item as unknown[];
      return typeof kind === "string" && typeof options === "object" && options !== null
        ? [name, kind, branches(options), ...rest]
        : item;
    }
    if (typeof item !== "object" || item === null || "v" in item) return item;
    const { c, d } = item as { c?: unknown; d?: { b?: object } };
    return {
      ...item,
      ...(c === undefined ? null : { c: rebrandCatalogSentence(c, transform) }),
      ...(d?.b ? { d: { ...d, b: branches(d.b) } } : null),
    };
  };
  if (typeof node === "string") return transform(node);
  if (!Array.isArray(node)) return hole(node);
  const parts = node.map((item) => (typeof item === "string" ? item : hole(item)));
  const sentence = parts.map((part, index) => (typeof part === "string" ? part : `{h${index}}`));
  return transform(sentence.join(""))
    .split(/\{h(\d+)\}/)
    .map((piece, index) => (index % 2 === 1 ? parts[Number(piece)] : piece))
    .filter((piece) => piece !== "");
}

export function rebrandTranslationCatalog(code: string, filePath: string): string {
  if (!code.trimStart().startsWith("{")) return rebrandCatalogText(code);
  let catalog: Record<string, unknown>;
  try {
    catalog = JSON.parse(code) as Record<string, unknown>;
  } catch {
    return rebrandCatalogText(code);
  }
  let changed = false;
  for (const [key, value] of Object.entries(catalog)) {
    const rebranded = rebrandCatalogValue(value, rebrandCatalogText);
    if (rebranded !== value) {
      catalog[key] = rebranded;
      changed = true;
    }
  }
  const { aliases, hiddenKeys } = getCatalogKeyAliases(NodePath.dirname(filePath));
  const locale = NodePath.basename(filePath, ".json");
  const upstream = { ...catalog };
  for (const { oldKey, newKey, terms } of aliases) {
    if (!Object.hasOwn(upstream, oldKey)) continue;
    // Upstream's own "Archive thread" now reads Hide, so "Settle thread" takes over its key.
    const takesOver = hiddenKeys.has(newKey) && !hiddenKeys.has(oldKey);
    if (Object.hasOwn(catalog, newKey) && !takesOver) continue;
    const { automation, machine } = terms;
    let value = upstream[oldKey];
    if (automation) {
      value = rebrandCatalogValue(value, (text) =>
        translateAutomationTerms(locale, text, automation),
      );
    }
    if (machine) {
      value = rebrandCatalogSentence(value, (text) => translateMachineTerms(locale, text, machine));
    }
    catalog[newKey] = value;
    changed = true;
  }
  return changed ? JSON.stringify(catalog) : code;
}

function rebrandClientSpecialCases(code: string, filePath: string): string {
  let next = code;
  if (/\/themePalettes\.ts$/.test(filePath)) {
    // Keep id "t3-chat" for stored theme compatibility; rebrand the displayed palette name.
    next = next.replace('label: "T3 Chat"', 'label: "Rose"');
  }
  if (/\/ThreadDetailsMachineLoad\.tsx$/.test(filePath)) {
    next = next.replace(
      '<span className="shrink-0 text-3xs text-muted-foreground">T3</span>',
      '<span className="shrink-0 text-3xs text-muted-foreground">Matter</span>',
    );
  }
  if (/\/SettingsFontPreviews\.tsx$/.test(filePath)) {
    next = next.replace("\\x1b[1;36mt3code\\x1b[0m", "\\x1b[1;36mmatter\\x1b[0m");
  }
  if (/\/threadRowPreviewThreads\.ts$/.test(filePath)) {
    next = next
      .replace(
        'project("preview-project-app", "t3code", "T3", "blue")',
        'project("preview-project-app", "matter", "M", "blue")',
      )
      .replaceAll("pingdotgg/t3code", "current/matter");
  }
  if (/\/SettingsThreadRowsRouteScreen\.tsx$/.test(filePath)) {
    next = next
      .replace('title: "t3code"', 'title: "matter"')
      .replace(
        'projectIcon: { kind: "monogram", text: "T3", color: "blue" }',
        'projectIcon: { kind: "monogram", text: "M", color: "blue" }',
      );
  }
  if (/\/AppearancePreviews\.tsx$/.test(filePath)) {
    next = next.replace(">t3code </Text>", ">matter </Text>");
  }
  if (/\/subscriptionUsageSnapshot\.ts$/.test(filePath)) {
    next = next.replace(/app:\s*"T3"/g, 'app: "Matter"');
  }
  return next;
}

export function rebrandSource(code: string, filePath: string): string {
  if (TRANSLATION_CATALOG_FILE.test(filePath)) {
    return rebrandTranslationCatalog(code, filePath);
  }
  // errors/transport.ts matches raw WebSocket error messages from upstream servers.
  const skipServerName = /\/errors\/transport\.ts$/.test(filePath);
  const specialized = rebrandClientSpecialCases(code, filePath);
  const branded = rebrandCopy(specialized, { skipServerName });
  return /\.(ts|tsx)$/.test(filePath) ? rebrandTerminologyInSource(branded, filePath) : branded;
}

export function matterRebrandPlugin(): Plugin {
  return {
    name: "matter:rebrand",
    enforce: "pre",
    // GT's compiler hashes message templates in an order: "pre" transform, which runs before
    // every unordered one; ordered and enforced pre, this runs first.
    transform: {
      order: "pre",
      handler(code, id) {
        // Tests assert upstream's English copy.
        if (process.env.VITEST) return null;
        const path = id.split("?")[0] ?? id;
        if (path.includes("/node_modules/") || !CLIENT_SOURCE.test(path)) return null;
        if (!/\.(ts|tsx|json)$/.test(path)) return null;
        const next = rebrandSource(code, path);
        return next === code ? null : { code: next, map: null };
      },
    },
    transformIndexHtml: {
      order: "post",
      handler: (html) => rebrandCopy(html),
    },
  };
}

// Legacy profile directory lookups that must keep matching upstream folder names.
const DESKTOP_REBRAND_SKIP_FILE = /\/(DesktopLegacyLocalStorage|DesktopUserData)\.ts$/;
const CLI_SHIM_MARKER_LITERAL =
  'export const MARKER = "Written by T3 Code: runs the desktop app\'s bundled t3 CLI.";';
const CLI_SHIM_MARKER_PLACEHOLDER = "__MATTER_PRESERVE_CLI_SHIM_MARKER__";

// Rewrites user-facing copy across the desktop main process and i18n catalogs while keeping
// legacy profile directory names and the CLI shim ownership marker intact.
export function matterDesktopCopyPlugin() {
  return {
    name: "matter:rebrand-desktop-copy",
    transform(code: string, id: string) {
      if (process.env.VITEST) return null;
      const path = id.split("?")[0] ?? id;
      if (/\/apps\/desktop\/src\/i18n\/translations\/[^/]+\.json$/.test(path)) {
        const next = /\/en\.json$/.test(path)
          ? rebrandCopy(code)
          : rebrandTranslationCatalog(code, path);
        return next === code ? null : { code: next, map: null };
      }
      if (!/\/apps\/desktop\/src\/.*\.(?:ts|html)$/.test(path)) return null;
      if (DESKTOP_REBRAND_SKIP_FILE.test(path)) return null;

      let working = code;
      const preserveShimMarker =
        /\/DesktopCliShim\.ts$/.test(path) && working.includes(CLI_SHIM_MARKER_LITERAL);
      if (preserveShimMarker) {
        working = working.replace(CLI_SHIM_MARKER_LITERAL, CLI_SHIM_MARKER_PLACEHOLDER);
      }

      const templated =
        working.includes("`") && /\bmsg\b/.test(working)
          ? rewriteMessageTemplates(working, path, (text, message) =>
              rebrandTerminologyText(rebrandCopy(text), {
                skipArchiveToHide:
                  message.projectContext || PROJECT_ARCHIVE_PHRASE.test(message.text),
              }),
            )
          : working;
      let next = rebrandCopy(
        templated.replace(/\bmsg\(\s*"(?:[^"\\]|\\.)*"/g, (match) => rebrandSource(match, path)),
      );
      if (preserveShimMarker) {
        next = next.replace(CLI_SHIM_MARKER_PLACEHOLDER, CLI_SHIM_MARKER_LITERAL);
      }
      return next === code ? null : { code: next, map: null };
    },
  };
}

const SERVER_REBRAND_SOURCE = /\/(apps\/server\/src|packages\/[^/]+\/src)\/.*\.ts$/;

/** Rewrites user-facing copy in server, provider, and contracts bundles at pack time. */
export function rebrandServerSource(code: string, filePath: string): string {
  let working = code;
  if (/\/codexAuthCallback\.raw\.html$/.test(filePath)) {
    working = working.replace(
      '<div class="brand"><strong>T3</strong> Code</div>',
      '<div class="brand"><strong>Matter</strong></div>',
    );
  }
  if (/\/policyTemplates\.ts$/.test(filePath)) {
    working = working.replace(
      'label: "Remote: phones, other computers, app.t3.codes"',
      'label: "Remote: phones, other computers, web app"',
    );
  }
  if (/\/TriageService\.ts$/.test(filePath)) {
    working = working.replace('"(app.t3.codes)"', '"(hosted web app)"');
  }
  // What people know the "relay client" as: the download asks for it by this name.
  if (
    /\/(?:relayClient|connect|connectRequest|ConnectReachability|ManagedEndpointRuntime)\.ts$/.test(
      filePath,
    )
  ) {
    working = working
      .replace("Relay client ready · cloudflared ", "cloudflared ready · ")
      .replace(/\b(?:[Tt]he )?(?:T3 (?:Connect )?)?[Rr]elay client\b/g, "cloudflared");
  }
  if (/\/t3ProjectFile\.ts$/.test(filePath)) {
    working = working.replace(" See https://t3.codes for documentation.", "");
  }
  // The approval button's label comes from the server; clients say it in the same words.
  if (/\/(?:ClaudeAdapter|CodexMcpElicitation)\.ts$/.test(filePath)) {
    working = working.replace('"Always allow this session"', '"Always allow in this chat"');
  }
  return rebrandCopy(working);
}

export function matterServerCopyPlugin() {
  return {
    name: "matter:rebrand-server-copy",
    transform(code: string, id: string) {
      if (process.env.VITEST) return null;
      const path = id.split("?")[0] ?? id;
      if (path.includes("/node_modules/") || /\.test\.ts$/.test(path)) return null;
      if (!SERVER_REBRAND_SOURCE.test(path)) return null;
      const next = rebrandServerSource(code, path);
      return next === code ? null : { code: next, map: null };
    },
  };
}
