import {
  attachmentBytesLeft,
  attachmentProblem,
  emailDraftProblem,
  parseAddressList,
  type EmailDraftProblem,
} from "@t3tools/client-runtime/matter/bot-cards";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import {
  MATTER_BOT_EMAIL_ATTACHMENT_MAX_COUNT,
  MATTER_BOT_EMAIL_ATTACHMENT_MAX_TOTAL_BYTES,
  matterBotCardActions,
  matterBotEmailDraftSupports,
  type MatterBotCardDraftEdit,
  type MatterBotCardOf,
  type MatterBotEmailDraftAttachment,
} from "@t3tools/contracts/matterBotCards";
import type { NativeStackHeaderItem } from "@react-navigation/native-stack";
import { useGT, part, plural } from "gt-react-native";
import { useLayoutEffect, useRef, useState, type ComponentRef } from "react";
import { Alert, Pressable, StyleSheet, Text, TextInput, View } from "react-native";

import * as Dialog from "../../../../../../components/ui/Dialog";
import { NativeScrollView } from "../../../../../../native/NativeScrollViewMarker";
import { actOnBotCard, uploadDraftAttachment, useBotCard } from "../../../api/matterBotCards";
import {
  useMatterNavigation,
  useMatterRoute,
  type MatterRootParamList,
} from "../../../navigation/matterRoutes";
import { errorHaptic, successHaptic } from "../../../ui/haptics";
import { MEmptyState } from "../../../ui/MEmptyState";
import { MSymbol } from "../../../ui/MSymbol";
import { MText } from "../../../ui/MText";
import {
  MATTER_HAIRLINE,
  MatterColors,
  useMatterGlyphScale,
  useMatterTint,
  useMatterTintFill,
} from "../../../ui/tokens";
import { cardActNotice, CardNotice } from "./botCardParts";
import { formatFileSize, pickCardFiles } from "./cardFiles";
import { CardSendRules, DraftAttachments, useSendRules } from "./DraftCards";
import { useDraftHoldsLinks } from "../../../../../../native/presentedRoutes";

type Gt = ReturnType<typeof useGT>;

function problemText(problem: EmailDraftProblem, gt: Gt): string {
  switch (problem.kind) {
    case "no_recipient":
      return gt`Add a recipient.`;
    case "one_recipient":
      return gt`Gmail sends to one recipient.`;
    case "bad_address":
      return gt`Check ${{ address: problem.address }}.`;
    case "too_many_files":
      return gt`An email can carry up to ${{ count: MATTER_BOT_EMAIL_ATTACHMENT_MAX_COUNT }} files.`;
    case "too_large":
      return gt`Files can add up to ${{ size: formatFileSize(MATTER_BOT_EMAIL_ATTACHMENT_MAX_TOTAL_BYTES) }}.`;
    case "no_text":
      return gt`Write a message.`;
  }
}

/** A bot's email draft in a full-screen sheet, as Mail composes: every field, files, and Send. */
export function EmailDraftEditorSheet() {
  const gt = useGT();
  const { params } = useMatterRoute<MatterRootParamList, "BotEmailDraft">();
  const environmentId = params.environmentId as EnvironmentId;
  const { card, load } = useBotCard(environmentId, params.botId, params.cardId);
  if (card?.kind !== "email_draft")
    return (
      <View style={styles.page}>
        <MEmptyState
          symbol="envelope"
          title={load === "loading" ? gt`Loading…` : gt`Draft Unavailable`}
          description={
            load === "loading" ? undefined : gt`This draft is no longer on the bot’s machine.`
          }
        />
      </View>
    );
  return <Editor key={card.id} card={card} environmentId={environmentId} />;
}

interface Fields {
  readonly to: string;
  readonly cc: string;
  readonly bcc: string;
  readonly subject: string;
  readonly text: string;
  readonly attachments: readonly MatterBotEmailDraftAttachment[];
}

const fieldsOf = (card: MatterBotCardOf<"email_draft">): Fields => ({
  to: card.payload.to.join(", "),
  cc: card.payload.cc.join(", "),
  bcc: (card.payload.bcc ?? []).join(", "),
  subject: card.payload.subject,
  text: card.payload.text,
  attachments: card.payload.attachments ?? [],
});

const keyOf = (fields: Fields) =>
  JSON.stringify([
    fields.to,
    fields.cc,
    fields.bcc,
    fields.subject,
    fields.text,
    fields.attachments.map((file) => file.id),
  ]);

function Editor({
  card,
  environmentId,
}: {
  readonly card: MatterBotCardOf<"email_draft">;
  readonly environmentId: EnvironmentId;
}) {
  const gt = useGT();
  const navigation = useMatterNavigation();
  const tint = useMatterTint();
  const tintFill = useMatterTintFill();
  const scale = useMatterGlyphScale();
  const rules = useSendRules(card, environmentId);
  const { payload } = card;
  const supports = matterBotEmailDraftSupports(payload.from);
  // The revision the user started from: a newer one from the bot is shown before it is written over.
  const [base, setBase] = useState(card);
  const [fields, setFields] = useState<Fields>(() => fieldsOf(card));
  const [showCopies, setShowCopies] = useState(
    card.payload.cc.length > 0 || (card.payload.bcc ?? []).length > 0,
  );
  const [uploading, setUploading] = useState(0);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<{
    readonly tone: "warning" | "danger";
    readonly text: string;
  } | null>(null);
  const body = useRef<ComponentRef<typeof TextInput>>(null);
  const actions = matterBotCardActions(card);
  const changed = keyOf(fields) !== keyOf(fieldsOf(base));
  useDraftHoldsLinks(changed);
  const problem = emailDraftProblem(payload.from, fields);
  const blocker = problem
    ? problemText(problem, gt)
    : uploading > 0
      ? gt`Waiting for files to upload…`
      : null;
  const stale = card.revision !== base.revision;
  // A mailbox the bot may only save drafts in keeps the edit here and never sends.
  const sends = actions.includes("send") || !actions.includes("save_draft");
  const canFinish =
    (actions.includes("send") || (!sends && changed)) && blocker === null && !busy && !stale;
  const from = payload.from.kind === "agentmail" ? payload.from.address : payload.from.email;

  const draft = (): MatterBotCardDraftEdit => ({
    to: parseAddressList(fields.to),
    cc: supports.cc ? parseAddressList(fields.cc) : [],
    ...(supports.bcc ? { bcc: parseAddressList(fields.bcc) } : {}),
    subject: fields.subject,
    ...(supports.attachments ? { attachments: fields.attachments } : {}),
    text: fields.text,
  });

  /** Saves the edit as a new revision, then sends that exact revision when asked. */
  const save = async (then: "close" | "send") => {
    if (busy || blocker !== null || stale) return;
    setBusy(true);
    setNotice(null);
    let current = card;
    if (changed) {
      const edited = await actOnBotCard(environmentId, card, { action: "edit", draft: draft() });
      if (edited.kind !== "ok") {
        errorHaptic();
        setBusy(false);
        const next = cardActNotice(edited, card.revision, gt);
        if (next) setNotice(next);
        return;
      }
      current = edited.card as MatterBotCardOf<"email_draft">;
      setBase(current);
    }
    if (then === "send") {
      if (!matterBotCardActions(current).includes("send")) {
        setBusy(false);
        return;
      }
      const sent = await actOnBotCard(environmentId, current, { action: "send", ...rules.flags });
      if (sent.kind !== "ok") {
        errorHaptic();
        setBusy(false);
        const next = cardActNotice(sent, current.revision, gt);
        if (next) setNotice(next);
        return;
      }
      successHaptic();
    }
    setBusy(false);
    navigation.goBack();
  };

  const cancel = () => {
    if (!changed) return navigation.goBack();
    Alert.alert(gt`Save your changes to this draft?`, undefined, [
      { text: gt`Keep Editing`, style: "cancel" },
      {
        text: gt({ context: "button that drops unsaved changes" })`Discard Changes`,
        style: "destructive",
        onPress: () => navigation.goBack(),
      },
      {
        text: gt({ context: "button that keeps an edit" })`Save`,
        onPress: () => void save("close"),
      },
    ]);
  };

  const addFiles = async () => {
    const picked = await pickCardFiles();
    if (!picked || picked.length === 0) return;
    const all = [...fields.attachments, ...picked];
    const tooMuch = attachmentProblem(all);
    if (tooMuch) {
      errorHaptic();
      Dialog.alert(
        gt`Can’t Attach`,
        tooMuch.kind === "too_many_files"
          ? gt`An email can carry up to ${{ count: MATTER_BOT_EMAIL_ATTACHMENT_MAX_COUNT }} files.`
          : gt`Too large for this email: ${{ left: formatFileSize(attachmentBytesLeft(fields.attachments)) }} of ${{ size: formatFileSize(MATTER_BOT_EMAIL_ATTACHMENT_MAX_TOTAL_BYTES) }} left.`,
      );
      return;
    }
    setUploading((count) => count + picked.length);
    await Promise.all(
      picked.map(async (file) => {
        try {
          const attachment = await uploadDraftAttachment(environmentId, card, {
            name: file.name,
            contentType: file.contentType,
            contentBase64: file.contentBase64,
          });
          setFields((prev) =>
            prev.attachments.some((known) => known.id === attachment.id)
              ? prev
              : { ...prev, attachments: [...prev.attachments, attachment] },
          );
        } catch {
          errorHaptic();
          setNotice({ tone: "danger", text: gt`Couldn’t attach ${{ name: file.name }}.` });
        }
        setUploading((count) => count - 1);
      }),
    );
  };

  const sendRef = useRef(save);
  const cancelRef = useRef(cancel);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- The native header's buttons call the latest handlers.
  useLayoutEffect(() => {
    sendRef.current = save;
    cancelRef.current = cancel;
  });
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Cancel and Send live in the native sheet header.
  useLayoutEffect(() => {
    navigation.setOptions({
      title: fields.subject.trim() || gt`New Message`,
      gestureEnabled: !changed,
      unstable_headerLeftItems: (): NativeStackHeaderItem[] => [
        { type: "button", label: gt`Cancel`, onPress: () => cancelRef.current() },
      ],
      unstable_headerRightItems: (): NativeStackHeaderItem[] => [
        {
          type: "button",
          ...(sends
            ? {
                label: gt({ context: "verb, button that sends a message" })`Send`,
                icon: { type: "sfSymbol" as const, name: "arrow.up" as const },
              }
            : { label: gt({ context: "button that keeps an edit" })`Save` }),
          variant: "prominent",
          tintColor: tintFill,
          disabled: !canFinish,
          onPress: () => void sendRef.current(sends ? "send" : "close"),
        },
      ],
    });
  }, [navigation, gt, fields.subject, changed, canFinish, sends, tintFill]);

  const row = (
    label: string,
    key: "to" | "cc" | "bcc" | "subject",
    keyboard: "email-address" | "default",
  ) => (
    <View style={styles.row}>
      {/* The field's own metrics, so label and value scale together and share a baseline. */}
      <Text style={[styles.rowLabel, { color: MatterColors.secondaryInk }]}>{label}</Text>
      <TextInput
        value={fields[key]}
        onChangeText={(value) => setFields((prev) => ({ ...prev, [key]: value }))}
        editable={!busy}
        keyboardType={keyboard}
        autoCapitalize={key === "subject" ? "sentences" : "none"}
        autoCorrect={key === "subject"}
        textContentType={key === "subject" ? "none" : "emailAddress"}
        accessibilityLabel={label}
        returnKeyType="next"
        onSubmitEditing={key === "subject" ? () => body.current?.focus() : undefined}
        style={[styles.rowInput, { color: MatterColors.label }]}
      />
    </View>
  );

  return (
    <NativeScrollView
      contentInsetAdjustmentBehavior="automatic"
      automaticallyAdjustKeyboardInsets
      keyboardDismissMode="interactive"
      keyboardShouldPersistTaps="handled"
      style={styles.page}
      contentContainerStyle={styles.content}
    >
      {stale ? (
        <View style={styles.banner}>
          <CardNotice tone="warning">{gt`The bot changed this draft. Review its version before you send.`}</CardNotice>
          <Pressable
            accessibilityRole="button"
            onPress={() => {
              setBase(card);
              setFields(fieldsOf(card));
            }}
          >
            <MText variant="subheadline" weight="600" style={{ color: tint }}>
              {gt`Show the Bot’s Version`}
            </MText>
          </Pressable>
        </View>
      ) : null}
      {notice ? (
        <View style={styles.banner}>
          <CardNotice tone={notice.tone}>{notice.text}</CardNotice>
        </View>
      ) : null}
      {row(gt({ context: "email recipients" })`To:`, "to", "email-address")}
      <View style={styles.separator} />
      {showCopies ? (
        <>
          {supports.cc ? (
            <>
              {row(gt({ context: "email copy recipients" })`Cc:`, "cc", "email-address")}
              <View style={styles.separator} />
            </>
          ) : null}
          {supports.bcc ? (
            <>
              {row(gt({ context: "email blind copy recipients" })`Bcc:`, "bcc", "email-address")}
              <View style={styles.separator} />
            </>
          ) : null}
          <View style={styles.row}>
            <Text style={[styles.rowLabel, { color: MatterColors.secondaryInk }]}>
              {gt({ context: "the address an email is sent from" })`From:`}
            </Text>
            <Text style={[styles.rowInput, { color: MatterColors.label }]} numberOfLines={1}>
              {from}
            </Text>
          </View>
        </>
      ) : (
        <Pressable
          accessibilityRole="button"
          accessibilityHint={supports.cc ? gt`Shows the Cc and Bcc fields.` : undefined}
          onPress={() => setShowCopies(true)}
          style={styles.row}
        >
          <MText variant="body" color="secondaryInk" numberOfLines={1} style={styles.flex}>
            {supports.cc ? gt`Cc/Bcc, From: ${{ address: from }}` : gt`From: ${{ address: from }}`}
          </MText>
        </Pressable>
      )}
      <View style={styles.separator} />
      {row(gt({ context: "email subject" })`Subject:`, "subject", "default")}
      <View style={styles.separator} />
      <TextInput
        ref={body}
        value={fields.text}
        onChangeText={(text) => setFields((prev) => ({ ...prev, text }))}
        editable={!busy}
        multiline
        scrollEnabled={false}
        accessibilityLabel={gt`Message`}
        style={[styles.body, { color: MatterColors.label }]}
      />
      {supports.attachments ? (
        <View style={styles.files}>
          <DraftAttachments
            card={card}
            environmentId={environmentId}
            files={fields.attachments}
            onRemove={(id) =>
              setFields((prev) => ({
                ...prev,
                attachments: prev.attachments.filter((file) => file.id !== id),
              }))
            }
          />
          {uploading > 0 ? (
            <MText variant="footnote" color="secondaryInk">
              {gt`${plural({ count: uploading }, { one: part`Uploading ${{ count: uploading }} file…`, other: part`Uploading ${{ count: uploading }} files…` })}`}
            </MText>
          ) : null}
          <Pressable
            accessibilityRole="button"
            disabled={busy}
            onPress={() => void addFiles()}
            style={({ pressed }) => [styles.attach, { opacity: pressed ? 0.6 : 1 }]}
          >
            <MSymbol name="paperclip" size={17 * Math.min(scale, 1.5)} tintColor={tint} />
            <MText variant="body" style={{ color: tint }}>
              {gt`Add Attachment`}
            </MText>
          </Pressable>
        </View>
      ) : null}
      <View style={styles.files}>
        <CardSendRules card={card} rules={rules} disabled={busy} />
        {blocker && !busy ? (
          <MText variant="footnote" color="secondaryInk">
            {blocker}
          </MText>
        ) : null}
      </View>
    </NativeScrollView>
  );
}

const styles = StyleSheet.create({
  page: { flex: 1, backgroundColor: MatterColors.background },
  content: { paddingBottom: 40 },
  flex: { flex: 1, minWidth: 0 },
  row: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    minHeight: 44,
    paddingHorizontal: 16,
    paddingVertical: 8,
  },
  // No lineHeight: UIKit places a field's text low in a set line height, off the label's baseline.
  rowLabel: { fontSize: 17 },
  rowInput: { flex: 1, minWidth: 0, fontSize: 17, paddingVertical: 0 },
  separator: { ...MATTER_HAIRLINE, marginLeft: 16 },
  body: {
    fontSize: 17,
    lineHeight: 22,
    minHeight: 220,
    paddingHorizontal: 16,
    paddingTop: 12,
    textAlignVertical: "top",
  },
  banner: { paddingHorizontal: 16, paddingVertical: 10, gap: 6 },
  files: { paddingHorizontal: 16, paddingTop: 8, gap: 6 },
  attach: { flexDirection: "row", alignItems: "center", gap: 8, minHeight: 44 },
});
