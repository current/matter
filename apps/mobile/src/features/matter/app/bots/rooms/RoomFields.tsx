import { Stepper } from "@expo/ui/swift-ui";
import { labelsHidden } from "@expo/ui/swift-ui/modifiers";
import {
  MATTER_BOT_ROOM_MAX_MEMBERS,
  MATTER_BOT_ROOM_MIN_MEMBERS,
  matterBotRoomDefault,
} from "@t3tools/contracts/matterBotRooms";
import type { MatterBotWithActivity } from "@t3tools/contracts/matterNativeBots";
import { useGT } from "gt-react-native";
import { PlatformColor, Pressable, StyleSheet, useColorScheme, View } from "react-native";

import { selectionHaptic } from "../../ui/haptics";
import { MNativeControl } from "../../ui/MNativeControl";
import { MMenuRow } from "../../settings/kit/MSettingsRows";
import { MSection, useMatterRowText } from "../../ui/MList";
import { MSymbol } from "../../ui/MSymbol";
import { MText } from "../../ui/MText";
import { MatterSpace, useMatterTint } from "../../ui/tokens";
import { FieldRow, Footer } from "../../settings/scheduled/ScheduledTaskFields";
import { MatterBotAvatar } from "../avatar/MatterBotAvatar";

export interface RoomDraft {
  readonly title: string;
  readonly memberIds: ReadonlyArray<string>;
  readonly defaultResponder?: string;
  readonly maxMessages: number;
  readonly maxRounds: number;
}

export function roomDraftReady(draft: RoomDraft, requireTitle: boolean): boolean {
  return (
    (!requireTitle || draft.title.trim().length > 0) &&
    draft.memberIds.length >= MATTER_BOT_ROOM_MIN_MEMBERS &&
    draft.memberIds.length <= MATTER_BOT_ROOM_MAX_MEMBERS
  );
}

/** Name, members and limits of a room, as the New Room and Room Settings sheets edit them. */
export function RoomFields(props: {
  readonly draft: RoomDraft;
  readonly routing?: boolean;
  readonly shared?: boolean;
  readonly discussion?: boolean;
  readonly bots: ReadonlyArray<MatterBotWithActivity>;
  readonly onChange: (next: Partial<RoomDraft>) => void;
  readonly disabled: boolean;
}) {
  const gt = useGT();
  const { draft, onChange, disabled } = props;
  const responder = matterBotRoomDefault(draft.defaultResponder, draft.memberIds);
  const full = draft.memberIds.length >= MATTER_BOT_ROOM_MAX_MEMBERS;
  const chosen = props.bots.filter((bot) => draft.memberIds.includes(bot.id));
  return (
    <>
      <MSection
        header={gt`Choose 2 to 6 Bots`}
        // Who can read a message decides what gets typed: the footer reads at 4.5:1.
        footer={
          <Footer>
            {props.shared
              ? gt`Members, holds, responders and limits apply to all discussions. Members can read their full history.`
              : props.routing && responder !== "everyone"
                ? gt`Use @handle to ask one bot or @all to ask all active bots. All members can read the conversation.`
                : gt`All active bots get a message without an @mention; @handle asks one bot, and bots hand work to each other the same way. Every bot in the room can read the whole conversation, whoever a message is sent to.`}
          </Footer>
        }
      >
        {props.bots.map((bot) => {
          const checked = draft.memberIds.includes(bot.id);
          return (
            <MemberRow
              key={bot.id}
              bot={bot}
              checked={checked}
              disabled={disabled || (!checked && full)}
              onToggle={() =>
                onChange({
                  memberIds: checked
                    ? draft.memberIds.filter((id) => id !== bot.id)
                    : [...draft.memberIds, bot.id],
                })
              }
            />
          );
        })}
      </MSection>
      <MSection>
        <FieldRow
          title={props.discussion ? gt`Discussion Name` : gt({ context: "a room's name" })`Name`}
          value={draft.title}
          placeholder={
            chosen.length > 0 ? chosen.map((bot) => bot.name).join(", ") : gt`Launch team`
          }
          autoCapitalize="sentences"
          disabled={disabled}
          onChangeText={(title) => onChange({ title })}
        />
      </MSection>
      {props.routing ? (
        <MSection
          footer={
            responder === "mentions"
              ? gt`Mention a bot or type @all to send a message.`
              : gt`Use @mentions to choose other responders for a message.`
          }
        >
          <MMenuRow
            title={gt`Who replies by default`}
            choices={[
              { value: "everyone", label: gt`Everyone` },
              { value: "mentions", label: gt`Mentions only` },
              ...chosen.map((bot) => ({
                value: bot.id,
                label: bot.enabled ? "@" + bot.handle : `@${bot.handle} · ${gt`Paused`}`,
              })),
            ]}
            selected={responder}
            disabled={disabled}
            onSelect={(defaultResponder) => onChange({ defaultResponder })}
          />
        </MSection>
      ) : null}
      <MSection
        header={gt`Limits`}
        footer={gt`After one of your messages, the room pauses at either limit until you tap Continue.`}
      >
        <StepperRow
          title={gt`Replies per send`}
          value={draft.maxMessages}
          min={1}
          max={50}
          disabled={disabled}
          onChange={(maxMessages) => onChange({ maxMessages })}
        />
        <StepperRow
          title={gt`Rounds per send`}
          value={draft.maxRounds}
          min={1}
          max={10}
          disabled={disabled}
          onChange={(maxRounds) => onChange({ maxRounds })}
        />
      </MSection>
    </>
  );
}

export function MemberRow(props: {
  readonly bot: MatterBotWithActivity;
  readonly checked: boolean;
  readonly disabled: boolean;
  readonly onToggle: () => void;
}) {
  const tint = useMatterTint();
  const dark = useColorScheme() === "dark";
  const text = useMatterRowText();
  const { bot } = props;
  const gt = useGT();
  const detail = bot.enabled ? `@${bot.handle}` : `@${bot.handle} · ${gt`Paused`}`;
  return (
    <Pressable
      accessibilityRole="checkbox"
      accessibilityLabel={`${bot.name}, ${detail}`}
      accessibilityState={{ checked: props.checked, disabled: props.disabled }}
      disabled={props.disabled}
      onPress={() => {
        selectionHaptic();
        props.onToggle();
      }}
      style={({ pressed }) => [styles.row, pressed ? styles.pressed : null]}
    >
      <View style={props.disabled ? styles.dimmed : null}>
        <MatterBotAvatar
          avatar={bot.avatar}
          identity={bot.id}
          size={32}
          activity="idle"
          motion="static"
          ground={dark ? "#1C1C1E" : "#FFFFFF"}
        />
      </View>
      <View style={styles.text} {...text}>
        <MText color={props.disabled ? "tertiaryLabel" : "label"} numberOfLines={1}>
          {bot.name}
        </MText>
        <MText variant="footnote" color="secondaryLabel" numberOfLines={1}>
          {detail}
        </MText>
      </View>
      <View style={styles.check}>
        {/* An empty circle says the row can be picked, as Mail's and Photos' selection does. */}
        {props.checked ? (
          <MSymbol name="checkmark.circle.fill" size={22} tintColor={tint} />
        ) : (
          <MSymbol name="circle" size={22} color="tertiaryLabel" />
        )}
      </View>
    </Pressable>
  );
}

/** A number with SwiftUI's stepper beside it, as Settings' stepper rows draw it. */
function StepperRow(props: {
  readonly title: string;
  readonly value: number;
  readonly min: number;
  readonly max: number;
  readonly disabled: boolean;
  readonly onChange: (value: number) => void;
}) {
  return (
    <View style={styles.row}>
      <View style={styles.text}>
        <MText>{props.title}</MText>
      </View>
      <MText color="secondaryLabel" style={styles.value}>
        {String(props.value)}
      </MText>
      <MNativeControl kind="stepper">
        <Stepper
          label={props.title}
          value={props.value}
          min={props.min}
          max={props.max}
          step={1}
          modifiers={[labelsHidden()]}
          onValueChange={(value) => {
            if (props.disabled) return;
            selectionHaptic();
            props.onChange(Math.round(value));
          }}
        />
      </MNativeControl>
    </View>
  );
}

const styles = StyleSheet.create({
  row: {
    minHeight: MatterSpace.rowMinHeight + 8,
    paddingHorizontal: 16,
    paddingVertical: 9,
    flexDirection: "row",
    alignItems: "center",
    gap: 12,
  },
  pressed: { backgroundColor: PlatformColor("systemGray4") },
  dimmed: { opacity: 0.4 },
  text: { flex: 1, minWidth: 0 },
  check: { width: 20, alignItems: "center" },
  value: { fontVariant: ["tabular-nums"], minWidth: 22, textAlign: "right" },
});
