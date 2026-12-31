import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import {
  GUEST_LINK_LASTS,
  guestLinkLastsLabel,
} from "@t3tools/client-runtime/matter/guest-link-end";
import { AuthOrchestrationOperateScope } from "@t3tools/contracts/auth";
import { plural, part, n, useGT, useMessages } from "gt-react-native";
import { useMemo } from "react";
import { View } from "react-native";

import { useEnvironmentScope } from "../../../../state/session";
import { useGuestShareSummary, useStopGuestShare } from "../../../threads/ThreadGuestShareBar";
import {
  type GuestLinkLastsPickerProps,
  ThreadGuestShareSheet,
  type ThreadGuestShareSheetProps,
} from "../../../threads/ThreadGuestShareSheet";
import { MRow, MSection } from "../ui/MList";
import { PopUpButton } from "../ui/PopUpButton";
import { MText } from "../ui/MText";
import { MatterColors, MatterSpace } from "../ui/tokens";
import { shortGuestName } from "./guestName";

/** The guest link sheet, led by who the chat is shared with now and the way to end that. */
export function GuestShareSheet(props: ThreadGuestShareSheetProps) {
  return (
    <ThreadGuestShareSheet
      {...props}
      ground={MatterColors.groupedBackground}
      lead={<SharedWith {...props.route.params} />}
      LastsPicker={LastsPicker}
    />
  );
}

function LastsPicker(props: GuestLinkLastsPickerProps) {
  const m = useMessages();
  return (
    <PopUpButton
      label={props.title}
      value={guestLinkLastsLabel(props.value, m)}
      groups={[
        GUEST_LINK_LASTS.map((days) => ({
          id: String(days),
          label: guestLinkLastsLabel(days, m),
          on: days === props.value,
        })),
      ]}
      onSelect={(id) => {
        const days = GUEST_LINK_LASTS.find((choice) => String(choice) === id);
        if (days !== undefined) props.onSelect(days);
      }}
    />
  );
}

const NAMES_SHOWN = 5;

function SharedWith(props: ThreadGuestShareSheetProps["route"]["params"]) {
  const { environmentId, threadId } = props;
  const gt = useGT();
  const threadRef = useMemo(
    () => scopeThreadRef(environmentId, threadId),
    [environmentId, threadId],
  );
  const share = useGuestShareSummary(threadRef);
  const canOperate = useEnvironmentScope(environmentId, AuthOrchestrationOperateScope);
  const { disabled, stop } = useStopGuestShare(threadRef, canOperate);
  if (share === null) return null;
  const more = share.participants.length - NAMES_SHOWN;
  const names = [
    ...share.participants.slice(0, NAMES_SHOWN).map(shortGuestName),
    ...(more > 0
      ? [gt`${plural({ count: more }, { one: part`${n} more`, other: part`${n} more` })}`]
      : []),
  ].join(", ");
  return (
    <>
      {/* The section keeps its own page margins and gap. */}
      <View style={{ marginHorizontal: -20, marginBottom: -MatterSpace.sectionGap }}>
        <MSection>
          <MRow
            title={
              share.expired
                ? gt`Guest link expired`
                : names === ""
                  ? gt`Shared by Link`
                  : gt`Shared with ${{ names }}`
            }
            subtitle={share.detail}
            detailColor="secondaryInk"
            icon={
              share.expired ? { name: "person.2.fill" } : { name: "person.2.fill", tone: "running" }
            }
          />
          <MRow
            title={gt`Stop Sharing`}
            destructive
            accessory="none"
            disabled={disabled}
            onPress={stop}
          />
        </MSection>
      </View>
      {share.expired ? null : (
        // On the form's own text edge, whose fields are not in a card.
        <View style={{ gap: 4, marginTop: 12, paddingHorizontal: 4 }}>
          <MText variant="sectionHeader" color="secondaryInk" accessibilityRole="header">
            {gt`New Link`}
          </MText>
          <MText variant="subheadline" color="secondaryInk">
            {gt`A new link ends the current one.`}
          </MText>
        </View>
      )}
    </>
  );
}
