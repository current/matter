import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import type {
  MatterBotMemoryOwnerScope,
  MatterBotRecallHit,
} from "@t3tools/contracts/matterNativeBots";
import { parseThreadLinkHref } from "@t3tools/shared/threadLinks";
import { useOpenLinkedChat } from "../navigation/useOpenChat";
import { MButton } from "../ui/MButton";
import { useGT, part, plural } from "gt-react-native";
import { useDebouncedValue } from "../../../../state/queries";
import { type ComponentRef, useEffect, useRef, useState } from "react";
import { AccessibilityInfo, TextInput } from "react-native";
import * as Dialog from "../../../../components/ui/Dialog";
import { matterBotsActions } from "../api/matterBots";
import { MSection, MRow } from "../ui/MList";
import { MatterColors } from "../ui/tokens";
import { BotActionConfirmation } from "./BotActionConfirmation";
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
  onOpenFile: (path: string, scope?: MatterBotMemoryOwnerScope) => void;
  refresh: () => void;
}) {
  const gt = useGT();
  const openChat = useOpenLinkedChat();
  const [draft, setDraft] = useState("");
  const input = useRef<ComponentRef<typeof TextInput>>(null);
  const normalized = draft.trim();
  const query = useDebouncedValue(normalized, 220);
  const [attempt, setAttempt] = useState(0);
  const hits = useBotRequest(
    () => matterBotsActions.recall(environmentId, botId, query),
    Boolean(query),
    JSON.stringify([environmentId, botId, query, attempt]),
  );
  const current = normalized && normalized === query;
  const status = !normalized
    ? ""
    : !current
      ? gt`Searching…`
      : hits.error
        ? describeBotError(hits.error, gt)
        : hits.value
          ? hits.value.length
            ? gt`${plural({ count: hits.value.length }, { one: part`Found ${{ count: hits.value.length }} entry`, other: part`Found ${{ count: hits.value.length }} entries` })}`
            : gt`No matching entries`
          : gt`Searching…`;
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- announce the remote search to VoiceOver even when focus stays in the field
  useEffect(() => {
    if (status) AccessibilityInfo.announceForAccessibility(status);
  }, [status]);
  const [pending, setPending] = useState<MatterBotRecallHit | null>(null);
  const forget = (hit: MatterBotRecallHit) => {
    setPending(null);
    matterBotsActions
      .forget(environmentId, botId, hit)
      .then(() => {
        setAttempt((n) => n + 1);
        input.current?.focus();
        refresh();
      })
      .catch((e) => Dialog.alert(gt`Couldn’t Forget Entry`, describeBotError(e, gt)));
  };
  return (
    <>
      <MSection captionInk={MatterColors.secondaryInk} header={gt`Search memory`}>
        <TextInput
          ref={input}
          accessibilityLabel={gt`Search files and chats`}
          placeholder={gt`Search files and chats`}
          placeholderTextColor={MatterColors.secondaryInk}
          style={{ minHeight: 48, paddingHorizontal: 16, color: MatterColors.label, fontSize: 17 }}
          maxLength={2000}
          returnKeyType="search"
          clearButtonMode="always"
          value={draft}
          onChangeText={setDraft}
          onSubmitEditing={() => setAttempt((n) => n + 1)}
        />
        {current ? (
          hits.value ? (
            hits.value.length ? (
              hits.value.map((hit) => (
                <MRow
                  key={`${hit.scope ?? "personal"}:${hit.source}:${hit.part}`}
                  detailColor="secondaryInk"
                  title={hit.snippet}
                  subtitle={
                    hit.source.startsWith("message/")
                      ? gt`Chat message`
                      : hit.scope === "shared"
                        ? gt`Shared · ${{ file: hit.source }}`
                        : hit.scope === "personal"
                          ? gt`Personal · ${{ file: hit.source }}`
                          : hit.source
                  }
                  onPress={() => {
                    if (!hit.source.startsWith("message/"))
                      return onOpenFile(hit.source, hit.scope === "shared" ? "shared" : "personal");
                    const thread = parseThreadLinkHref(hit.link);
                    if (thread) openChat({ environmentId, threadId: thread.threadId });
                  }}
                  accessory={
                    <MButton
                      variant="plain"
                      size="small"
                      title={gt`Forget`}
                      accessibilityLabel={gt`Forget “${{ passage: hit.snippet }}”`}
                      onPress={() => setPending(hit)}
                    />
                  }
                />
              ))
            ) : (
              <MRow title={gt`No matching entries`} />
            )
          ) : hits.error ? (
            <MRow
              detailColor="secondaryInk"
              title={gt`Retry`}
              subtitle={status}
              onPress={() => setAttempt((n) => n + 1)}
            />
          ) : (
            <MRow title={status} />
          )
        ) : null}
      </MSection>
      {pending && (
        <BotActionConfirmation
          title={gt`Forget this entry?`}
          message={
            (pending.source.startsWith("message/")
              ? gt`The original message stays in its chat.`
              : pending.scope === "shared"
                ? gt`This removes the line from shared memory (${{ file: pending.source }}).`
                : gt`This removes the line from ${{ file: pending.source }}.`) +
            "\n\n“" +
            pending.snippet +
            "”"
          }
          destructive
          confirmText={gt`Forget`}
          onCancel={() => setPending(null)}
          onConfirm={() => forget(pending)}
        />
      )}
    </>
  );
}
