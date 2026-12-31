// Adapted from Rakazo for Matter. Apache-2.0, see matter/NOTICE.
import { DateTimePicker } from "@expo/ui/community/datetime-picker";
import {
  botFormInitialValues,
  botFormValuesToSend,
  cardFileName,
  connectorApproval,
  eventIcs,
  isBotFormFieldFilled,
  sameClock,
  type BotFormValue,
} from "@t3tools/client-runtime/matter/bot-cards";
import { useBotPresetConnect } from "../../../bots/BotPresetApps";
import {
  AuthAccessWriteScope,
  AuthProvidersManageScope,
  AuthSettingsWriteScope,
} from "@t3tools/contracts/auth";
import type {
  MatterBotChecklistItemState,
  MatterBotEventPayload,
  MatterBotFormField,
} from "@t3tools/contracts/matterBotCards";
import {
  matterBotMcpPreset,
  matterBotPresetNeedsClient,
} from "@t3tools/contracts/matterBotMcpPresets";
import { useEnvironmentScope } from "../../../../../../state/session";
import { connectCardTarget } from "@t3tools/shared/matterBotConnections";
import { useGT } from "gt-react-native";
import { useState } from "react";
import { Pressable, StyleSheet, Switch, TextInput, View } from "react-native";

import { SelectableMarkdownText } from "../../../../../../native/SelectableMarkdownText";
import { matterOptionKeyLabel } from "../../../../cards/matterQuestions";
import { useMatterRootNavigation } from "../../../navigation/matterRoutes";
import { AccessibleMenuView } from "../../../ui/AccessibleMenuView";
import { selectionHaptic } from "../../../ui/haptics";
import { MSymbol } from "../../../ui/MSymbol";
import { MText } from "../../../ui/MText";
import {
  MatterColors,
  useAccessibilityTextSize,
  useMatterGlyphScale,
  useMatterSwitchTrack,
  useMatterTint,
} from "../../../ui/tokens";
import { useChatTranscript } from "../../ChatTranscriptContext";
import { CardRow, CardSeparator } from "../cardSurface";
import { OptionKey } from "../QuestionCard";
import {
  CardButtons,
  CardField,
  CardMeta,
  formatDateRange,
  type BotCardViewProps,
  keepTogether,
  META_SEPARATOR,
  MetaText,
} from "./botCardParts";
import { ConfirmActions } from "./ConfirmActions";
import { shareCardFile } from "./cardFiles";

type Gt = ReturnType<typeof useGT>;

/** The letter column's inset: a hairline starts where the option's words do. */
const useLetterInset = () => 26 * Math.min(useMatterGlyphScale(), 1.6) + 12;

/** A lettered row in the Questions card's look, with a checkmark while it is chosen. */
function OptionRow(props: {
  readonly index: number;
  readonly label: string;
  readonly detail?: string | null;
  readonly selected: boolean;
  readonly disabled: boolean;
  readonly multi: boolean;
  readonly badge?: string | null;
  readonly onPress: () => void;
}) {
  const tint = useMatterTint();
  const scale = useMatterGlyphScale();
  const large = useAccessibilityTextSize();
  const check = props.selected ? (
    <MSymbol name="checkmark" size={15 * scale} weight="semibold" tintColor={tint} />
  ) : null;
  return (
    <CardRow
      accessibilityRole={props.multi ? "checkbox" : "radio"}
      accessibilityLabel={[props.label, props.badge, props.detail].filter(Boolean).join(", ")}
      selected={props.selected}
      disabled={props.disabled}
      onPress={props.onPress}
      style={large ? styles.stackedRow : undefined}
    >
      {large ? (
        <View style={styles.keyLine}>
          <OptionKey label={matterOptionKeyLabel(props.index)} selected={props.selected} />
          {check}
        </View>
      ) : (
        <OptionKey label={matterOptionKeyLabel(props.index)} selected={props.selected} />
      )}
      <View style={large ? styles.stackedText : styles.optionText}>
        <MText variant="body">
          {props.label}
          {props.badge ? (
            <MText variant="footnote" weight="600" style={{ color: tint }}>
              {`  ${props.badge}`}
            </MText>
          ) : null}
        </MText>
        {props.detail ? <MetaText>{props.detail}</MetaText> : null}
      </View>
      {large ? null : check}
    </CardRow>
  );
}

/** "Something else": a lettered row holding a text field. */
function OtherRow(props: {
  readonly index: number;
  readonly value: string;
  readonly active: boolean;
  readonly disabled: boolean;
  readonly placeholder: string;
  readonly label: string;
  readonly onChange: (text: string) => void;
  readonly onFocus?: () => void;
}) {
  const large = useAccessibilityTextSize();
  return (
    <CardRow
      accessible={false}
      selected={props.active}
      disabled={props.disabled}
      style={large ? styles.stackedRow : undefined}
    >
      <OptionKey label={matterOptionKeyLabel(props.index)} selected={props.active} hidden />
      <TextInput
        value={props.value}
        editable={!props.disabled}
        multiline
        submitBehavior="blurAndSubmit"
        placeholder={props.placeholder}
        placeholderTextColor={MatterColors.placeholder}
        accessibilityLabel={props.label}
        onFocus={props.onFocus}
        onChangeText={props.onChange}
        style={[styles.input, large && styles.stackedText, { color: MatterColors.label }]}
      />
    </CardRow>
  );
}

const skip = (gt: Gt) => gt({ context: "button that dismisses the bot's question" })`Skip`;
const submit = (gt: Gt) =>
  gt({ context: "button that sends the answer to the bot's question" })`Submit`;

export function ChoiceCard({ card, actions, busy, act }: BotCardViewProps<"choice">) {
  const gt = useGT();

  const { payload } = card;
  const answered = card.result?.action === "submit" ? card.result : null;
  const [picked, setPicked] = useState<readonly string[]>([]);
  const [other, setOther] = useState("");
  const open = actions.includes("submit");
  const disabled = !open || busy !== null;
  const shown = answered ? (answered.ids ?? []) : picked;
  const shownOther = answered ? (answered.other ?? "") : other;
  const ready = picked.length > 0 || other.trim().length > 0;
  const pick = (id: string) => {
    selectionHaptic();
    if (payload.multi)
      setPicked((ids) => (ids.includes(id) ? ids.filter((value) => value !== id) : [...ids, id]));
    else {
      setPicked((ids) => (ids[0] === id ? [] : [id]));
      setOther("");
    }
  };
  return (
    <>
      <MText variant="headline">{payload.question}</MText>
      {payload.multi && open ? <CardMeta>{gt`Select all that apply.`}</CardMeta> : null}
      <View accessibilityRole={payload.multi ? undefined : "radiogroup"}>
        {payload.options.map((option, index) => (
          <View key={option.id}>
            <OptionRow
              index={index}
              label={option.label}
              detail={option.detail ?? null}
              badge={option.id === payload.recommendedId ? gt`Recommended` : null}
              selected={shown.includes(option.id)}
              disabled={disabled}
              multi={payload.multi}
              onPress={() => pick(option.id)}
            />
          </View>
        ))}
        {payload.allowOther && (open || shownOther) ? (
          <>
            <OtherRow
              index={payload.options.length}
              value={shownOther}
              active={shownOther.trim().length > 0}
              disabled={disabled}
              placeholder={gt`Something else…`}
              label={gt`Your own answer`}
              onChange={(text) => {
                setOther(text);
                if (!payload.multi) setPicked([]);
              }}
            />
          </>
        ) : null}
      </View>
      {open ? (
        <CardButtons
          buttons={[
            actions.includes("dismiss") && {
              key: "skip",
              title: skip(gt),
              variant: "plain",
              disabled: busy !== null,
              loading: busy === "dismiss",
              onPress: () => void act({ action: "dismiss" }),
            },
            {
              key: "submit",
              title: submit(gt),
              variant: "filled",
              disabled: busy !== null || !ready,
              loading: busy === "submit",
              onPress: () =>
                void act({
                  action: "submit",
                  ids: picked,
                  ...(other.trim() ? { other: other.trim() } : {}),
                }),
            },
          ]}
        />
      ) : null}
    </>
  );
}

const pad = (value: number) => String(value).padStart(2, "0");
/** The form's wire formats, as an HTML date, time and datetime-local input writes them. */
function formatPicked(kind: MatterBotFormField["kind"], date: Date): string {
  const day = `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
  const time = `${pad(date.getHours())}:${pad(date.getMinutes())}`;
  return kind === "date" ? day : kind === "time" ? time : `${day}T${time}`;
}
function parsePicked(kind: MatterBotFormField["kind"], value: BotFormValue | undefined): Date {
  if (typeof value !== "string" || value === "") return new Date();
  const date =
    kind === "time"
      ? new Date(`1970-01-01T${value}`)
      : new Date(kind === "date" ? `${value}T00:00` : value);
  return Number.isNaN(date.getTime()) ? new Date() : date;
}

const KEYBOARD: Partial<
  Record<MatterBotFormField["kind"], "email-address" | "url" | "phone-pad" | "decimal-pad">
> = {
  email: "email-address",
  url: "url",
  phone: "phone-pad",
  number: "decimal-pad",
};

function shownValue(value: BotFormValue | undefined, gt: Gt): string {
  if (value === undefined) return gt`Not set`;
  if (typeof value === "boolean")
    return value
      ? gt({ context: "a checked form box" })`Yes`
      : gt({ context: "an unchecked form box" })`No`;
  return String(value);
}

/** A few fields the bot asks for, as a grouped form; never secrets (those go through request_secret). */
export function FormCard({ card, actions, busy, act }: BotCardViewProps<"form">) {
  const gt = useGT();
  const tint = useMatterTint();
  const track = useMatterSwitchTrack();
  const large = useAccessibilityTextSize();
  const { fields } = card.payload;
  const [values, setValues] = useState<Record<string, BotFormValue>>(() =>
    botFormInitialValues(fields),
  );
  const answered = card.result?.action === "submit" ? (card.result.values ?? {}) : null;
  const open = actions.includes("submit");
  const waiting = busy !== null;
  const ready = fields.every(
    (field) => !field.required || isBotFormFieldFilled(field, values[field.name]),
  );
  const set = (name: string, value: BotFormValue) =>
    setValues((prev) => ({ ...prev, [name]: value }));

  if (answered || !open)
    return (
      <View style={styles.fields}>
        {fields.map((field) => (
          <CardField key={field.name} label={field.label}>
            <MText variant="subheadline">{shownValue((answered ?? {})[field.name], gt)}</MText>
          </CardField>
        ))}
      </View>
    );

  return (
    <>
      <View>
        {fields.map((field, index) => {
          const value = values[field.name];
          const label = (
            <MText variant="subheadline" weight="600">
              {field.label}
              {field.required ? null : (
                <MText
                  variant="footnote"
                  color="secondaryInk"
                >{`  ${gt({ context: "a form field that may be left empty" })`Optional`}`}</MText>
              )}
            </MText>
          );
          const help = field.help ? (
            <MText variant="footnote" color="secondaryInk">
              {field.help}
            </MText>
          ) : null;
          let control;
          if (field.kind === "checkbox")
            control = (
              <View style={styles.switchRow}>
                <View style={styles.flex}>
                  {label}
                  {help}
                </View>
                <Switch
                  value={value === true}
                  disabled={waiting}
                  trackColor={track}
                  accessibilityLabel={field.label}
                  onValueChange={(checked) => set(field.name, checked)}
                />
              </View>
            );
          else if (field.kind === "select")
            control = (
              <View style={styles.fieldBlock}>
                {label}
                <AccessibleMenuView
                  title={field.label}
                  actions={(field.options ?? []).map((option) => ({
                    id: option,
                    title: option,
                    state: value === option ? "on" : "off",
                  }))}
                  onPressAction={({ nativeEvent }) => {
                    selectionHaptic();
                    set(field.name, nativeEvent.event);
                  }}
                  accessibilityRole="button"
                  accessibilityLabel={`${field.label}, ${typeof value === "string" && value ? value : gt`Choose…`}`}
                >
                  <View style={styles.select}>
                    <MText
                      variant="body"
                      style={[
                        styles.flex,
                        { color: value ? MatterColors.label : MatterColors.placeholder },
                      ]}
                    >
                      {typeof value === "string" && value ? value : gt`Choose…`}
                    </MText>
                    <MSymbol
                      name="chevron.up.chevron.down"
                      size={13}
                      tintColor={MatterColors.secondaryInk}
                    />
                  </View>
                </AccessibleMenuView>
                {help}
              </View>
            );
          else if (field.kind === "date" || field.kind === "time" || field.kind === "datetime")
            control = (
              <View style={large ? styles.fieldBlock : styles.switchRow}>
                <View style={large ? undefined : styles.flex}>
                  {label}
                  {help}
                </View>
                <DateTimePicker
                  value={parsePicked(field.kind, value)}
                  mode={field.kind === "datetime" ? "datetime" : field.kind}
                  display="compact"
                  accentColor={tint}
                  disabled={waiting}
                  onValueChange={(_, picked) => set(field.name, formatPicked(field.kind, picked))}
                />
              </View>
            );
          else
            control = (
              <View style={styles.fieldBlock}>
                {label}
                <TextInput
                  value={String(value ?? "")}
                  editable={!waiting}
                  multiline={field.kind === "textarea"}
                  keyboardType={KEYBOARD[field.kind] ?? "default"}
                  autoCapitalize={
                    field.kind === "email" || field.kind === "url" ? "none" : "sentences"
                  }
                  autoCorrect={field.kind === "text" || field.kind === "textarea"}
                  accessibilityLabel={field.label}
                  onChangeText={(text) => set(field.name, text)}
                  style={[
                    styles.field,
                    field.kind === "textarea" && styles.fieldArea,
                    { color: MatterColors.label, backgroundColor: MatterColors.fill },
                  ]}
                />
                {help}
              </View>
            );
          return (
            <View key={field.name}>
              {index > 0 ? <CardSeparator inset={0} /> : null}
              <View style={styles.formRow}>{control}</View>
            </View>
          );
        })}
      </View>
      <CardButtons
        buttons={[
          actions.includes("dismiss") && {
            key: "skip",
            title: gt({ context: "button that dismisses the bot's form" })`Skip`,
            variant: "plain",
            disabled: waiting,
            loading: busy === "dismiss",
            onPress: () => void act({ action: "dismiss" }),
          },
          {
            key: "submit",
            title: card.payload.submitLabel ?? gt({ context: "button that sends a form" })`Submit`,
            variant: "filled",
            disabled: waiting || !ready,
            loading: busy === "submit",
            onPress: () =>
              void act({ action: "submit", values: botFormValuesToSend(fields, values) }),
          },
        ]}
      />
    </>
  );
}

/** Asks the user to approve one thing the bot is about to do. */
export function ConfirmCard(props: BotCardViewProps<"confirm">) {
  const transcript = useChatTranscript();
  const { payload } = props.card;
  const connector = connectorApproval(payload);
  const rows = connector?.rows ?? payload.preview;
  const [expanded, setExpanded] = useState(false);
  const canManage = useEnvironmentScope(props.environmentId, AuthAccessWriteScope);
  const gt = useGT();
  return (
    <>
      {connector ? (
        <MText variant="body">
          <MText variant="body" weight="600">
            {connector.action}
          </MText>{" "}
          · {connector.server}
        </MText>
      ) : (
        <SelectableMarkdownText
          markdown={
            payload.secretAction && !canManage
              ? gt`Someone with permission to manage access on this machine can complete this credential request.`
              : payload.body
          }
          textStyle={transcript.markdownStyle}
          {...transcript.links}
        />
      )}
      {rows && rows.length > 0 ? (
        <View style={styles.fields}>
          {rows.map((row) => (
            <CardField key={`${row.label}\u0000${row.value}`} label={row.label}>
              {row.value}
            </CardField>
          ))}
        </View>
      ) : null}
      {connector ? (
        <View style={styles.fieldBlock}>
          <Pressable
            accessibilityRole="button"
            accessibilityState={{ expanded }}
            onPress={() => setExpanded(!expanded)}
            style={styles.details}
          >
            <MSymbol
              name={expanded ? "chevron.down" : "chevron.right"}
              size={12}
              tintColor={MatterColors.secondaryInk}
            />
            <MText variant="subheadline" color="secondaryInk">{gt`Details`}</MText>
          </Pressable>
          {expanded ? (
            <MText variant="footnote" selectable>
              {connector.details}
            </MText>
          ) : null}
        </View>
      ) : null}
      <ConfirmActions {...props} canManage={canManage} fieldStyle={styles.field} />
    </>
  );
}

function formatRange(start: Date, end: Date | null, timeZone?: string, zoneName = false): string {
  const options: Intl.DateTimeFormatOptions = {
    weekday: "short",
    month: "short",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
    ...(timeZone ? { timeZone } : {}),
    ...(zoneName ? { timeZoneName: "short" } : {}),
  };
  try {
    return formatDateRange(start, end, options);
  } catch {
    return timeZone ? formatRange(start, end, undefined, zoneName) : start.toLocaleString();
  }
}

function formatTimeRange(start: Date, end: Date | null, timeZone?: string): string {
  try {
    return formatDateRange(start, end, {
      hour: "numeric",
      minute: "2-digit",
      ...(timeZone ? { timeZone, timeZoneName: "short" } : {}),
    });
  } catch {
    return start.toLocaleTimeString();
  }
}

/** Whether an instant falls on the same calendar day in a zone as it does here. */
function sameDay(date: Date, timeZone: string | undefined): boolean {
  if (!timeZone) return true;
  try {
    const day = (zone?: string) => date.toLocaleDateString("en-US", zone ? { timeZone: zone } : {});
    return day(timeZone) === day();
  } catch {
    return false;
  }
}

const viewerZone = () => Intl.DateTimeFormat().resolvedOptions().timeZone;

/** When an event is, in the viewer's zone, with the event's own clock when it reads differently. */
function eventWhen(payload: MatterBotEventPayload): {
  readonly here: string;
  readonly there: string | null;
} {
  const start = new Date(payload.start);
  const end = new Date(payload.end);
  if (Number.isNaN(start.getTime()) || Number.isNaN(end.getTime()))
    return { here: `${payload.start} – ${payload.end}`, there: null };
  return {
    here: formatRange(start, end),
    there: sameClock(start, viewerZone(), payload.timeZone)
      ? null
      : formatRange(start, end, payload.timeZone, true),
  };
}

/** A proposed meeting: hand it to Calendar (an .ics through the share sheet), or suggest another time. */
export function EventCard({ card, actions, busy, act }: BotCardViewProps<"event">) {
  const gt = useGT();
  const { payload } = card;
  const [suggesting, setSuggesting] = useState<string | null>(null);
  const waiting = busy !== null;
  const title = card.title ?? gt({ context: "a calendar event" })`Event`;
  const when = eventWhen(payload);
  return (
    <>
      <View style={styles.fields}>
        <CardField label={gt({ context: "when an event takes place" })`When`}>
          <MText variant="subheadline">{when.here}</MText>
          {when.there ? (
            <MText variant="footnote" color="secondaryInk">
              {when.there}
            </MText>
          ) : null}
        </CardField>
        {payload.location ? (
          <CardField label={gt({ context: "where an event takes place" })`Where`}>
            <MText variant="subheadline">{payload.location}</MText>
          </CardField>
        ) : null}
        {payload.attendees.length > 0 ? (
          <CardField label={gt`Guests`}>
            <MText variant="subheadline">{payload.attendees.join(", ")}</MText>
          </CardField>
        ) : null}
      </View>
      {payload.description ? (
        <MText variant="subheadline" color="secondaryInk" numberOfLines={6}>
          {payload.description}
        </MText>
      ) : null}
      {card.result?.action === "suggest_time" && card.result.note ? (
        <CardField label={gt`You suggested`}>
          <MText variant="subheadline">{card.result.note}</MText>
        </CardField>
      ) : null}
      {suggesting !== null ? (
        <View style={styles.fieldBlock}>
          <MText variant="subheadline" weight="600">
            {gt`What time works for you?`}
          </MText>
          <TextInput
            value={suggesting}
            autoFocus
            editable={!waiting}
            accessibilityLabel={gt`What time works for you?`}
            onChangeText={setSuggesting}
            style={[
              styles.field,
              { color: MatterColors.label, backgroundColor: MatterColors.fill },
            ]}
          />
        </View>
      ) : null}
      {actions.length === 0 ? null : suggesting !== null ? (
        <CardButtons
          buttons={[
            {
              key: "cancel",
              title: gt({ context: "button that stops suggesting another time" })`Cancel`,
              variant: "plain",
              disabled: waiting,
              onPress: () => setSuggesting(null),
            },
            {
              key: "suggest",
              title: gt({ context: "button that sends a suggested time" })`Suggest`,
              variant: "filled",
              disabled: waiting || suggesting.trim().length === 0,
              loading: busy === "suggest_time",
              onPress: () => void act({ action: "suggest_time", note: suggesting.trim() }),
            },
          ]}
        />
      ) : (
        <CardButtons
          buttons={[
            actions.includes("dismiss") && {
              key: "dismiss",
              title: gt({ context: "button that dismisses a card" })`Dismiss`,
              variant: "plain",
              disabled: waiting,
              loading: busy === "dismiss",
              onPress: () => void act({ action: "dismiss" }),
            },
            actions.includes("suggest_time") && {
              key: "suggest",
              title: gt`Suggest Another Time`,
              disabled: waiting,
              onPress: () => setSuggesting(""),
            },
            actions.includes("add") && {
              key: "add",
              title: gt`Add to Calendar`,
              icon: "calendar.badge.plus",
              variant: "filled",
              disabled: waiting,
              loading: busy === "add",
              onPress: async () => {
                const shared = await shareCardFile({
                  name: cardFileName(title, "event", "ics"),
                  content: eventIcs(card.id, title, payload, new Date()),
                  mimeType: "text/calendar",
                  uti: "com.apple.ical.ics",
                });
                if (shared) void act({ action: "add" });
              },
            },
          ]}
        />
      )}
    </>
  );
}

/** The pick that says none of the times work. */
const NONE = "\u0000none";

/** Times to pick from, in the viewer's own zone; the event's zone is named when it differs. */
export function TimeSlotsCard({ card, actions, busy, act }: BotCardViewProps<"time_slots">) {
  const gt = useGT();
  const inset = useLetterInset();
  const { payload } = card;
  const answered = card.result?.action === "submit" ? card.result : null;
  const [picked, setPicked] = useState<string | null>(null);
  const [note, setNote] = useState("");
  const open = actions.includes("submit");
  const disabled = !open || busy !== null;
  const shown = answered ? (answered.ids?.[0] ?? NONE) : picked;
  const shownNote = answered ? (answered.other ?? "") : note;
  const zone = viewerZone();
  // Slots that share a day sit under that day, each row then only its times, as Calendar lists them.
  const dayOf = (slot: (typeof payload.slots)[number]) => new Date(slot.start).toDateString();
  const byDay = new Set(payload.slots.map(dayOf)).size < payload.slots.length;
  const slots = payload.slots.map((slot, index) => {
    const start = new Date(slot.start);
    const end = slot.end ? new Date(slot.end) : null;
    const previous = payload.slots[index - 1];
    return {
      ...slot,
      day:
        byDay && (!previous || dayOf(previous) !== dayOf(slot))
          ? start.toLocaleDateString(undefined, { weekday: "long", month: "long", day: "numeric" })
          : null,
      when: byDay ? formatTimeRange(start, end) : formatRange(start, end),
      there: sameClock(start, zone, payload.timeZone)
        ? null
        : byDay && sameDay(start, payload.timeZone)
          ? formatTimeRange(start, end, payload.timeZone)
          : formatRange(start, end, payload.timeZone, true),
    };
  });
  const anyElsewhere = slots.some((slot) => slot.there);
  const meta = [payload.location, anyElsewhere ? gt`Times in your time zone` : null]
    .filter(Boolean)
    .map(keepTogether)
    .join(META_SEPARATOR);
  return (
    <>
      {payload.question ? <MText variant="body">{payload.question}</MText> : null}
      {meta ? <CardMeta>{meta}</CardMeta> : null}
      <View accessibilityRole="radiogroup">
        {slots.map((slot, index) => (
          <View key={slot.id}>
            {slot.day ? (
              <MText
                variant="footnote"
                weight="600"
                color="secondaryInk"
                accessibilityRole="header"
                style={index > 0 ? styles.dayHeadAfter : styles.dayHead}
              >
                {slot.day}
              </MText>
            ) : index > 0 ? (
              <CardSeparator inset={inset} />
            ) : null}
            <OptionRow
              index={index}
              label={slot.when}
              detail={
                [slot.there, slot.note].filter(Boolean).map(keepTogether).join(META_SEPARATOR) ||
                null
              }
              selected={shown === slot.id}
              disabled={disabled}
              multi={false}
              onPress={() => {
                selectionHaptic();
                setPicked((id) => (id === slot.id ? null : slot.id));
              }}
            />
          </View>
        ))}
        {open || shown === NONE ? (
          <>
            <CardSeparator inset={inset} />
            <OtherRow
              index={slots.length}
              value={shownNote}
              active={shown === NONE}
              disabled={disabled}
              placeholder={
                shown === NONE && !shownNote && answered
                  ? gt`None of these`
                  : gt`None of these work… (optional note)`
              }
              label={gt`None of these work. Add a note`}
              onFocus={() => setPicked(NONE)}
              onChange={(text) => {
                setNote(text);
                setPicked(NONE);
              }}
            />
          </>
        ) : null}
      </View>
      {open ? (
        <CardButtons
          buttons={[
            actions.includes("dismiss") && {
              key: "skip",
              title: skip(gt),
              variant: "plain",
              disabled: busy !== null,
              loading: busy === "dismiss",
              onPress: () => void act({ action: "dismiss" }),
            },
            {
              key: "submit",
              title: submit(gt),
              variant: "filled",
              disabled: busy !== null || picked === null,
              loading: busy === "submit",
              onPress: () =>
                void act(
                  picked === NONE
                    ? { action: "submit", ids: [], ...(note.trim() ? { other: note.trim() } : {}) }
                    : { action: "submit", ids: picked ? [picked] : [] },
                ),
            },
          ]}
        />
      ) : null}
    </>
  );
}

/** The bot needs a connection (MCP server, Google OAuth, or HTTP API connector). */
export function ConnectCard({
  card,
  actions,
  busy,
  act,
  environmentId,
}: BotCardViewProps<"connect">) {
  const gt = useGT();
  const root = useMatterRootNavigation();
  const { server, reason } = card.payload;
  const manage = useEnvironmentScope(environmentId, AuthProvidersManageScope);
  const settings = useEnvironmentScope(environmentId, AuthSettingsWriteScope);
  const known =
    manage && settings && actions.includes("dismiss") ? matterBotMcpPreset(server) : undefined;
  // Whether these can sign in depends on the machine's own key, which Connections explains.
  const preset = known && !matterBotPresetNeedsClient(known) ? known : undefined;
  const { connect, pending, panel } = useBotPresetConnect({ environmentId, botId: card.botId });
  const target = connectCardTarget(server);
  const openLabel =
    target.kind === "google"
      ? target.service === "calendar"
        ? gt`Connect Google Calendar`
        : gt`Connect Gmail`
      : target.kind === "api"
        ? gt`Add API Connector`
        : gt`Open Connections`;
  const metaText = preset
    ? gt`The bot asks for access to ${{ server: preset.name }}.`
    : target.kind === "google"
      ? gt`This uses your own Google key. Connections has the sign-in and the setup steps.`
      : target.kind === "api"
        ? gt`Configure this HTTP API connector in Connections and review each tool’s rule.`
        : gt`The bot asks for access to ${{ server }}.`;
  return (
    <>
      <MText variant="body">{reason}</MText>
      <CardMeta>{metaText}</CardMeta>
      {card.state === "open" && preset ? panel : null}
      {card.state === "open" ? (
        <CardButtons
          buttons={[
            actions.includes("dismiss") && {
              key: "dismiss",
              title: gt({ context: "button that dismisses a card" })`Dismiss`,
              variant: "plain",
              disabled: busy !== null || !!pending,
              loading: busy === "dismiss",
              onPress: () => void act({ action: "dismiss" }),
            },
            preset
              ? !panel && {
                  key: "preset",
                  title: gt`Connect ${{ name: preset.name }}`,
                  variant: "filled",
                  loading: !!pending,
                  disabled: busy !== null || !!pending,
                  onPress: () => void connect(preset),
                }
              : {
                  key: "open",
                  title: openLabel,
                  variant: "filled",
                  onPress: () =>
                    root.navigate("BotConnections", { environmentId, botId: card.botId, server }),
                },
          ]}
        />
      ) : null}
    </>
  );
}

const STEP_SYMBOL = {
  pending: "circle",
  active: "circle.dotted.circle",
  done: "checkmark.circle.fill",
  skipped: "minus.circle",
  failed: "xmark.circle.fill",
} as const satisfies Record<MatterBotChecklistItemState, string>;

/** Steps the bot is working through, live as it updates the card. */
export function ChecklistCard({ card }: BotCardViewProps<"checklist">) {
  const gt = useGT();
  const tint = useMatterTint();
  const scale = Math.min(useMatterGlyphScale(), 1.6);
  const { items } = card.payload;
  const done = items.filter((item) => item.state === "done" || item.state === "skipped").length;
  const stateLabel = (state: MatterBotChecklistItemState) => {
    switch (state) {
      case "pending":
        return gt({ context: "a checklist step's state" })`To do`;
      case "active":
        return gt({ context: "a checklist step's state" })`In progress`;
      case "done":
        return gt({ context: "a checklist step's state" })`Done`;
      case "skipped":
        return gt({ context: "a checklist step's state" })`Skipped`;
      case "failed":
        return gt({ context: "a checklist step's state" })`Failed`;
    }
  };
  const ink = (state: MatterBotChecklistItemState) =>
    state === "done"
      ? tint
      : state === "failed"
        ? MatterColors.errorInk
        : state === "active"
          ? tint
          : MatterColors.tertiaryLabel;
  return (
    <>
      <CardMeta>{gt`${{ done }} of ${{ total: items.length }} done`}</CardMeta>
      <View style={styles.steps}>
        {items.map((item) => (
          <View
            key={item.id}
            accessible
            accessibilityLabel={[item.label, stateLabel(item.state), item.detail]
              .filter(Boolean)
              .join(", ")}
            style={styles.step}
          >
            <MSymbol name={STEP_SYMBOL[item.state]} size={18 * scale} tintColor={ink(item.state)} />
            <View style={styles.flex}>
              <MText
                variant="subheadline"
                weight={item.state === "active" ? "600" : undefined}
                color={
                  item.state === "done" || item.state === "skipped" ? "secondaryInk" : undefined
                }
                style={item.state === "skipped" ? styles.struck : undefined}
              >
                {item.label}
              </MText>
              {item.detail ? (
                <MText variant="footnote" color="secondaryInk">
                  {item.detail}
                </MText>
              ) : null}
            </View>
          </View>
        ))}
      </View>
    </>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1, minWidth: 0 },
  dayHead: { paddingBottom: 2 },
  dayHeadAfter: { paddingTop: 12, paddingBottom: 2 },
  optionText: { flex: 1, minWidth: 0, gap: 2 },
  keyLine: { flexDirection: "row", alignItems: "center", gap: 8 },
  stackedRow: { flexDirection: "column", alignItems: "flex-start", gap: 6, paddingVertical: 8 },
  stackedText: { alignSelf: "stretch", flexGrow: 0, flexBasis: "auto", gap: 2 },
  input: { flex: 1, fontSize: 17, lineHeight: 22, paddingTop: 0, paddingBottom: 0, minHeight: 24 },
  fields: { gap: 8 },
  details: { flexDirection: "row", alignItems: "center", gap: 6, minHeight: 44 },
  formRow: { paddingVertical: 10 },
  fieldBlock: { gap: 6 },
  switchRow: { flexDirection: "row", alignItems: "center", gap: 12 },
  field: {
    fontSize: 17,
    lineHeight: 22,
    minHeight: 40,
    paddingHorizontal: 12,
    paddingVertical: 9,
    borderRadius: 10,
    borderCurve: "continuous",
  },
  fieldArea: { minHeight: 88, textAlignVertical: "top" },
  select: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    minHeight: 40,
    paddingHorizontal: 12,
    borderRadius: 10,
    borderCurve: "continuous",
    backgroundColor: MatterColors.fill,
  },
  steps: { gap: 10 },
  step: { flexDirection: "row", alignItems: "flex-start", gap: 10 },
  struck: { textDecorationLine: "line-through" },
});
