import { hashToolInput } from "@t3tools/provider-core/server/McpProviderSessions";
import * as Predicate from "effect/Predicate";
import { MatterBotGmailError } from "../gmail/gmailTypes.ts";

export const legacySelector = "link_id";
export function legacyAccountIds(props: Record<string, unknown>) {
  const field = props[legacySelector];
  if (!Predicate.isObject(field) || field.enum === undefined) return undefined;
  const ids = field.enum;
  if (!Array.isArray(ids) || !ids.every(Predicate.isString) || new Set(ids).size !== ids.length)
    throw new MatterBotGmailError({ reason: "sign_in" });
  return new Set(ids);
}
export function withLegacyAccount(args: Record<string, unknown>, id?: string) {
  return id === undefined ? args : { ...args, [legacySelector]: id };
}

type LegacyRow = { readonly source: string | null; readonly link_id: string | null };
export function legacyId(row: LegacyRow) {
  return row.link_id ?? undefined;
}
export function matchesLegacyAccount(row: LegacyRow, profile: { readonly linkId?: string }) {
  return legacyId(row) === profile.linkId;
}
export function legacyBinding(row: LegacyRow) {
  return hashToolInput({ source: row.source, account: legacyId(row) });
}
