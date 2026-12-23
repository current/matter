import type { NativeStackHeaderItem } from "@react-navigation/native-stack";
import { useGT } from "gt-react-native";
import { useLayoutEffect } from "react";
import { ActivityIndicator, StyleSheet, View } from "react-native";

import { isMatterBotsRequestError, matterBotsActions, useMachineBot } from "../api/matterBots";
import {
  useMatterNavigation,
  useMatterRoute,
  type MatterRootParamList,
} from "../navigation/matterRoutes";
import { MEmptyState } from "../ui/MEmptyState";
import { MRow, MSection } from "../ui/MList";
import { MGroupedScreen } from "../ui/MScreen";
import { MatterColors, useMatterTintFill } from "../ui/tokens";
import { describeBotError } from "./botErrors";
import { useBotRequest } from "./useBotRequest";

/** "Ada Lovelace <ada@x.org>" → "Ada Lovelace"; a bare address stays as it is. */
function senderName(from: string): string {
  const match = /^\s*"?([^"<]*?)"?\s*<[^>]+>\s*$/.exec(from);
  return match?.[1]?.trim() || from.trim();
}

/**
 * A bot's inbox, read-only: its address and latest mail. Replies and drafts are on the Mac, where
 * every send is approved.
 */
export function BotEmailSheet() {
  const gt = useGT();
  const navigation = useMatterNavigation();
  const tintFill = useMatterTintFill();
  const { params } = useMatterRoute<MatterRootParamList, "BotEmail">();
  const entry = useMachineBot(params.environmentId, params.botId);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Done is a native bar item
  useLayoutEffect(() => {
    navigation.setOptions({
      unstable_headerRightItems: (): NativeStackHeaderItem[] => [
        {
          type: "button",
          label: gt`Done`,
          variant: "done",
          tintColor: tintFill,
          onPress: () => navigation.goBack(),
        },
      ],
    });
  }, [navigation, gt, tintFill]);
  const environmentId = entry?.environmentId ?? null;
  const mail = useBotRequest(
    () =>
      environmentId === null
        ? Promise.resolve(null)
        : matterBotsActions.email(environmentId, params.botId),
    environmentId !== null,
    JSON.stringify([environmentId, params.botId]),
  );
  const name = entry?.bot.name ?? "";
  if (mail.error !== null) {
    const off = isMatterBotsRequestError(mail.error) && mail.error.status === 404;
    return (
      <MGroupedScreen>
        <MEmptyState
          symbol={off ? "envelope" : "exclamationmark.triangle"}
          title={off ? gt`Bot Email Is Off` : gt`Couldn’t Load Email`}
          description={
            off
              ? gt`Turn on Bot Email in Settings → Bots and add-ons on the machine that runs ${{ name }}.`
              : describeBotError(mail.error, gt)
          }
        />
      </MGroupedScreen>
    );
  }
  if (mail.value === null) {
    return (
      <View style={styles.loading}>
        <ActivityIndicator color={MatterColors.secondaryLabel} />
      </View>
    );
  }
  const inbox = mail.value.status.inbox;
  if (inbox === null) {
    return (
      <MGroupedScreen>
        <MEmptyState
          symbol="envelope"
          title={gt`No Inbox`}
          description={gt`Give ${{ name }} an inbox from its Email tab in Matter on your computer.`}
        />
      </MGroupedScreen>
    );
  }
  return (
    <MGroupedScreen>
      <MSection header={gt`Address`}>
        <MRow title={inbox.address} />
      </MSection>
      <MSection
        header={gt`Mail`}
        footer={gt`Mail to this address arrives in ${{ name }}’s chat. Replies wait there for your approval.`}
        iconInset
      >
        {mail.value.messages.length === 0 ? (
          <MRow title={gt`No mail yet`} />
        ) : (
          mail.value.messages.map((message) => {
            const sent = message.direction === "sent";
            const who = sent
              ? gt`To ${{ name: senderName(message.to[0] ?? "") }}`
              : senderName(message.from);
            return (
              <MRow
                key={message.messageId}
                title={message.subject || gt`(no subject)`}
                subtitle={`${who} · ${message.preview}`}
                subtitleLines={2}
                icon={{
                  name: sent ? "paperplane" : "envelope",
                  tile: sent ? MatterColors.indigo : MatterColors.blue,
                }}
              />
            );
          })
        )}
      </MSection>
    </MGroupedScreen>
  );
}

const styles = StyleSheet.create({
  loading: {
    flex: 1,
    paddingTop: 96,
    alignItems: "center",
    backgroundColor: MatterColors.groupedBackground,
  },
});
