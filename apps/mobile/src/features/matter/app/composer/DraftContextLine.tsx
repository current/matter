import { useGT } from "gt-react-native";
import { StyleSheet, View } from "react-native";

import { useWorkspaceEnvironments } from "../../../../state/workspace";
import { MSymbol } from "../ui/MSymbol";
import { MText } from "../ui/MText";
import { selectionHaptic } from "../ui/haptics";
import { MatterColors, useLayoutMargin, useMatterGlyphScale } from "../ui/tokens";
import { draftContextRows, FULL_ACCESS } from "./composerLogic";
import { ComposerMenu, useComposerQuietInk } from "./ComposerRow";
import type { ComposerController } from "./useComposerController";

/**
 * Where a new chat will run and what its agent may do, over the card: the + menu holds all three,
 * where nobody sees that a first message goes out with full access. A tap changes them.
 */
export function DraftContextLine(props: { readonly controller: ComposerController }) {
  const gt = useGT();
  const ink = useComposerQuietInk();
  const margin = useLayoutMargin();
  const glyphScale = useMatterGlyphScale();
  const { source, plus, locked, composerMenu } = props.controller;
  const machine = useWorkspaceEnvironments().find(
    (environment) => environment.environmentId === source.environmentId,
  )?.environmentLabel;
  const rows = draftContextRows(plus.actions);
  const project = source.project?.label;
  const permissions = rows.find((row) => row.id === "permissions");
  const access = permissions?.subtitle;
  const fullAccess = permissions?.subactions?.some(
    (choice) => choice.id === FULL_ACCESS && choice.state === "on",
  );
  if (source.projectId === null || !project) return null;
  const disabled = plus.disabled || locked;
  const spoken = [project, machine, access].filter(Boolean).join(", ");
  const accessibility = {
    accessible: true,
    accessibilityRole: "button",
    accessibilityLabel: gt`New chat in ${{ context: spoken }}`,
    accessibilityHint: gt`Changes the project, workspace and permissions`,
    accessibilityState: { disabled },
  } as const;
  const words = (
    <View {...(disabled ? accessibility : null)} style={styles.line}>
      <MText variant="footnote" numberOfLines={1} style={[styles.shrink, { color: ink }]}>
        {project}
      </MText>
      {machine ? (
        <MText variant="footnote" numberOfLines={1} style={[styles.shrink, { color: ink }]}>
          {`· ${machine}`}
        </MText>
      ) : null}
      {access ? (
        <MText variant="footnote" numberOfLines={1} style={{ color: ink }}>
          {"· "}
          <MText variant="footnote" style={{ color: fullAccess ? MatterColors.needsInk : ink }}>
            {access}
          </MText>
        </MText>
      ) : null}
      {disabled ? null : (
        <MSymbol
          name="chevron.up.chevron.down"
          size={10 * glyphScale}
          weight="semibold"
          tintColor={ink}
        />
      )}
    </View>
  );
  return (
    <View
      // The @ and / lists open over it.
      pointerEvents={composerMenu.trigger === null ? "box-none" : "none"}
      style={[styles.row, { paddingHorizontal: margin }, composerMenu.trigger && styles.covered]}
    >
      {disabled ? (
        words
      ) : (
        <ComposerMenu
          actions={rows}
          onPick={(id) => {
            selectionHaptic();
            plus.onPick(id);
          }}
          shrink
          accessibility={accessibility}
        >
          {words}
        </ComposerMenu>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: "row", justifyContent: "center" },
  covered: { opacity: 0 },
  line: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 4,
    minHeight: 44,
    minWidth: 0,
    paddingHorizontal: 12,
  },
  shrink: { flexShrink: 1 },
});
