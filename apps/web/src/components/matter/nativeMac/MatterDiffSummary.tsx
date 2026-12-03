import { useGT, plural, part } from "gt-react";

import { formatCompactDiffCount } from "../../chat/DiffStatLabel";

/** The diff toolbar's summary of the change beside its picker ("3 files +14 −3", in upstream's order); Native Mac
    shows it in place of the counts at the toolbar's right edge (matter/native-panel.css). The
    count and the totals cover the same files: the whole git selection, else every parsed file. */
function MatterDiffSummary(props: {
  files: number;
  stat: { additions: number; deletions: number };
}) {
  const gt = useGT();
  if (props.files === 0) return null;
  const { additions, deletions } = props.stat;
  return (
    <span
      data-matter-diff-summary
      role="group"
      aria-label={gt`${plural(
        { files: props.files },
        { one: part`${{ files: props.files }} file`, other: part`${{ files: props.files }} files` },
      )}, ${{ additions }} additions, ${{ deletions }} deletions`}
    >
      <span aria-hidden="true">
        {gt`${plural(
          { files: props.files },
          {
            one: part`${{ files: props.files }} file`,
            other: part`${{ files: props.files }} files`,
          },
        )}`}
      </span>
      <span aria-hidden="true" data-stat className="text-diff-addition-foreground">
        +{formatCompactDiffCount(additions)}
      </span>
      <span aria-hidden="true" data-stat className="text-diff-deletion-foreground">
        −{formatCompactDiffCount(deletions)}
      </span>
    </span>
  );
}

/** Tests keep upstream's toolbar. */
export const MatterDiffSummaryHook =
  import.meta.env.MODE === "test" ? () => null : MatterDiffSummary;
