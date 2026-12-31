import {
  CANVAS_TOKEN_KINDS,
  type CanvasToken,
  type CanvasTokenKind,
  type CanvasTokenOperation,
  type CanvasWork,
} from "@t3tools/contracts/matterDesign/canvasLibrary";
import {
  designTokenValue,
  designTokenValues,
  designWorkTokens,
  resolveDesignToken,
} from "@t3tools/shared/matterDesign/designCanvasTokens";
import { useGT } from "gt-react";
import { matterErrorText } from "../../../addons/matterErrorText";

import { toastManager } from "../../ui/toast";
import { runCanvasWrite, useCanvasCache } from "../canvasWorkCache";
import type { InspectorTarget } from "./useInspectorModel";

const TOKEN_REFERENCE = /^var\(\s*(--[a-zA-Z_][a-zA-Z0-9_-]*)\s*\)$/;

/** `--name` when a value is exactly `var(--name)` (a bound token), else null. */
export function tokenReference(value: string): string | null {
  return TOKEN_REFERENCE.exec(value.trim())?.[1] ?? null;
}

export const tokenValueOf = (name: string) => `var(${name})`;

/**
 * The stored `var(--token)` of the first property that holds exactly one, else `fallback` (the
 * computed colour, which has the token already resolved).
 */
export function boundOr(
  target: InspectorTarget,
  properties: readonly string[],
  fallback: string,
): string {
  for (const property of properties) {
    const name = tokenReference(target.specified(property));
    if (name) return tokenValueOf(name);
  }
  return fallback;
}

/** A typed name as a custom property: `brand` becomes `--brand`. */
export const tokenNameOf = (text: string) => {
  const trimmed = text.trim();
  return trimmed.startsWith("--") ? trimmed : `--${trimmed}`;
};

/** The colour tokens the work renders with (libraries' included), resolved in its current mode. */
export function colorTokensOf(work: CanvasWork): { token: CanvasToken; resolved: string }[] {
  const tokens = designWorkTokens(work);
  return tokens
    .filter((token) => token.kind === "color")
    .map((token) => ({
      token,
      resolved: resolveDesignToken(tokens, token.name, work.tokenTheme) ?? token.value,
    }));
}

/** Tokens in kind order, each kind's tokens in the work's order. */
export function tokensByKind(
  tokens: readonly CanvasToken[],
): { kind: CanvasTokenKind; tokens: CanvasToken[] }[] {
  return CANVAS_TOKEN_KINDS.map((kind) => ({
    kind,
    tokens: tokens.filter((token) => token.kind === kind),
  })).filter((group) => group.tokens.length > 0);
}

/**
 * A token's value as a row shows it: a hex colour as the inspector's colour fields write it
 * (`#4f46e5` reads "4F46E5"); a font stack by its first family, unquoted
 * (`'Familjen Grotesk', sans-serif` reads "Familjen Grotesk"); anything else as stored.
 */
/** A colour value as the inspector shows hex everywhere ("4F46E5"); anything else unchanged. */
export function hexFieldText(value: string): string {
  const hex = /^#([0-9a-f]{3,8})$/i.exec(value.trim());
  return hex ? hex[1]!.toUpperCase() : value;
}

/** Typed colour text back to CSS: a bare hex ("4F46E5") gets its "#". */
export const hexFieldValue = (text: string): string =>
  /^[0-9a-f]{3,8}$/i.test(text.trim()) ? `#${text.trim().toLowerCase()}` : text.trim();

export function tokenDisplayValue(token: CanvasToken, mode: string): string {
  const value = designTokenValue(token, mode);
  if (token.kind === "color") return hexFieldText(value);
  if (token.kind !== "font-family") return value;
  const first = value
    .split(",")[0]
    ?.trim()
    .replace(/^(["'])(.*)\1$/, "$2");
  return first || value;
}

export const matchesTokenQuery = (token: CanvasToken, query: string) => {
  const needle = query.trim().toLowerCase();
  if (!needle) return true;
  return [token.name, ...designTokenValues(token), token.description ?? ""].some((text) =>
    text.toLowerCase().includes(needle),
  );
};

/** Token writes for one work, saved into the cache; a refused write shows the server's reason. */
export function useTokenActions(work: CanvasWork) {
  const gt = useGT();
  const cache = useCanvasCache();
  const report = (cause: unknown) => {
    toastManager.add({
      type: "error",
      title: gt`Could not save the tokens`,
      description: matterErrorText(cause),
    });
  };
  const apply = async (
    operations: readonly CanvasTokenOperation[],
    theme?: string,
  ): Promise<boolean> => {
    try {
      await runCanvasWrite(cache, work.id, () =>
        cache.api.setTokens({
          workId: work.id,
          operations: [...operations],
          ...(theme ? { theme } : {}),
        }),
      );
      return true;
    } catch (cause) {
      report(cause);
      return false;
    }
  };
  return {
    apply,
    setTheme: (mode: string) => apply([], mode),
    importFromProject: async () => {
      try {
        const { report: result } = await runCanvasWrite(
          cache,
          work.id,
          () => cache.api.importProjectTokens({ workId: work.id }),
          (saved) => saved.work,
        );
        toastManager.add({ type: result.found === 0 ? "info" : "success", title: result.message });
      } catch (cause) {
        toastManager.add({
          type: "error",
          title: gt`Could not import the project's tokens`,
          description: matterErrorText(cause),
        });
      }
    },
  };
}
