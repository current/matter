import { describeSavedModel } from "@t3tools/client-runtime/model-traits";
import { MATTER_BOT_MODEL_BATCH } from "@t3tools/contracts/matterNativeBots";
import type { ModelSelection } from "@t3tools/contracts/modelSelection";
import type { ServerConfig } from "@t3tools/contracts/server";
import { useGT } from "gt-react-native";
import { Pressable, StyleSheet, View } from "react-native";

import type { MachineBot } from "../api/matterBots";
import { MRow, MSection } from "../ui/MList";
import { MGroupedScreen } from "../ui/MScreen";
import { MSymbol } from "../ui/MSymbol";
import { MText } from "../ui/MText";
import { MatterColors, MatterSpace, useMatterTint } from "../ui/tokens";
import type { createTopicModelPicker, ModelStatus, TopicModelView } from "./botTopicModels.logic";

function statusLabel(status: ModelStatus, gt: ReturnType<typeof useGT>) {
  switch (status) {
    case "eligible":
      return gt`Ready`;
    case "updated":
      return gt`Updated`;
    case "current":
      return gt`Already matches`;
    case "busy":
      return gt`Busy or queued`;
    case "review":
      return gt`Check the account or model in this conversation`;
    case "archived":
      return gt`Archived`;
    case "unavailable":
      return gt`Model or conversation unavailable`;
    case "changed":
      return gt`Changed since review`;
    case "unconfirmed":
      return gt`Unconfirmed. Reopen the review to check.`;
    case "draft":
      return gt`Different model selected in the draft`;
    case "notSent":
      return gt`Another selected conversation changed. Review again.`;
    case "pending":
      return gt`Pending send or edit on this device`;
  }
}

function ModelLine({
  selection,
  config,
  target,
}: {
  selection: ModelSelection;
  config: ServerConfig | null;
  target?: boolean;
}) {
  const gt = useGT();
  const provider = config?.providers.find((item) => item.instanceId === selection.instanceId);
  const { name, effort, options: saved } = describeSavedModel(selection, provider?.models);
  const label =
    effort &&
    (effort === "xhigh" ? gt`Extra High` : effort.charAt(0).toUpperCase() + effort.slice(1));
  const options = saved.map(({ name, value }) => {
    const setting = typeof value === "boolean" ? (value ? gt`On` : gt`Off`) : value;
    return gt`${{ name }} ${{ setting }}`;
  });
  const account =
    provider?.displayName &&
    config?.providers.some(
      (item) =>
        item.instanceId !== selection.instanceId && item.displayName === provider.displayName,
    )
      ? `${provider.displayName} (${selection.instanceId})`
      : provider?.displayName || selection.instanceId;
  const variant = target ? "headline" : "subheadline";
  return (
    <>
      <MText variant={variant}>
        {name}
        {label ? (
          <MText variant={variant} weight="400" color="secondaryInk">
            {" "}
            {label}
          </MText>
        ) : null}
      </MText>
      <MText variant="footnote" color="secondaryInk">
        {[account, ...(selection.options?.length ? options : [gt`Default options`])].join(", ")}
      </MText>
    </>
  );
}

export function BotTopicModels({
  entry,
  config,
  view,
  picker,
}: {
  entry: MachineBot;
  config: ServerConfig | null;
  view: TopicModelView;
  picker: ReturnType<typeof createTopicModelPicker>;
}) {
  const gt = useGT();
  const tint = useMatterTint();
  const close = () => picker.close(view);
  if (!("rows" in view))
    return (
      <MGroupedScreen>
        <MSection>
          {view.step === "loading" ? (
            <MRow title={gt`Checking saved models…`} accessory="spinner" />
          ) : (
            <MRow
              title={gt`Couldn’t verify conversation models`}
              subtitle={gt`Check the saved settings again before applying any changes.`}
            />
          )}
          <MRow title={gt`Back to Conversations`} action onPress={close} accessory="none" />
        </MSection>
      </MGroupedScreen>
    );
  const { rows, selected, step } = view;
  const choosing = step === "choose";
  const results = step === "results";
  const count = selected.length;
  const updated = rows.filter((row) => row.status === "updated").length;
  const uncertain = rows.filter((row) => row.status === "unconfirmed").length;
  const ready = rows.filter((row) => row.status === "eligible");
  const skipped = rows.filter((row) => row.status !== "eligible");
  const limit = MATTER_BOT_MODEL_BATCH;
  const info = results
    ? gt`${{ updated }} updated, ${{ skipped: rows.length - updated - uncertain }} skipped, ${{ uncertain }} unconfirmed`
    : choosing
      ? gt`Select up to ${{ limit }} private conversations. Main and rooms stay as they are.`
      : gt`Only the saved model and its options will change. Messages, drafts and attachments stay in place.`;
  const items = choosing
    ? ready
    : results || view.single
      ? rows
      : rows.filter((row) => selected.includes(row.threadId));
  return (
    <MGroupedScreen key={step}>
      <MSection
        header={gt`${{ name: entry.bot.name }} on ${{ machine: entry.machineLabel }}`}
        footer={info}
        captionInk={MatterColors.secondaryInk}
      >
        <View accessible style={styles.cell}>
          <MText variant="footnote" color="secondaryInk">{gt`Bot default`}</MText>
          <ModelLine selection={view.review.target} config={config} target />
        </View>
        {step !== "saving" ? (
          <MRow
            title={results ? gt`Back to Conversations` : gt`Cancel`}
            action
            onPress={close}
            accessory="none"
          />
        ) : null}
      </MSection>
      {items.length ? (
        <MSection
          header={
            results
              ? gt`Results`
              : choosing
                ? gt`Ready (${{ count: ready.length }})`
                : gt`Current settings`
          }
        >
          {items.map((row) => {
            const checked = selected.includes(row.threadId);
            const disabled = !checked && count >= limit;
            const content = (
              <View style={[styles.content, choosing && styles.flex]}>
                <MText>{row.title}</MText>
                {results || row.status !== "eligible" ? (
                  <MText variant="subheadline" color="secondaryInk">
                    {statusLabel(row.status, gt)}
                  </MText>
                ) : (
                  <ModelLine selection={row.selection} config={config} />
                )}
              </View>
            );
            return choosing ? (
              <Pressable
                key={row.threadId}
                accessibilityRole="checkbox"
                accessibilityState={{ checked, disabled }}
                disabled={disabled}
                onPress={() => picker.toggle(view, row.threadId)}
                style={({ pressed }) => [
                  styles.cell,
                  styles.choice,
                  pressed || disabled ? styles.dimmed : null,
                ]}
              >
                <MSymbol
                  name={checked ? "checkmark.circle.fill" : "circle"}
                  size={23}
                  tintColor={checked ? tint : MatterColors.secondaryInk}
                />
                {content}
              </Pressable>
            ) : (
              <View accessible key={row.threadId} style={styles.cell}>
                {content}
              </View>
            );
          })}
        </MSection>
      ) : (
        <MSection>
          <MRow title={gt`No conversations ready to change`} />
        </MSection>
      )}
      {!results && items.length && (count || choosing) ? (
        <MSection>
          {choosing ? (
            <MRow
              title={gt`Review Selection (${{ count }})`}
              disabled={!count}
              action
              onPress={() => picker.review(view)}
            />
          ) : (
            <MRow
              title={
                step === "saving"
                  ? gt`Applying…`
                  : view.single
                    ? gt`Use Bot Default`
                    : gt`Apply Bot Default (${{ count }})`
              }
              accessory={step === "saving" ? "spinner" : "none"}
              disabled={step === "saving"}
              action
              onPress={() => void picker.apply(view)}
            />
          )}
          {step === "confirm" && !view.single ? (
            <MRow
              title={gt`Edit Selection`}
              action
              accessory="none"
              onPress={() => picker.edit(view)}
            />
          ) : null}
        </MSection>
      ) : null}
      {choosing && skipped.length ? (
        <MSection header={gt`Skipped (${{ count: skipped.length }})`}>
          {skipped.map((row) => (
            <MRow
              key={row.threadId}
              title={row.title}
              subtitle={statusLabel(row.status, gt)}
              detailColor="secondaryInk"
            />
          ))}
        </MSection>
      ) : null}
    </MGroupedScreen>
  );
}

const styles = StyleSheet.create({
  cell: { paddingHorizontal: 16, paddingVertical: MatterSpace.rowVertical, gap: 3 },
  choice: { flexDirection: "row", alignItems: "center", gap: 12 },
  content: { minWidth: 0, gap: 2 },
  flex: { flex: 1 },
  dimmed: { opacity: 0.5 },
});
