// @effect-diagnostics nodeBuiltinImport:off -- Token hashes use node:crypto, like the store.
import * as NodeCrypto from "node:crypto";
import {
  CANVAS_MAX_TOKENS,
  type CanvasSetTokensInput,
  type CanvasToken,
  type CanvasWork,
  type DesignFrame,
} from "@t3tools/contracts";
import {
  designTokenCycles,
  designVariableReferences,
  inferDesignTokenKind,
} from "@t3tools/shared/matterDesign/designCanvasTokens";

import { DESIGN_HOVER_STYLE_ATTRIBUTES } from "@t3tools/shared/matterDesign/designCanvasMotion";
import { parseDeclarations, sanitizeDeclarationValue } from "./designCanvasInline.ts";

/** A short fingerprint of a work's tokens and theme, so agents notice changes made elsewhere. */
export function canvasTokensHash(work: Pick<CanvasWork, "tokens" | "tokenTheme">): string {
  return NodeCrypto.createHash("sha256")
    .update(JSON.stringify([work.tokens ?? [], work.tokenTheme ?? "light"]))
    .digest("hex")
    .slice(0, 12);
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
    for (const name of STYLE_ATTRIBUTES)
      if (attributes[name] !== undefined) attributes[name] = rename(attributes[name]);
    return { ...node, attributes };
  });
  const keyframes = frame.keyframes?.map((rule) => ({
    ...rule,
    steps: rule.steps.map((step) => ({ ...step, style: rename(step.style) })),
  }));
  if (!changed) return frame;
  return {
    ...frame,
    ...(style === undefined ? {} : { style }),
    ...(keyframes === undefined ? {} : { keyframes }),
    layers: { ...frame.layers, nodes },
    revision: frame.revision + 1,
  };
}

/** Applies one token batch, all or nothing. */
export function applyCanvasTokenOperations(
  work: CanvasWork,
  input: Pick<CanvasSetTokensInput, "operations" | "theme">,
): CanvasWork {
  const tokens = new Map((work.tokens ?? []).map((token) => [token.name, token]));
  let pages = work.pages;
  for (const operation of input.operations) {
    const current = tokens.get(operation.name);
    if (operation.type === "delete") {
      tokens.delete(operation.name);
      continue;
    }
    if (operation.type === "rename") {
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
      for (const [name, token] of entries) {
        const value = renameVariableReferences(token.value, operation.name, operation.to);
        const dark =
          token.dark === undefined
            ? undefined
            : renameVariableReferences(token.dark, operation.name, operation.to);
        tokens.set(name, { ...token, value, ...(dark === undefined ? {} : { dark }) });
      }
      pages = pages.map((page) => ({
        ...page,
        frames: page.frames.map((frame) => renameInFrame(frame, operation.name, operation.to)),
      }));
      continue;
    }
    if (!current && operation.value === undefined)
      throw new Error(`${operation.name} is a new token: give it a value.`);
    const value =
      operation.value === undefined
        ? current!.value
        : sanitizeCanvasTokenValue(operation.name, operation.value);
    const dark =
      operation.dark === null
        ? undefined
        : operation.dark === undefined
          ? current?.dark
          : sanitizeCanvasTokenValue(operation.name, operation.dark);
    const description =
      operation.description === null
        ? undefined
        : ((operation.description?.trim() || undefined) ?? current?.description);
    tokens.set(operation.name, {
      name: operation.name,
      kind: operation.kind ?? current?.kind ?? inferDesignTokenKind(operation.name, value),
      value,
      ...(dark === undefined ? {} : { dark }),
      ...(description === undefined ? {} : { description }),
    });
  }
  if (tokens.size > CANVAS_MAX_TOKENS)
    throw new Error(`A work holds at most ${CANVAS_MAX_TOKENS} tokens.`);
  const list = [...tokens.values()];
  for (const token of list)
    for (const reference of [
      ...designVariableReferences(token.value),
      ...designVariableReferences(token.dark ?? ""),
    ])
      if (!tokens.has(reference))
        throw new Error(`${token.name} aliases ${reference}, which is not a token.`);
  const cycles = designTokenCycles(list);
  if (cycles.length > 0)
    throw new Error(`These tokens alias each other in a loop: ${cycles.join(", ")}.`);
  const { tokens: _tokens, tokenTheme: _theme, ...rest } = work;
  const theme = input.theme ?? work.tokenTheme;
  return {
    ...rest,
    pages,
    ...(list.length > 0 ? { tokens: list } : {}),
    ...(theme === "dark" ? { tokenTheme: "dark" as const } : {}),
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
  for (const node of frame.layers.nodes) if (node.type === "element") scan(node.attributes.style);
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
      node.type === "element" ? [[node.id, node.attributes.style ?? ""] as const] : [],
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
  const nodes = frame.layers.nodes.map((node) => {
    if (node.type !== "element" || node.attributes.style === undefined) return node;
    if (before.get(node.id) === node.attributes.style) return node;
    const next = check(node.attributes.style, `on layer ${node.id}`);
    if (next === node.attributes.style) return node;
    const { style: _style, ...attributes } = node.attributes;
    return { ...node, attributes: next ? { ...attributes, style: next } : attributes };
  });
  if (dropped.length === 0) return { frame, dropped };
  const { style: _style, ...rest } = frame;
  return {
    frame: {
      ...rest,
      ...(style ? { style } : {}),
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
