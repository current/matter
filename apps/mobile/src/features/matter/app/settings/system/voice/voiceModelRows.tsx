import type { EnvironmentSpeechModel } from "@t3tools/contracts";
import { speechModelDownloadPercent } from "@t3tools/shared/speech";
import { T, useGT, useLocale, Var, plural, part } from "gt-react-native";
import type { ReactNode } from "react";
import { ActivityIndicator, Pressable, PlatformColor, StyleSheet, View } from "react-native";

import { formatBytes } from "../../../../../../lib/formatBytes";
import type { VoiceModels } from "../../../../../settings/VoiceModelSection";
import { MSymbol } from "../../../ui/MSymbol";
import { MText } from "../../../ui/MText";
import { MatterColors, MatterSpace, useMatterTint } from "../../../ui/tokens";

export const isSpeechModelDownloading = (model: EnvironmentSpeechModel) =>
  model.state === "downloading" || model.state === "verifying";

const languageNames = new Map<string, Intl.DisplayNames>();
function languageLabel(code: string, locale: string) {
  if (typeof Intl.DisplayNames !== "function") return code.toUpperCase();
  let names = languageNames.get(locale);
  if (!names)
    languageNames.set(locale, (names = new Intl.DisplayNames([locale], { type: "language" })));
  return names.of(code) ?? code.toUpperCase();
}

/** Accuracy in the reader's language, speed, languages and size on one footnote line. */
function ModelStats(props: { readonly model: EnvironmentSpeechModel; readonly language: string }) {
  const gt = useGT();
  const locale = useLocale();
  const { model, language } = props;
  const data = model.benchmark;
  const code = !data
    ? undefined
    : data.accuracy[language]
      ? language
      : (model.languages.find((candidate) => data.accuracy[candidate]) ?? model.languages[0]);
  const score = code ? data?.accuracy[code] : undefined;
  const languages =
    // A single-language model's score already names its language.
    model.languages.length > 1
      ? gt`${plural(
          { count: model.languages.length },
          {
            one: part`${{ count: model.languages.length }} language`,
            other: part`${{ count: model.languages.length }} languages`,
          },
        )}`
      : score
        ? null
        : languageLabel(model.languages[0] ?? "", locale);
  const parts: ReadonlyArray<readonly [string, ReactNode]> = [
    ...(code && score
      ? ([
          [
            "score",
            <T key="score">
              <Var>{languageLabel(code, locale)}</Var>{" "}
              <MText variant="footnote" weight="600">
                <Var>{score.grade}</Var>
              </MText>{" "}
              (<Var>{score.errorPercent}</Var>% error)
            </T>,
          ],
        ] as const)
      : []),
    ...(data && data.secondsPer30s.accelerated !== null
      ? ([
          ["speed", gt`${{ seconds: Number(data.secondsPer30s.accelerated.toFixed(2)) }} s / 30 s`],
        ] as const)
      : []),
    ...(languages ? ([["languages", languages]] as const) : []),
    ["size", formatBytes(model.size)],
  ];
  return (
    <MText variant="footnote" color="secondaryLabel" tabular>
      {parts.map(([key, part], index) => (
        <MText key={key} variant="footnote" color="secondaryLabel">
          {index > 0 ? " · " : null}
          {part}
        </MText>
      ))}
    </MText>
  );
}

/** UIProgressView's bar: 4pt, the tint over a system fill. */
function ProgressBar(props: { readonly percent: number }) {
  const tint = useMatterTint();
  return (
    <View style={styles.track}>
      <View
        style={[
          styles.fill,
          { width: `${Math.min(100, Math.max(0, props.percent))}%`, backgroundColor: tint },
        ]}
      />
    </View>
  );
}

/** One model: pick an installed one, download one, or cancel its download. */
export function VoiceModelRow(props: {
  readonly model: EnvironmentSpeechModel;
  readonly voice: VoiceModels;
  readonly language: string;
}) {
  const gt = useGT();
  const tint = useMatterTint();
  const { model, voice } = props;
  const downloading = isSpeechModelDownloading(model) || voice.requested === model.id;
  const percent =
    model.downloaded === undefined ? 0 : speechModelDownloadPercent(model.downloaded, model.size);
  const disabled = downloading
    ? !voice.canManage || voice.busy
    : !voice.canManage || voice.busy || voice.downloading;
  const onPress = () => {
    if (downloading) voice.cancel(model);
    else if (model.state === "installed") voice.select(model);
    else voice.download(model);
  };
  const leading =
    model.state === "installed" ? (
      <MSymbol
        name="arrow.down.circle.fill"
        size={22}
        color="tertiaryLabel"
        accessibilityLabel={gt`Downloaded`}
      />
    ) : downloading ? (
      model.state === "verifying" ? (
        <ActivityIndicator />
      ) : (
        <MSymbol name="stop.circle" size={22} tintColor={tint} />
      )
    ) : (
      <MSymbol name="arrow.down.circle" size={22} tintColor={tint} />
    );
  return (
    <Pressable
      accessibilityRole={model.state === "installed" && !downloading ? "radio" : "button"}
      accessibilityState={{
        disabled,
        checked: model.state === "installed" ? model.active : undefined,
      }}
      accessibilityHint={
        downloading
          ? gt`Cancels the download`
          : model.state === "installed"
            ? undefined
            : gt`Downloads this model`
      }
      disabled={disabled}
      onPress={onPress}
      style={({ pressed }) => [styles.row, pressed ? styles.pressed : null]}
    >
      <View style={styles.leading}>{leading}</View>
      <View style={styles.text}>
        <MText color={disabled ? "tertiaryLabel" : "label"}>{model.name}</MText>
        {downloading ? (
          <>
            <MText variant="footnote" color="secondaryLabel">
              {model.state === "verifying"
                ? gt`Verifying download…`
                : gt`${{ percent }}% downloaded · Tap to cancel`}
            </MText>
            {model.state === "verifying" ? null : <ProgressBar percent={percent} />}
          </>
        ) : (
          <>
            {model.description ? (
              <MText variant="footnote" color="secondaryLabel">
                {model.description}
              </MText>
            ) : null}
            <ModelStats model={model} language={props.language} />
          </>
        )}
      </View>
      <View style={styles.check}>
        {model.state === "installed" && model.active ? (
          <MSymbol name="checkmark" size={17} weight="semibold" tintColor={tint} />
        ) : null}
      </View>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  row: {
    minHeight: MatterSpace.rowMinHeight + 8,
    paddingHorizontal: 16,
    paddingVertical: MatterSpace.rowVertical,
    flexDirection: "row",
    alignItems: "center",
    gap: 12,
  },
  pressed: { backgroundColor: PlatformColor("systemGray4") },
  leading: { width: MatterSpace.iconTile, alignItems: "center" },
  text: { flex: 1, minWidth: 0, gap: 2 },
  check: { width: 20, alignItems: "center" },
  track: {
    height: 4,
    borderRadius: 2,
    marginTop: 6,
    backgroundColor: MatterColors.fill,
    overflow: "hidden",
  },
  fill: { height: 4, borderRadius: 2 },
});
