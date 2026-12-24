import { useGT } from "gt-react-native";
import { useLayoutEffect, useRef, useState, type ComponentRef } from "react";
import { StyleSheet, View } from "react-native";

import Animated, { FadeIn, ReduceMotion } from "react-native-reanimated";

import { useProjects } from "../../../../state/entities";
import { useWorkspaceEnvironments } from "../../../../state/workspace";
import { useMatterTextScale } from "../../kit/useMatterTextScale";
import { usePageWidth } from "../navigation/useShellLayout";
import { MSymbol } from "../ui/MSymbol";
import { MText } from "../ui/MText";
import { selectionHaptic } from "../ui/haptics";
import { MatterColors, useLayoutMargin, useMatterGlyphScale } from "../ui/tokens";
import { useSoftwareKeyboard } from "../ui/useSoftwareKeyboard";
import { COMPOSER_CHIP_TEXT_MAX_SCALE, draftContextRows, FULL_ACCESS } from "./composerLogic";
import { ComposerMenu, useComposerQuietInk } from "./ComposerRow";
import {
  DRAFT_CONTEXT_CHEVRON,
  DRAFT_CONTEXT_GAP,
  DRAFT_CONTEXT_PADDING,
  draftContextMachine,
  fitDraftContext,
} from "./draftContext";
import { useShortKeyboardPage } from "./oneRowBox";
import type { ComposerController } from "./useComposerController";

const MODEL_IN = FadeIn.duration(160).reduceMotion(ReduceMotion.Never);

/**
 * Where a new chat will run and what its agent may do, over the card: the + menu holds all three,
 * where nobody sees that a first message goes out with full access. A tap changes them.
 */
export function DraftContextLine(props: { readonly controller: ComposerController }) {
  const gt = useGT();
  const ink = useComposerQuietInk();
  const margin = useLayoutMargin();
  const glyphScale = useMatterGlyphScale();
  const { source, plus, chips, locked, composerMenu } = props.controller;
  const environments = useWorkspaceEnvironments();
  const projects = useProjects();
  // The page's width counts the Duo's vertical bar, so the row says what the line has.
  const page = usePageWidth();
  const row = useRef<ComponentRef<typeof View>>(null);
  const [width, setWidth] = useState(page);
  const measure = () => {
    const laid = row.current?.getBoundingClientRect().width;
    if (laid) setWidth(Math.round(laid));
  };
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- reads the native width before it is drawn, so the words never change after
  useLayoutEffect(measure);
  const room = width - 2 * margin;
  const textScale = useMatterTextScale(COMPOSER_CHIP_TEXT_MAX_SCALE);
  const shortPage = useShortKeyboardPage();
  // In one row the card can't name the model.
  const typing = useSoftwareKeyboard() && shortPage;
  const model = typing ? chips.model?.label : undefined;
  const rows = draftContextRows(plus.actions, model !== undefined);
  const project = source.project?.label;
  const permissions = rows.find((row) => row.id === "permissions");
  const access = permissions?.subtitle;
  const fullAccess = permissions?.subactions?.some(
    (choice) => choice.id === FULL_ACCESS && choice.state === "on",
  );
  if (source.projectId === null || !project) return null;
  const machine = environments.find(
    (environment) => environment.environmentId === source.environmentId,
  )?.environmentLabel;
  const title = projects.find(
    ({ environmentId, id }) => environmentId === source.environmentId && id === source.projectId,
  )?.title;
  const fit = fitDraftContext({
    room,
    textScale,
    project,
    machine: draftContextMachine({
      machine,
      others: environments
        .filter(
          ({ environmentId, isEnabled }) => isEnabled && environmentId !== source.environmentId,
        )
        .map(({ environmentId, environmentLabel }) => ({
          name: environmentLabel,
          hasProject: projects.some(
            (other) => other.environmentId === environmentId && other.title === title,
          ),
        })),
    }),
    access: access ?? null,
    model: model ?? null,
  });
  const text = {
    variant: "footnote",
    numberOfLines: 1,
    maxFontSizeMultiplier: COMPOSER_CHIP_TEXT_MAX_SCALE,
  } as const;
  const disabled = plus.disabled || locked;
  const spoken = [project, machine, access, model].filter(Boolean).join(", ");
  const accessibility = {
    accessible: true,
    accessibilityRole: "button",
    accessibilityLabel: gt`New chat in ${{ context: spoken }}`,
    accessibilityHint: gt`Changes the project, workspace and permissions`,
    accessibilityState: { disabled },
  } as const;
  const words = (
    <View
      {...(disabled ? accessibility : null)}
      style={[styles.line, fit.stacked ? styles.stacked : null]}
    >
      <MText {...text} style={[styles.whole, { color: ink }]}>
        {project}
      </MText>
      {fit.machine ? (
        <MText {...text} style={[styles.shrink, { color: ink, maxWidth: fit.machine.width }]}>
          {`· ${fit.machine.text}`}
        </MText>
      ) : null}
      {access ? (
        <MText {...text} style={{ color: ink }}>
          {fit.stacked ? null : "· "}
          <MText {...text} style={{ color: fullAccess ? MatterColors.needsInk : ink }}>
            {access}
          </MText>
        </MText>
      ) : null}
      {fit.model ? (
        <Animated.View entering={MODEL_IN} style={[styles.shrink, { maxWidth: fit.model.width }]}>
          <MText {...text} style={{ color: ink }}>{`· ${fit.model.text}`}</MText>
        </Animated.View>
      ) : null}
      {disabled ? null : (
        <MSymbol
          name="chevron.up.chevron.down"
          size={DRAFT_CONTEXT_CHEVRON * glyphScale}
          weight="semibold"
          tintColor={ink}
        />
      )}
    </View>
  );
  return (
    <View
      ref={row}
      onLayout={measure}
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
    gap: DRAFT_CONTEXT_GAP,
    minHeight: 44,
    minWidth: 0,
    paddingHorizontal: DRAFT_CONTEXT_PADDING,
  },
  stacked: { flexWrap: "wrap", rowGap: 0, paddingVertical: 4 },
  shrink: { flexShrink: 1 },
  whole: { flexShrink: 0, maxWidth: "100%" },
});
