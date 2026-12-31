import type { OrchestrationV2UserMessageInputIntent } from "@t3tools/contracts/orchestrationV2";

/**
 * What a steer's sender can truthfully be told. Only Claude reports reads: it holds a steer
 * `pending` until it starts on it; other providers only accept, so theirs stay `delivered`.
 */
export type SteerReceipt =
  | { readonly kind: "delivered" }
  | { readonly kind: "read"; readonly atMs: number }
  | { readonly kind: "not-delivered" }
  | { readonly kind: "sent-next" };

export interface SteerReceiptItem {
  readonly inputIntent: OrchestrationV2UserMessageInputIntent;
  readonly status: string;
  readonly startedAtMs: number | null;
  readonly completedAtMs: number | null;
  readonly steerUnread?: boolean | undefined;
}

function isSteerIntent(intent: OrchestrationV2UserMessageInputIntent): boolean {
  return intent === "steer" || intent === "promoted_queued_to_steer";
}

/** The message was sent as a steer, whether or not the running turn took it. */
export function wasSentAsSteer(item: SteerReceiptItem): boolean {
  return isSteerIntent(item.inputIntent) || item.steerUnread === true;
}

export function steerReceipt(item: SteerReceiptItem): SteerReceipt | null {
  if (item.steerUnread === true) return { kind: "sent-next" };
  if (!isSteerIntent(item.inputIntent)) return null;
  if (item.status === "cancelled") return { kind: "not-delivered" };
  // The server writes a steer completed as it hands it over, so only a completion later than that
  // is a provider's report that it read it.
  if (
    item.status === "completed" &&
    item.completedAtMs !== null &&
    item.startedAtMs !== null &&
    item.completedAtMs > item.startedAtMs
  ) {
    return { kind: "read", atMs: item.completedAtMs };
  }
  return { kind: "delivered" };
}

/**
 * The one message that carries a receipt, as Messages shows one only under the newest message:
 * the newest user message, when it was sent as a steer. `items` run oldest first.
 */
export function steerReceiptIndex(items: ReadonlyArray<SteerReceiptItem>): number {
  const last = items.length - 1;
  return last >= 0 && wasSentAsSteer(items[last]!) ? last : -1;
}
