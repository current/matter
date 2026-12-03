import { useGT } from "gt-react-native";
import { StyleSheet, View } from "react-native";

import { MSymbol } from "../../ui/MSymbol";
import { MText } from "../../ui/MText";
import { MatterColors, useMatterGlyphScale } from "../../ui/tokens";
import { CardHeader, CardSurface } from "./cardSurface";
import type { MatterChatCardProps } from "./index";

/** The agent's to-do list: what it has done, what it's on, what's left. */
export function TodoCard(props: MatterChatCardProps) {
  const gt = useGT();
  const scale = useMatterGlyphScale();
  const item = props.entry.item;
  if (item.type !== "todo_list" || item.steps.length === 0) return null;
  const done = item.steps.filter((step) => step.status === "completed").length;
  const finished = done === item.steps.length;
  const glyph = 16 * Math.min(scale, 1.6);
  return (
    <CardSurface>
      <CardHeader
        symbol={finished ? "checkmark" : "checklist"}
        tint={finished ? MatterColors.green : MatterColors.blue}
        title={gt("To-dos")}
        caption={gt("{done} of {total} done", { done, total: item.steps.length })}
      />
      {item.explanation?.trim() ? (
        <MText variant="subheadline" color="secondaryLabel" numberOfLines={3}>
          {item.explanation.trim()}
        </MText>
      ) : null}
      <View style={styles.steps} accessibilityRole="list">
        {item.steps.map((step) => {
          const running = step.status === "running";
          const completed = step.status === "completed";
          return (
            <View
              key={step.id}
              style={styles.step}
              accessible
              accessibilityLabel={`${step.text}, ${
                completed
                  ? gt("done", { $context: "a to-do's state" })
                  : running
                    ? gt("in progress", { $context: "a to-do's state" })
                    : gt("not started", { $context: "a to-do's state" })
              }`}
            >
              <MSymbol
                name={
                  completed ? "checkmark.circle.fill" : running ? "circle.dotted.circle" : "circle"
                }
                size={glyph}
                color={completed ? "green" : running ? "label" : "tertiaryLabel"}
              />
              <MText
                variant="subheadline"
                weight={running ? "600" : undefined}
                color={completed ? "secondaryLabel" : "label"}
                style={[styles.stepText, completed ? styles.done : null]}
              >
                {step.text}
              </MText>
            </View>
          );
        })}
      </View>
    </CardSurface>
  );
}

const styles = StyleSheet.create({
  steps: { gap: 8 },
  step: { flexDirection: "row", alignItems: "flex-start", gap: 10 },
  stepText: { flex: 1 },
  done: { textDecorationLine: "line-through" },
});
