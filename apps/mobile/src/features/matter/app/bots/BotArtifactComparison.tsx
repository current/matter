import { foldArtifactMedia } from "@t3tools/shared/matterArtifactMedia";
import type { ArtifactDetail } from "../api/artifactClient";
import {
  type ArtifactRevision,
  compareArtifactRevisions,
} from "@t3tools/shared/matterArtifactComparison";
import { diffLines } from "diff";
import { useGT } from "gt-react-native";
import { createContext, use, useState, type ReactNode } from "react";
import { StyleSheet, View } from "react-native";

import { useChatMarkdownStyle } from "../chat/chatMarkdown";
import { MRow, MSection } from "../ui/MList";
import { MGroupedScreen } from "../ui/MScreen";
import { MText } from "../ui/MText";
import { MatterColors, useMatterTint } from "../ui/tokens";

type Pair =
  | { earlier: ArtifactDetail; draft?: never }
  | { draft: ArtifactRevision; earlier?: never };

const SourceFont = createContext<string | undefined>(undefined);

function Line({ marker, text }: { marker: string; text: string }) {
  const gt = useGT();
  const tint = useMatterTint();
  const monoFontFamily = use(SourceFont);
  const label = marker === "+" ? gt`Added` : gt`Removed`;
  const value = text || gt`Empty`;
  return (
    <View style={styles.line}>
      <MText
        accessible={false}
        weight="700"
        style={{ color: marker === "+" ? tint : MatterColors.errorInk }}
      >
        {marker}
      </MText>
      <MText
        selectable
        variant="subheadline"
        color={marker ? "label" : "secondaryInk"}
        accessibilityLabel={marker ? `${label}, ${value}` : value}
        style={{ flex: 1, fontFamily: monoFontFamily, letterSpacing: 0 }}
      >
        {value}
      </MText>
    </View>
  );
}

function Change(props: { label: string; before: string; after: string }) {
  return (
    <View style={styles.change}>
      <MText weight="600" variant="subheadline">
        {props.label}
      </MText>
      <Line marker="−" text={props.before} />
      <Line marker="+" text={props.after} />
    </View>
  );
}

// Keep large, untrusted sources out of a single native text layout, even on diff timeout.
function Source({ label, text }: { label: string; text: string }) {
  const gt = useGT();
  const [count, setCount] = useState(0);
  const pages = Array.from(text.matchAll(/[\s\S]{1,4096}/gu));
  return (
    <>
      <MRow
        action
        title={count ? gt`Hide ${{ label }}` : gt`Show ${{ label }}`}
        accessory="none"
        onPress={() => setCount(count ? 0 : 1)}
      />
      {count > 0 ? (
        <View style={styles.change}>
          {!pages.length ? <Line marker="" text="" /> : null}
          {pages.slice(0, count).map((page) => (
            <Line key={page.index} marker="" text={page[0]} />
          ))}
          {count < pages.length ? (
            <MRow
              action
              title={gt`Show More`}
              value={gt`${{ count }} of ${{ total: pages.length }}`}
              accessory="none"
              onPress={() => setCount(count + 1)}
            />
          ) : null}
        </View>
      ) : null}
    </>
  );
}

function Context({ text }: { text: string }) {
  const gt = useGT();
  const [open, setOpen] = useState(false);
  const lines = text.replace(/\r?\n$/, "").split(/\r?\n/);
  if (lines.length <= 5) return <Line marker="" text={lines.join("\n")} />;
  return (
    <>
      <Line marker="" text={lines.slice(0, 2).join("\n")} />
      <MRow
        action
        accessory="none"
        title={open ? gt`Hide Unchanged Lines` : gt`Show Unchanged Lines`}
        onPress={() => setOpen(!open)}
      />
      {open ? <Line marker="" text={lines.slice(2, -2).join("\n")} /> : null}
      <Line marker="" text={lines.slice(-2).join("\n")} />
    </>
  );
}

export function BotArtifactComparison(
  props: Pair & {
    latest: ArtifactDetail;
    children?: ReactNode;
  },
) {
  const gt = useGT();
  const { latest, earlier, draft } = props;
  const { monoFontFamily } = useChatMarkdownStyle();
  const before = earlier ?? latest;
  const after = draft ?? latest;
  const [showSource, setShowSource] = useState(false);
  const { title, source, cells } = compareArtifactRevisions(before, after, diffLines);
  const same = !title && source?.length === 0;
  const saved = gt`Version ${{ version: latest.version }}`;
  const from = earlier ? gt`Version ${{ version: earlier.version }}` : saved;
  const to = draft ? gt`Your Draft` : saved;
  return (
    <SourceFont value={monoFontFamily}>
      <MGroupedScreen>
        <MSection>
          <View style={styles.change}>
            <MText accessibilityRole="header" variant="title2">
              {latest.title}
            </MText>
            <MText variant="subheadline" weight="600">
              {[from, to].join(" → ")}
            </MText>
            <MText variant="footnote" color="secondaryInk">
              {[
                new Date(latest.updatedAt).toLocaleString([], {
                  dateStyle: "medium",
                  timeStyle: "short",
                }),
                latest.botReadOnly === undefined
                  ? null
                  : latest.botReadOnly
                    ? gt`Read-only for bot`
                    : gt`Bot edits allowed`,
              ]
                .filter(Boolean)
                .join(" · ")}
            </MText>
            {same ? (
              <MText variant="callout">{gt`The title and content are identical.`}</MText>
            ) : (
              <MText variant="footnote" color="secondaryInk">{`− ${from}     + ${to}`}</MText>
            )}
          </View>
          {title ? <Change label={gt`Title`} {...title} /> : null}
          {cells?.map(({ row, column, ...cell }) => (
            <Change
              key={JSON.stringify([row, column])}
              label={[row, column].join(" · ")}
              {...cell}
            />
          ))}
          {cells ? (
            <MRow
              action
              title={showSource ? gt`Hide Source` : gt`View Source`}
              accessory="none"
              onPress={() => setShowSource(!showSource)}
            />
          ) : null}
          {source?.length === 0 || (cells && !showSource) ? null : !source ||
            source.length > 240 ||
            before.content.length + after.content.length > 32768 ? (
            <>
              <MRow title={gt`Open each source to compare the full text.`} />
              <Source label={from} text={foldArtifactMedia(before.content).text} />
              <Source label={to} text={foldArtifactMedia(after.content).text} />
            </>
          ) : (
            <View style={styles.change}>
              {source.map(({ line, marker, text }) =>
                marker ? (
                  <Line key={line} marker={marker} text={text} />
                ) : (
                  <Context key={line} text={text} />
                ),
              )}
            </View>
          )}
        </MSection>
        {props.children}
      </MGroupedScreen>
    </SourceFont>
  );
}

const styles = StyleSheet.create({
  change: { padding: 16, gap: 6 },
  line: { flexDirection: "row", gap: 8, alignItems: "baseline" },
});
