// oxlint-disable effecttsgo/node-builtin-import, effecttsgo/global-date -- Token hashes use node:crypto and link times a plain ISO string, like the store.
import * as NodeCrypto from "node:crypto";
import {
  CANVAS_MAX_TOKEN_LIBRARIES,
  CANVAS_MAX_TOKEN_MODES,
  CANVAS_MAX_TOKENS,
  type CanvasSetTokensInput,
  type CanvasToken,
  type CanvasTokenLibrary,
  type CanvasTokenMode,
  type CanvasWork,
} from "@t3tools/contracts/matterDesign/canvasLibrary";
import type { DesignFrame } from "@t3tools/contracts/matterDesign/designCanvas";
import {
  designTokenCycles,
  designTokenModes,
  designTokenValues,
  designVariableReferences,
  designWorkTokens,
  inferDesignTokenKind,
} from "@t3tools/shared/matterDesign/designCanvasTokens";

import { DESIGN_HOVER_STYLE_ATTRIBUTES } from "@t3tools/shared/matterDesign/designCanvasMotion";
import { designBreakpointWidthOfAttribute } from "@t3tools/shared/matterDesign/designCanvasBreakpoints";
import { parseDeclarations, sanitizeDeclarationValue } from "./designCanvasInline.ts";

const shortHash = (value: unknown) =>
  NodeCrypto.createHash("sha256").update(JSON.stringify(value)).digest("hex").slice(0, 12);

/** A short fingerprint of a work's tokens, modes and libraries, so agents notice changes. */
export function canvasTokensHash(
  work: Pick<CanvasWork, "tokens" | "tokenModes" | "tokenTheme" | "tokenLibraries">,
): string {
  return shortHash([
    work.tokens ?? [],
    designTokenModes(work),
    work.tokenTheme ?? null,
    (work.tokenLibraries ?? []).map((library) => [library.workId, library.hash]),
  ]);
}

/**
 * What a work offers as a library, and its version: every token it renders with (its own
 * libraries' included, so aliases into them still resolve) and its modes. Null without tokens.
 */
export function canvasTokenLibrarySource(
  work: Pick<CanvasWork, "tokens" | "tokenModes" | "tokenLibraries">,
): { tokens: CanvasToken[]; modes: readonly CanvasTokenMode[]; hash: string } | null {
  const tokens = designWorkTokens(work);
  if (tokens.length === 0) return null;
  const modes = designTokenModes(work);
  return { tokens, modes, hash: shortHash([tokens, modes]) };
}

/**
 * A token value as it is stored: one declaration value, sanitized like a layer style (rem
 * becomes px, external resources are refused).
 */
export function sanitizeCanvasTokenValue(name: string, value: string): string {
  const text = value.trim();
  if (/[;{}<>]|!important/i.test(text))
    throw new Error(`${name} must be one CSS value, without ; braces or !important.`);
  const parsed = parseDeclarations(`${name}:${text}`);
  if (parsed.length !== 1 || parsed[0]!.prop !== name)
    throw new Error(`${name} must be one CSS value.`);
  const safe = sanitizeDeclarationValue(name, parsed[0]!.value);
  if ("reason" in safe) throw new Error(`${name}: ${safe.reason}.`);
  if (!safe.value.trim()) throw new Error(`${name} needs a value.`);
  return safe.value;
}

/** Layer attributes that hold declarations a token rename reaches. */
const STYLE_ATTRIBUTES = ["style", ...DESIGN_HOVER_STYLE_ATTRIBUTES];
const isStyleAttribute = (name: string) =>
  STYLE_ATTRIBUTES.includes(name) || designBreakpointWidthOfAttribute(name) !== null;
/** `style` and breakpoint overrides: the declarations the agent `var()` rule checks. */
const isCheckedStyleAttribute = (name: string) =>
  name === "style" || designBreakpointWidthOfAttribute(name) !== null;

const escapeName = (name: string) => name.replace(/[-]/g, "\\-");

/** `var(--from…)` written as `var(--to…)`. */
function renameVariableReferences(value: string, from: string, to: string): string {
  return value.replace(new RegExp(`var\\(\\s*${escapeName(from)}(?=\\s*[,)])`, "g"), `var(${to}`);
}

function renameInFrame(frame: DesignFrame, from: string, to: string): DesignFrame {
  let changed = false;
  const rename = (value: string) => {
    const next = renameVariableReferences(value, from, to);
    if (next !== value) changed = true;
    return next;
  };
  const style = frame.style === undefined ? undefined : rename(frame.style);
  const nodes = frame.layers.nodes.map((node) => {
    if (node.type !== "element") return node;
    const attributes = { ...node.attributes };
    for (const name of Object.keys(attributes))
      if (isStyleAttribute(name)) attributes[name] = rename(attributes[name]!);
    return { ...node, attributes };
  });
  const breakpoints = frame.breakpoints?.map((breakpoint) =>
    breakpoint.style === undefined
      ? breakpoint
      : { ...breakpoint, style: rename(breakpoint.style) },
  );
  const keyframes = frame.keyframes?.map((rule) => ({
    ...rule,
    steps: rule.steps.map((step) => ({ ...step, style: rename(step.style) })),
  }));
  if (!changed) return frame;
  return {
    ...frame,
    ...(style === undefined ? {} : { style }),
    ...(keyframes === undefined ? {} : { keyframes }),
    ...(breakpoints === undefined ? {} : { breakpoints }),
    layers: { ...frame.layers, nodes },
    revision: frame.revision + 1,
  };
}

type TokenBatch = Pick<CanvasSetTokensInput, "operations" | "theme" | "frameModes">;

/** Applies one token batch, all or nothing. `sources` holds the works library operations name. */
export function applyCanvasTokenOperations(
  work: CanvasWork,
  input: TokenBatch,
  sources: ReadonlyMap<string, CanvasWork> = new Map(),
  now: () => string = () => new Date().toISOString(),
): CanvasWork {
  const tokens = new Map((work.tokens ?? []).map((token) => [token.name, token]));
  let modes = [...designTokenModes(work)];
  const libraries = new Map((work.tokenLibraries ?? []).map((item) => [item.workId, item]));
  let pages = work.pages;
  let theme = work.tokenTheme;
  const requireMode = (mode: string) => {
    if (!modes.some((item) => item.id === mode))
      throw new Error(`No token mode ${mode}; add it with add_mode first.`);
  };
  const mapTokens = (change: (token: CanvasToken) => CanvasToken) => {
    for (const [name, token] of tokens) tokens.set(name, change(token));
  };
  const withModes = (token: CanvasToken, values: Record<string, string>): CanvasToken => {
    const { modes: _modes, ...rest } = token;
    return Object.keys(values).length > 0 ? { ...rest, modes: values } : rest;
  };
  const snapshot = (workId: string): CanvasTokenLibrary => {
    if (workId === work.id) throw new Error("A work can't link its own tokens.");
    const source = sources.get(workId);
    if (!source) throw new Error(`No work ${workId} to link tokens from.`);
    if (source.tokenLibraries?.some((item) => item.workId === work.id))
      throw new Error(`${source.title} already links this work's tokens; link one way only.`);
    const offered = canvasTokenLibrarySource(source);
    if (!offered) throw new Error(`${source.title} has no tokens to link.`);
    // The library's modes join this work's, so the editor can switch to them.
    for (const mode of offered.modes)
      if (!modes.some((item) => item.id === mode.id)) modes.push(mode);
    return {
      workId,
      title: source.title,
      hash: offered.hash,
      linkedAt: now(),
      modes: [...offered.modes],
      tokens: offered.tokens,
    };
  };
  for (const operation of input.operations) {
    switch (operation.type) {
      case "add_mode": {
        if (modes.some((item) => item.id === operation.mode))
          throw new Error(`${operation.mode} is already a token mode.`);
        modes.push({ id: operation.mode, name: operation.label ?? modeLabel(operation.mode) });
        continue;
      }
      case "rename_mode": {
        requireMode(operation.mode);
        modes = modes.map((item) =>
          item.id === operation.mode ? { ...item, name: operation.label } : item,
        );
        continue;
      }
      case "delete_mode": {
        requireMode(operation.mode);
        if (modes[0]!.id === operation.mode)
          throw new Error(`${operation.mode} is the default mode: make another the default first.`);
        modes = modes.filter((item) => item.id !== operation.mode);
        mapTokens((token) => {
          if (token.modes?.[operation.mode] === undefined) return token;
          const { [operation.mode]: _gone, ...rest } = token.modes;
          return withModes(token, rest);
        });
        if (theme === operation.mode) theme = undefined;
        pages = pages.map((page) => clearMode(page, operation.mode));
        continue;
      }
      case "default_mode": {
        requireMode(operation.mode);
        const previous = modes[0]!.id;
        if (previous === operation.mode) continue;
        // Every mode keeps its look: the new default's values become `value`, the old default's
        // move into its own mode wherever they differ.
        mapTokens((token) => {
          const value = token.modes?.[operation.mode] ?? token.value;
          const { [operation.mode]: _promoted, ...rest } = token.modes ?? {};
          return withModes(
            { ...token, value },
            token.value === value ? rest : { ...rest, [previous]: token.value },
          );
        });
        modes = [
          modes.find((item) => item.id === operation.mode)!,
          ...modes.filter((item) => item.id !== operation.mode),
        ];
        continue;
      }
      case "link_library":
      case "update_library": {
        if (operation.type === "update_library" && !libraries.has(operation.workId))
          throw new Error(`No linked library ${operation.workId}; link it first.`);
        libraries.set(operation.workId, snapshot(operation.workId));
        continue;
      }
      case "unlink_library": {
        if (!libraries.delete(operation.workId))
          throw new Error(`No linked library ${operation.workId}.`);
        continue;
      }
      case "delete": {
        tokens.delete(operation.name);
        continue;
      }
      case "rename": {
        const current = tokens.get(operation.name);
        if (!current) throw new Error(`No token named ${operation.name}.`);
        if (operation.to === operation.name) continue;
        if (tokens.has(operation.to)) throw new Error(`${operation.to} is already a token.`);
        // Map order is the token order: the renamed token keeps its place.
        const entries = [...tokens.values()].map((token): [string, CanvasToken] =>
          token.name === operation.name
            ? [operation.to, { ...token, name: operation.to }]
            : [token.name, token],
        );
        tokens.clear();
        const rename = (value: string) =>
          renameVariableReferences(value, operation.name, operation.to);
        for (const [name, token] of entries)
          tokens.set(
            name,
            withModes(
              { ...token, value: rename(token.value) },
              Object.fromEntries(
                Object.entries(token.modes ?? {}).map(([mode, value]) => [mode, rename(value)]),
              ),
            ),
          );
        pages = pages.map((page) => ({
          ...page,
          frames: page.frames.map((frame) => renameInFrame(frame, operation.name, operation.to)),
        }));
        continue;
      }
      case "set": {
        const current = tokens.get(operation.name);
        if (!current && operation.value === undefined)
          throw new Error(`${operation.name} is a new token: give it a value.`);
        const value =
          operation.value === undefined
            ? current!.value
            : sanitizeCanvasTokenValue(operation.name, operation.value);
        const changes: Record<string, string | null> = {
          ...(operation.dark === undefined ? {} : { dark: operation.dark }),
          ...operation.modes,
        };
        const values: Record<string, string> = { ...current?.modes };
        for (const [mode, next] of Object.entries(changes)) {
          if (next === null) {
            delete values[mode];
            continue;
          }
          requireMode(mode);
          if (mode === modes[0]!.id)
            throw new Error(`${mode} is the default mode: set ${operation.name}'s value instead.`);
          values[mode] = sanitizeCanvasTokenValue(operation.name, next);
        }
        const description =
          operation.description === null
            ? undefined
            : ((operation.description?.trim() || undefined) ?? current?.description);
        tokens.set(
          operation.name,
          withModes(
            {
              name: operation.name,
              kind: operation.kind ?? current?.kind ?? inferDesignTokenKind(operation.name, value),
              value,
              ...(description === undefined ? {} : { description }),
            },
            values,
          ),
        );
        continue;
      }
    }
  }
  if (input.theme !== undefined) {
    requireMode(input.theme);
    theme = input.theme;
  }
  for (const change of input.frameModes ?? []) {
    if (change.mode !== null) requireMode(change.mode);
    let found = false;
    pages = pages.map((page) => {
      if (!page.frames.some((frame) => frame.id === change.frameId)) return page;
      found = true;
      return {
        ...page,
        frames: page.frames.map((frame) =>
          frame.id === change.frameId ? withFrameMode(frame, change.mode) : frame,
        ),
      };
    });
    if (!found) throw new Error(`No frame ${change.frameId} in this work.`);
  }
  if (tokens.size > CANVAS_MAX_TOKENS)
    throw new Error(`A work holds at most ${CANVAS_MAX_TOKENS} tokens.`);
  if (modes.length > CANVAS_MAX_TOKEN_MODES)
    throw new Error(`A work has at most ${CANVAS_MAX_TOKEN_MODES} token modes.`);
  if (libraries.size > CANVAS_MAX_TOKEN_LIBRARIES)
    throw new Error(`A work links at most ${CANVAS_MAX_TOKEN_LIBRARIES} token libraries.`);
  const list = [...tokens.values()];
  const effective = designWorkTokens({ tokens: list, tokenLibraries: [...libraries.values()] });
  const known = new Set(effective.map((token) => token.name));
  for (const token of list)
    for (const reference of designTokenValues(token).flatMap(designVariableReferences))
      if (!known.has(reference))
        throw new Error(`${token.name} aliases ${reference}, which is not a token.`);
  const cycles = designTokenCycles(effective);
  if (cycles.length > 0)
    throw new Error(`These tokens alias each other in a loop: ${cycles.join(", ")}.`);
  const {
    tokens: _tokens,
    tokenTheme: _theme,
    tokenModes: _modes,
    tokenLibraries: _libraries,
    ...rest
  } = work;
  // A work still on the two default modes stores none, as before modes existed.
  const defaultModes =
    modes.length === 2 &&
    modes.every(
      (mode, index) =>
        mode.id === CANVAS_DEFAULT_MODES[index]!.id &&
        mode.name === CANVAS_DEFAULT_MODES[index]!.name,
    );
  return {
    ...rest,
    pages,
    ...(list.length > 0 ? { tokens: list } : {}),
    ...(work.tokenModes !== undefined || !defaultModes ? { tokenModes: modes } : {}),
    ...(theme !== undefined && theme !== modes[0]!.id ? { tokenTheme: theme } : {}),
    ...(libraries.size > 0 ? { tokenLibraries: [...libraries.values()] } : {}),
  };
}

const CANVAS_DEFAULT_MODES = designTokenModes({});

/** `high-contrast` as "High contrast". */
const modeLabel = (id: string) => {
  const words = id.replace(/-+/g, " ").trim();
  return words.charAt(0).toUpperCase() + words.slice(1);
};

function withFrameMode(frame: DesignFrame, mode: string | null): DesignFrame {
  if ((mode ?? undefined) === frame.tokenMode) return frame;
  const { tokenMode: _mode, ...rest } = frame;
  const next = { ...rest, revision: frame.revision + 1 };
  return mode === null ? next : { ...next, tokenMode: mode };
}

/** A page with a deleted mode cleared from it and its frames. */
function clearMode(page: CanvasWork["pages"][number], mode: string): CanvasWork["pages"][number] {
  const { tokenMode, ...rest } = page;
  return {
    ...(tokenMode === mode ? rest : page),
    frames: page.frames.map((frame) =>
      frame.tokenMode === mode ? withFrameMode(frame, null) : frame,
    ),
  };
}

const DECLARED = /(--[a-zA-Z_][a-zA-Z0-9_-]*)["']?\s*:/g;

/** Custom property names a frame declares anywhere (its style or a layer's), plus the tokens. */
function declaredVariables(frame: DesignFrame, tokens: readonly CanvasToken[] | undefined) {
  const names = new Set((tokens ?? []).map((token) => token.name));
  const scan = (source: string | undefined) => {
    for (const match of (source ?? "").matchAll(DECLARED)) names.add(match[1]!);
  };
  scan(frame.style);
  for (const breakpoint of frame.breakpoints ?? []) scan(breakpoint.style);
  for (const node of frame.layers.nodes)
    if (node.type === "element")
      for (const [name, value] of Object.entries(node.attributes))
        if (isCheckedStyleAttribute(name)) scan(value);
  return names;
}

/**
 * The agent rule for `var()`: a declaration an agent writes may only read a work token or a
 * custom property the frame declares. Others are left out and reported, like any other
 * declaration the sanitizer drops. Only styles this write changed are checked.
 */
export function dropUndeclaredVariables(
  frame: DesignFrame,
  previous: DesignFrame | undefined,
  tokens: readonly CanvasToken[] | undefined,
): { frame: DesignFrame; dropped: string[] } {
  const known = declaredVariables(frame, tokens);
  const before = new Map(
    (previous?.layers.nodes ?? []).flatMap((node) =>
      node.type === "element" ? [[node.id, node.attributes] as const] : [],
    ),
  );
  const dropped: string[] = [];
  const check = (style: string, where: string) => {
    let removed = false;
    const kept = parseDeclarations(style).filter((declaration) => {
      const unknown = designVariableReferences(declaration.value).find((name) => !known.has(name));
      if (unknown === undefined) return true;
      removed = true;
      dropped.push(
        `Dropped ${declaration.prop} ${where}: var(${unknown}) is not a token on this canvas; add it with design_set_tokens or write the value`,
      );
      return false;
    });
    return removed
      ? kept
          .map((item) => `${item.prop}:${item.value}${item.important ? " !important" : ""}`)
          .join(";")
      : style;
  };
  const style =
    frame.style !== undefined && frame.style !== previous?.style
      ? check(frame.style, "on the frame style")
      : frame.style;
  const breakpoints = frame.breakpoints?.map((breakpoint) => {
    const was = previous?.breakpoints?.find((item) => item.width === breakpoint.width)?.style;
    if (breakpoint.style === undefined || breakpoint.style === was) return breakpoint;
    const next = check(breakpoint.style, `on the frame style at ${breakpoint.width}px`);
    if (next === breakpoint.style) return breakpoint;
    const { style: _style, ...rest } = breakpoint;
    return next ? { ...rest, style: next } : rest;
  });
  const nodes = frame.layers.nodes.map((node) => {
    if (node.type !== "element") return node;
    let attributes: Record<string, string> | null = null;
    for (const [name, value] of Object.entries(node.attributes)) {
      if (!isCheckedStyleAttribute(name) || before.get(node.id)?.[name] === value) continue;
      const at = designBreakpointWidthOfAttribute(name);
      const next = check(value, `on layer ${node.id}${at === null ? "" : ` at ${at}px`}`);
      if (next === value) continue;
      attributes ??= { ...node.attributes };
      if (next) attributes[name] = next;
      else delete attributes[name];
    }
    return attributes ? { ...node, attributes } : node;
  });
  if (dropped.length === 0) return { frame, dropped };
  const { style: _style, breakpoints: _breakpoints, ...rest } = frame;
  return {
    frame: {
      ...rest,
      ...(style ? { style } : {}),
      ...(breakpoints ? { breakpoints } : {}),
      layers: { ...frame.layers, nodes },
      ...(frame.lastLayerEdit
        ? {
            lastLayerEdit: {
              ...frame.lastLayerEdit,
              dropped: [...(frame.lastLayerEdit.dropped ?? []), ...dropped].slice(0, 100),
            },
          }
        : {}),
    },
    dropped,
  };
}
