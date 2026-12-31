import { EnvironmentId, ThreadId } from "@t3tools/contracts/baseSchemas";
import { useGT } from "gt-react-native";
import type { ReactElement } from "react";

import { guestNamesText, useGuestShareSummary } from "../../../threads/ThreadGuestShareBar";
import type { ChatParams } from "../navigation/matterRoutes";
import { MSymbol } from "../ui/MSymbol";
import { useChatCreationDetail } from "./chatCreation";
import { shortGuestName } from "./guestName";

export interface ChatGuests {
  /** The More menu's row. */
  readonly title: string;
  readonly detail: string;
  /** What VoiceOver adds to the chat's title; null once the link has expired. */
  readonly spoken: string | null;
}

/** Who the chat's guest link let in, for its title and More menu; null without a link. */
export function useChatGuests(chat: ChatParams | null): ChatGuests | null {
  const gt = useGT();
  const { detailRef } = useChatCreationDetail(
    chat === null
      ? null
      : {
          environmentId: EnvironmentId.make(chat.environmentId),
          threadId: ThreadId.make(chat.threadId),
        },
  );
  const share = useGuestShareSummary(detailRef);
  if (share === null) return null;
  if (share.expired)
    return { title: gt`Share with a Guest`, detail: gt`Guest link expired`, spoken: null };
  const names = guestNamesText(share.participants.map(shortGuestName));
  return names === ""
    ? { title: gt`Shared by Link`, detail: share.detail, spoken: gt`shared by link` }
    : {
        title: gt`Shared with ${{ names }}`,
        detail: share.detail,
        spoken: gt`shared with ${{ names }}`,
      };
}

/** Stands after a shared chat's title. It never shrinks: a long title gives way to it. */
export function GuestMark(props: { readonly size?: number }): ReactElement {
  return <MSymbol name="person.2.fill" size={props.size ?? 17} color="green" />;
}
