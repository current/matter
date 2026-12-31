import { guestShareAccess } from "@t3tools/contracts/guestShare";
import type { GuestShareView, GuestThreadModel } from "@t3tools/contracts/guestStream";
import type { OrchestrationV2AppThread } from "@t3tools/contracts/orchestrationV2";
import type { ServerProvider } from "@t3tools/contracts/server";

import { BLIND_GUEST_TITLE } from "../matter/guests/blindGuestView.ts";

/** The thread's model as the owner's composer labels it, from the configured providers. */
export function guestThreadModel(
  selection: OrchestrationV2AppThread["modelSelection"],
  providers: ReadonlyArray<Pick<ServerProvider, "instanceId" | "driver" | "models">>,
): GuestThreadModel {
  const provider = providers.find((candidate) => candidate.instanceId === selection.instanceId);
  const model = provider?.models.find((candidate) => candidate.slug === selection.model);
  return {
    driver: provider?.driver ?? null,
    name: model?.name ?? selection.model,
    ...(model?.shortName === undefined ? {} : { shortName: model.shortName }),
    ...(model?.subProvider === undefined ? {} : { subProvider: model.subProvider }),
  };
}

/** The share as this visitor sees it, or null when the share is unavailable for them. */
export function guestShareView(
  thread: OrchestrationV2AppThread,
  model: GuestThreadModel,
  visitorName?: string | null,
): GuestShareView | null {
  const share = thread.guestShare;
  if (!share) return null;
  const access = guestShareAccess(share);
  const guestName = visitorName ?? share.guestName;
  if (access !== "view" && guestName === null) return null;
  return {
    shareId: share.id,
    title: share.hidesBefore === undefined ? thread.title : BLIND_GUEST_TITLE,
    guestName,
    access,
    expiresAt: share.expiresAt,
    messages: share.messages,
    model,
    ...(share.hidesBefore === undefined ? {} : { hidesEarlier: true as const }),
  };
}
