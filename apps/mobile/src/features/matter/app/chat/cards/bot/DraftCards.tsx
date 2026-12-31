// Adapted from Rakazo for Matter. Apache-2.0, see matter/NOTICE.
import { AuthAccessWriteScope } from "@t3tools/contracts/auth";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import {
  matterBotCardActions,
  matterBotCardRuleOffers,
  matterBotEmailDraftSupports,
  type MatterBotCardOf,
  type MatterBotEmailDraftAttachment,
  type MatterBotRuleRef,
} from "@t3tools/contracts/matterBotCards";
import { useGT } from "gt-react-native";
import { useRef, useState, type ComponentRef } from "react";
import { Pressable, StyleSheet, TextInput, View, useColorScheme } from "react-native";

import { useEnvironmentScope } from "../../../../../../state/session";
import { actOnBotCard, downloadDraftAttachment } from "../../../api/matterBotCards";
import { useMatterRootNavigation } from "../../../navigation/matterRoutes";
import { AccessibleMenuView } from "../../../ui/AccessibleMenuView";
import { errorHaptic, selectionHaptic, successHaptic, tapHaptic } from "../../../ui/haptics";
import { MSymbol } from "../../../ui/MSymbol";
import { MText } from "../../../ui/MText";
import { MatterColors, useMatterGlyphScale, useMatterTint } from "../../../ui/tokens";
import { CardRow, CardSeparator } from "../cardSurface";
import {
  cardActNotice,
  CardButtons,
  CardField,
  CardMeta,
  CardNotice,
  type BotCardViewProps,
} from "./botCardParts";
import { formatFileSize, shareCardFile } from "./cardFiles";

type DraftCard = MatterBotCardOf<"email_draft"> | MatterBotCardOf<"message_draft">;
type Gt = ReturnType<typeof useGT>;

export interface SendRuleChoice {
  readonly alwaysAllow: boolean;
  readonly autoReply: boolean;
}

/** The rules a draft's Send may save, ticked by the user; only an access manager sees them. */
export function useSendRules(card: DraftCard, environmentId: EnvironmentId) {
  const canManage = useEnvironmentScope(environmentId, AuthAccessWriteScope);
  const offers = matterBotCardRuleOffers(card);
  const [choice, setChoice] = useState<SendRuleChoice>({ alwaysAllow: false, autoReply: false });
  const shown = {
    alwaysAllow: canManage && offers.alwaysAllow,
    autoReply: canManage && offers.autoReply,
  };
  return {
    shown,
    choice,
    setChoice,
    /** The flags a Send carries: only what is both offered and ticked. */
    flags: {
      ...(shown.alwaysAllow && choice.alwaysAllow ? { alwaysAllow: true } : {}),
      ...(shown.autoReply && choice.autoReply ? { autoReply: true } : {}),
    },
  };
}

function RuleTick(props: {
  readonly label: string;
  readonly checked: boolean;
  readonly disabled: boolean;
  readonly onToggle: () => void;
}) {
  const tint = useMatterTint();
  const scale = useMatterGlyphScale();
  return (
    <CardRow
      accessibilityRole="checkbox"
      accessibilityLabel={props.label}
      selected={props.checked}
      disabled={props.disabled}
      onPress={() => {
        selectionHaptic();
        props.onToggle();
      }}
    >
      <MSymbol
        name={props.checked ? "checkmark.circle.fill" : "circle"}
        size={20 * Math.min(scale, 1.6)}
        tintColor={props.checked ? tint : MatterColors.tertiaryLabel}
      />
      <MText variant="subheadline" style={styles.flex}>
        {props.label}
      </MText>
    </CardRow>
  );
}

/** "From now on…" ticks above a draft's Send, as an alert's suppression box. */
export function CardSendRules(props: {
  readonly card: DraftCard;
  readonly rules: ReturnType<typeof useSendRules>;
  readonly disabled: boolean;
}) {
  const gt = useGT();
  const { card } = props;
  const { shown, choice, setChoice } = props.rules;
  if (!shown.alwaysAllow && !shown.autoReply) return null;
  const recipients =
    card.kind === "email_draft"
      ? [...card.payload.to, ...card.payload.cc]
      : [card.payload.channel === "imessage" ? (card.payload.handle ?? "") : card.payload.where];
  const [first] = recipients;
  const count = recipients.length;
  const allowLabel =
    card.kind === "message_draft" && card.payload.channel !== "imessage"
      ? gt`From now on, post in ${{ where: first }} without asking`
      : count > 1
        ? gt`From now on, send to these ${{ count }} addresses without asking`
        : gt`From now on, send to ${{ recipient: first }} without asking`;
  const autoLabel =
    card.kind === "message_draft" && card.payload.channel === "slack" && card.payload.threadTs
      ? gt`From now on, answer in this thread without asking`
      : gt`From now on, answer in ${{ where: card.kind === "message_draft" ? card.payload.where : "" }} without asking`;
  return (
    <View>
      {shown.alwaysAllow ? (
        <RuleTick
          label={allowLabel}
          checked={choice.alwaysAllow}
          disabled={props.disabled}
          onToggle={() =>
            setChoice((current) => ({ ...current, alwaysAllow: !current.alwaysAllow }))
          }
        />
      ) : null}
      {shown.autoReply ? (
        <RuleTick
          label={autoLabel}
          checked={choice.autoReply}
          disabled={props.disabled}
          onToggle={() => setChoice((current) => ({ ...current, autoReply: !current.autoReply }))}
        />
      ) : null}
      {choice.alwaysAllow || choice.autoReply ? (
        <CardMeta>{gt`You can revoke this in the bot’s Permissions, under Sends without asking.`}</CardMeta>
      ) : null}
    </View>
  );
}

/** Under a sent draft: the rule that let it go without a click, or the rules its Send saved. */
function CardRuleNote({
  card,
  environmentId,
}: {
  readonly card: DraftCard;
  readonly environmentId: EnvironmentId;
}) {
  const gt = useGT();
  const tint = useMatterTint();
  const root = useMatterRootNavigation();
  const result = card.result;
  const names = (refs: ReadonlyArray<MatterBotRuleRef>) =>
    refs.map((rule) => rule.label).join(", ");
  const manage = (
    <MText
      variant="footnote"
      weight="600"
      accessibilityRole="link"
      onPress={() => root.navigate("BotPermissions", { environmentId, botId: card.botId })}
      style={{ color: tint }}
    >
      {gt({ context: "link that opens a bot's sending rules" })`Manage`}
    </MText>
  );
  if (result?.allowedBy?.length)
    return (
      <View style={styles.ruleNote}>
        <CardMeta>{gt`Sent without asking to ${{ labels: names(result.allowedBy) }}.`}</CardMeta>
        {manage}
      </View>
    );
  if (!result?.savedRules?.length) return null;
  const allowed = result.savedRules.filter((rule) => rule.kind === "send_to");
  const replies = result.savedRules.filter((rule) => rule.kind === "auto_reply");
  return (
    <View style={styles.ruleNote}>
      {allowed.length ? (
        <CardMeta>{gt`From now on, sends to ${{ labels: names(allowed) }} go without asking.`}</CardMeta>
      ) : null}
      {replies.length ? (
        <CardMeta>
          {card.kind === "message_draft" &&
          card.payload.channel === "slack" &&
          card.payload.threadTs
            ? gt`From now on, answers in this thread post without asking.`
            : gt`From now on, answers in ${{ labels: names(replies) }} post without asking.`}
        </CardMeta>
      ) : null}
      {manage}
    </View>
  );
}

function sendLabel(card: DraftCard, gt: Gt) {
  return card.state === "failed"
    ? gt({ context: "button that sends a message again" })`Send Again`
    : gt`Approve and send`;
}

/** Attachments of an email draft, each opening in Quick Look through the share sheet. */
export function DraftAttachments(props: {
  readonly card: MatterBotCardOf<"email_draft">;
  readonly environmentId: EnvironmentId;
  readonly files: readonly MatterBotEmailDraftAttachment[];
  /** Shown on files the editor can drop. */
  readonly onRemove?: (id: string) => void;
}) {
  const gt = useGT();
  const scale = useMatterGlyphScale();
  const [opening, setOpening] = useState<string | null>(null);
  const [failed, setFailed] = useState<string | null>(null);
  if (props.files.length === 0) return null;
  const open = async (file: MatterBotEmailDraftAttachment) => {
    if (opening) return;
    setOpening(file.id);
    setFailed(null);
    const controller = new AbortController();
    const mimeType = file.contentType || "application/octet-stream";
    try {
      const bytes = await downloadDraftAttachment(
        props.environmentId,
        props.card,
        file,
        controller.signal,
      );
      await shareCardFile({
        name: file.name,
        content: bytes,
        mimeType,
      });
    } catch {
      errorHaptic();
      setFailed(file.name);
    }
    setOpening(null);
  };
  return (
    <View>
      {props.files.map((file, index) => (
        <View key={file.id}>
          {index > 0 ? <CardSeparator inset={32 * Math.min(scale, 1.5)} /> : null}
          <CardRow
            accessibilityLabel={`${file.name}, ${formatFileSize(file.size)}`}
            accessibilityHint={gt`Opens the file.`}
            onPress={() => void open(file)}
          >
            <MSymbol name="paperclip" size={17 * Math.min(scale, 1.5)} color="secondaryLabel" />
            <View style={styles.flex}>
              <MText variant="subheadline" numberOfLines={1}>
                {file.name}
              </MText>
              <MText variant="footnote" color="secondaryInk">
                {opening === file.id ? gt`Opening…` : formatFileSize(file.size)}
              </MText>
            </View>
            {props.onRemove ? (
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={gt`Remove ${{ name: file.name }}`}
                hitSlop={10}
                onPress={() => {
                  tapHaptic();
                  props.onRemove?.(file.id);
                }}
              >
                <MSymbol name="minus.circle.fill" size={20 * Math.min(scale, 1.5)} color="red" />
              </Pressable>
            ) : null}
          </CardRow>
        </View>
      ))}
      {failed ? (
        <CardNotice tone="danger">{gt`Couldn’t get ${{ name: failed }} from the bot’s machine.`}</CardNotice>
      ) : null}
    </View>
  );
}

/**
 * An email the user reads on the card and edits in a full-screen sheet, as Mail composes. Send
 * approves the revision on screen; a newer one from the bot is refused until reviewed.
 */
export function EmailDraftCard({
  card,
  actions,
  busy,
  act,
  environmentId,
}: BotCardViewProps<"email_draft">) {
  const gt = useGT();
  const root = useMatterRootNavigation();
  const rules = useSendRules(card, environmentId);
  const { payload } = card;
  const supports = matterBotEmailDraftSupports(payload.from);
  const files = supports.attachments ? (payload.attachments ?? []) : [];
  const bcc = payload.bcc ?? [];
  const tint = useMatterTint();
  const [expanded, setExpanded] = useState(false);
  const can = (action: (typeof actions)[number]) => actions.includes(action);
  const waiting = busy !== null;
  const openEditor = () => {
    if (!can("edit") || waiting) return;
    tapHaptic();
    root.navigate("BotEmailDraft", { environmentId, botId: card.botId, cardId: card.id });
  };
  const long = payload.text.length > 600 || payload.text.split("\n").length > 12;
  return (
    <>
      <View style={styles.fields}>
        <CardField label={gt({ context: "email recipients" })`To`}>
          {payload.to.join(", ")}
        </CardField>
        {payload.cc.length > 0 ? (
          <CardField label={gt({ context: "email copy recipients" })`Cc`}>
            {payload.cc.join(", ")}
          </CardField>
        ) : null}
        {supports.bcc && bcc.length > 0 ? (
          <CardField label={gt({ context: "email blind copy recipients" })`Bcc`}>
            {bcc.join(", ")}
          </CardField>
        ) : null}
        <CardField label={gt({ context: "email subject" })`Subject`}>
          {payload.subject || gt`(No Subject)`}
        </CardField>
      </View>
      <Pressable
        accessibilityRole={can("edit") ? "button" : "text"}
        accessibilityHint={can("edit") ? gt`Opens the draft to edit it.` : undefined}
        disabled={!can("edit") || waiting}
        onPress={openEditor}
        style={({ pressed }) => [styles.well, { opacity: pressed ? 0.6 : 1 }]}
      >
        <MText
          variant="body"
          selectable={!can("edit")}
          numberOfLines={expanded || !long ? undefined : 10}
        >
          {payload.text}
        </MText>
      </Pressable>
      {long ? (
        <MText
          variant="subheadline"
          weight="600"
          accessibilityRole="button"
          onPress={() => setExpanded((value) => !value)}
          style={{ color: tint }}
        >
          {expanded ? gt`Show Less` : gt`Show More`}
        </MText>
      ) : null}
      <DraftAttachments card={card} environmentId={environmentId} files={files} />
      <CardRuleNote card={card} environmentId={environmentId} />
      {can("send") ? <CardSendRules card={card} rules={rules} disabled={waiting} /> : null}
      <View style={styles.actionsLine}>
        <DraftMoreMenu actions={actions} act={act} />
        <CardButtons
          buttons={[
            can("reopen") && {
              key: "reopen",
              title: gt({ context: "button that opens an expired draft again" })`Reopen`,
              loading: busy === "reopen",
              disabled: waiting,
              onPress: () => void act({ action: "reopen" }),
            },
            can("edit") && {
              key: "edit",
              title: gt({ context: "verb" })`Edit`,
              disabled: waiting,
              onPress: openEditor,
            },
            can("send") && {
              key: "send",
              title: sendLabel(card, gt),
              variant: "filled",
              icon: "paperplane.fill",
              loading: busy === "send",
              disabled: waiting,
              onPress: () => void act({ action: "send", ...rules.flags }),
            },
            !can("send") &&
              can("save_draft") && {
                key: "save_draft",
                title: gt`Save as Draft`,
                variant: "filled",
                loading: busy === "save_draft",
                disabled: waiting,
                onPress: () => void act({ action: "save_draft" }),
              },
          ]}
        />
      </View>
    </>
  );
}

/** A chat message (Slack, Telegram, Discord, iMessage) the user edits in place and sends. */
export function MessageDraftCard({
  card,
  actions,
  busy,
  act,
  environmentId,
}: BotCardViewProps<"message_draft">) {
  const gt = useGT();
  const rules = useSendRules(card, environmentId);
  const [editing, setEditing] = useState<string | null>(null);
  const [sending, setSending] = useState(false);
  const [notice, setNotice] = useState<ReturnType<typeof cardActNotice>>(null);
  const input = useRef<ComponentRef<typeof TextInput>>(null);
  const can = (action: (typeof actions)[number]) => actions.includes(action);
  const waiting = busy !== null || sending;
  const text = card.payload.text;
  const begin = () => {
    if (!can("edit") || waiting) return;
    setNotice(null);
    setEditing(text);
    requestAnimationFrame(() => input.current?.focus());
  };
  /** Saves the edit as a new revision first, so Send always sends the words on screen. */
  const save = async (then: "keep" | "send") => {
    if (editing === null || editing.trim().length === 0) return;
    if (editing === text) {
      setEditing(null);
      if (then === "send") void act({ action: "send", ...rules.flags });
      return;
    }
    setSending(true);
    const outcome = await act({ action: "edit", draft: { text: editing } });
    if (outcome.kind === "ok" || outcome.kind === "conflict") setEditing(null);
    if (
      then === "send" &&
      outcome.kind === "ok" &&
      matterBotCardActions(outcome.card).includes("send")
    ) {
      const sent = await actOnBotCard(environmentId, outcome.card, {
        action: "send",
        ...rules.flags,
      });
      if (sent.kind === "ok") successHaptic();
      else {
        errorHaptic();
        setNotice(cardActNotice(sent, outcome.card.revision, gt));
      }
    }
    setSending(false);
  };
  return (
    <>
      {notice ? <CardNotice tone={notice.tone}>{notice.text}</CardNotice> : null}
      {editing !== null ? (
        <TextInput
          ref={input}
          value={editing}
          onChangeText={setEditing}
          multiline
          editable={!waiting}
          accessibilityLabel={gt`Message`}
          placeholder={gt`Message`}
          placeholderTextColor={MatterColors.placeholder}
          style={[styles.well, styles.input, { color: MatterColors.label }]}
        />
      ) : (
        <Pressable
          accessibilityRole={can("edit") ? "button" : "text"}
          accessibilityHint={can("edit") ? gt`Edits the message.` : undefined}
          disabled={!can("edit") || waiting}
          onPress={begin}
          style={({ pressed }) => [styles.well, { opacity: pressed ? 0.6 : 1 }]}
        >
          <MText variant="body" selectable={!can("edit")}>
            {text}
          </MText>
        </Pressable>
      )}
      <CardRuleNote card={card} environmentId={environmentId} />
      {can("send") ? <CardSendRules card={card} rules={rules} disabled={waiting} /> : null}
      <View style={styles.actionsLine}>
        {editing === null ? <DraftMoreMenu actions={actions} act={act} /> : <View />}
        <CardButtons
          buttons={
            editing !== null
              ? [
                  {
                    key: "cancel",
                    title: gt({ context: "button that stops editing" })`Cancel`,
                    variant: "plain",
                    disabled: waiting,
                    onPress: () => setEditing(null),
                  },
                  {
                    key: "save",
                    title: gt({ context: "button that keeps an edit" })`Save`,
                    disabled: waiting || editing.trim().length === 0,
                    onPress: () => void save("keep"),
                  },
                  can("send") && {
                    key: "send",
                    title: sendLabel(card, gt),
                    variant: "filled",
                    icon: "paperplane.fill",
                    loading: sending,
                    disabled: waiting || editing.trim().length === 0,
                    onPress: () => void save("send"),
                  },
                ]
              : [
                  can("reopen") && {
                    key: "reopen",
                    title: gt({ context: "button that opens an expired draft again" })`Reopen`,
                    loading: busy === "reopen",
                    disabled: waiting,
                    onPress: () => void act({ action: "reopen" }),
                  },
                  can("edit") && {
                    key: "edit",
                    title: gt({ context: "verb" })`Edit`,
                    disabled: waiting,
                    onPress: begin,
                  },
                  can("send") && {
                    key: "send",
                    title: sendLabel(card, gt),
                    variant: "filled",
                    icon: "paperplane.fill",
                    loading: busy === "send",
                    disabled: waiting,
                    onPress: () => void act({ action: "send", ...rules.flags }),
                  },
                ]
          }
        />
      </View>
    </>
  );
}

/** Save as Draft (beside a Send) and Discard, kept behind "…" so Edit and Send stay the card's only buttons. */
function DraftMoreMenu(props: Pick<BotCardViewProps<"email_draft">, "actions" | "act">) {
  const gt = useGT();
  const scheme = useColorScheme();
  const menu = [
    props.actions.includes("send") && props.actions.includes("save_draft")
      ? { id: "save_draft", title: gt`Save as Draft`, image: "tray.and.arrow.down" }
      : null,
    props.actions.includes("discard")
      ? {
          id: "discard",
          title: gt({ context: "button that drops a draft" })`Discard`,
          image: "trash",
          attributes: { destructive: true },
        }
      : null,
  ].filter((item) => item !== null);
  if (menu.length === 0) return <View />;
  return (
    <AccessibleMenuView
      accessible
      accessibilityRole="button"
      accessibilityLabel={gt`More`}
      actions={menu}
      themeVariant={scheme === "dark" ? "dark" : "light"}
      shouldOpenOnLongPress={false}
      onPressAction={({ nativeEvent }) => {
        if (nativeEvent.event === "save_draft") void props.act({ action: "save_draft" });
        if (nativeEvent.event === "discard") void props.act({ action: "discard" });
      }}
    >
      <View style={styles.moreButton}>
        <MSymbol name="ellipsis" size={17} color="label" />
      </View>
    </AccessibleMenuView>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1, minWidth: 0 },
  fields: {
    gap: 8,
    paddingBottom: 12,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: MatterColors.separator,
  },
  well: { paddingVertical: 4 },
  input: { fontSize: 17, lineHeight: 22, minHeight: 88, textAlignVertical: "top" },
  ruleNote: { gap: 2 },
  actionsLine: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: 8,
  },
  moreButton: {
    width: 34,
    height: 34,
    borderRadius: 17,
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: MatterColors.fill,
  },
});
