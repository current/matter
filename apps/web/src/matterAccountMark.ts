import * as Schema from "effect/Schema";
import { msg, type Msg } from "gt-react";
import type { ProviderDriverKind } from "@t3tools/contracts/providerInstance";
import { normalizeProviderAccentColor } from "@t3tools/client-runtime/state/provider-instance-display";

import { useLocalStorage } from "./hooks/useLocalStorage";

/** Matter: per device, how the model picker tells apart accounts of one provider. */
const MATTER_ACCOUNT_MARK_STORAGE_KEY = "mattr:account-mark:v1";

export const MatterAccountMark = Schema.Literals(["dot", "color"]);
export type MatterAccountMark = typeof MatterAccountMark.Type;

export const DEFAULT_MATTER_ACCOUNT_MARK: MatterAccountMark = "dot";

export const MATTER_ACCOUNT_MARKS: ReadonlyArray<{
  readonly id: MatterAccountMark;
  readonly name: string | Msg;
  readonly caption: string | Msg;
}> = [
  {
    id: "dot",
    name: msg({ context: "Account mark style" })`Dot`,
    caption: msg`Your main account shows the plain logo; other accounts add a small colored dot.`,
  },
  {
    id: "color",
    name: msg({ context: "Account mark style" })`Color`,
    caption: msg`Each account's logo takes its own color.`,
  },
];

export function useMatterAccountMarkSetting() {
  return useLocalStorage(
    MATTER_ACCOUNT_MARK_STORAGE_KEY,
    DEFAULT_MATTER_ACCOUNT_MARK,
    MatterAccountMark,
  );
}

/** Colors for extra accounts without an accent of their own, in the order they are listed: hues
    that name no state come first. */
const EXTRA_ACCOUNT_COLORS = ["#a35cf0", "#e0507a", "#2fb47c", "#e0a030", "#4f8ff7"] as const;

interface AccountEntry {
  readonly instanceId: string;
  readonly driverKind: ProviderDriverKind;
  readonly accentColor?: string | undefined;
  readonly isDefault: boolean;
}

/**
 * The account's own accent, else for an extra account a color picked by its place among the
 * driver's extra accounts, so two accounts of one provider never share one. Null for a main
 * account without an accent: it keeps the provider's logo color.
 */
export function matterAccountColor(
  entry: AccountEntry,
  entries: Iterable<AccountEntry>,
): string | null {
  const accent = normalizeProviderAccentColor(entry.accentColor);
  if (accent) return accent;
  if (entry.isDefault) return null;
  let index = 0;
  for (const candidate of entries) {
    if (candidate.driverKind !== entry.driverKind || candidate.isDefault) continue;
    if (candidate.instanceId === entry.instanceId) break;
    index += 1;
  }
  return EXTRA_ACCOUNT_COLORS[index % EXTRA_ACCOUNT_COLORS.length]!;
}
