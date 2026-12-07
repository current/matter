import type { EnvironmentId, MatterBotRecallHit } from "@t3tools/contracts";
import { parseThreadLinkHref } from "@t3tools/shared/threadLinks";
import { useOpenLinkedChat } from "../navigation/useOpenChat";
import { MButton } from "../ui/MButton";
import { useGT } from "gt-react-native";
import { useState } from "react";
import { TextInput } from "react-native";
import * as Dialog from "../../../../components/ui/Dialog";
import { matterBotsActions } from "../api/matterBots";
import { MSection, MRow } from "../ui/MList";
import { MatterColors } from "../ui/tokens";
import { describeBotError } from "./botErrors";
import { useBotRequest } from "./useBotRequest";

export function BotMemorySearch({
  environmentId,
  botId,
  refresh,
  onOpenFile,
}: {
  environmentId: EnvironmentId;
  botId: string;
  onOpenFile: (path: string) => void;
  refresh: () => void;
}) {
  const gt = useGT();
  const openChat = useOpenLinkedChat();
  const [draft, setDraft] = useState("");
  const [query, setQuery] = useState("");
  const hits = useBotRequest(
    () => matterBotsActions.recall(environmentId, botId, query),
    Boolean(query),
    JSON.stringify([botId, query]),
  );
  const forget = (hit: MatterBotRecallHit) =>
    Dialog.confirm({
      title: gt`Forget this entry?`,
      message: hit.source.startsWith("message/")
        ? gt`The original message stays in its chat.`
        : gt`This removes the line from ${{ file: hit.source }}.`,
      destructive: true,
      confirmText: gt`Forget`,
      cancelText: gt`Cancel`,
      onConfirm: () =>
        matterBotsActions
          .forget(environmentId, botId, hit)
          .then(() => {
            hits.reload();
            refresh();
          })
          .catch((e) => Dialog.alert(gt`Couldn’t Forget Entry`, describeBotError(e, gt))),
    });
  return (
    <MSection header={gt`Search memory`}>
      <TextInput
        accessibilityLabel={gt`Search files and chats`}
        placeholder={gt`Search files and chats`}
        placeholderTextColor={MatterColors.placeholder}
        style={{ minHeight: 48, paddingHorizontal: 16, color: MatterColors.label, fontSize: 17 }}
        maxLength={2000}
        returnKeyType="search"
        clearButtonMode="while-editing"
        value={draft}
        onChangeText={(v) => {
          setDraft(v);
          if (!v) setQuery("");
        }}
        onSubmitEditing={() => setQuery(draft.trim())}
      />
      {query ? (
        hits.value ? (
          hits.value.length ? (
            hits.value.map((hit) => (
              <MRow
                key={hit.source + ":" + hit.part}
                title={hit.snippet}
                subtitle={hit.source.startsWith("message/") ? gt`Chat message` : hit.source}
                onPress={() => {
                  if (!hit.source.startsWith("message/")) return onOpenFile(hit.source);
                  const thread = parseThreadLinkHref(hit.link);
                  if (thread) openChat({ environmentId, threadId: thread.threadId });
                }}
                accessory={
                  <MButton
                    variant="plain"
                    size="small"
                    title={gt`Forget`}
                    onPress={() => forget(hit)}
                  />
                }
              />
            ))
          ) : (
            <MRow title={gt`No matching entries`} />
          )
        ) : (
          <MRow title={hits.error ? describeBotError(hits.error, gt) : gt`Searching…`} />
        )
      ) : null}
    </MSection>
  );
}
