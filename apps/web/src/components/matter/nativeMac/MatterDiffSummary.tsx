import { useGT, plural, part, n } from "gt-react";

import { useFormattingLocale } from "~/i18n/I18nProvider";

import { formatCompactDiffCount } from "../../chat/DiffStatLabel";

/** The diff toolbar's summary of the change beside its picker ("3 files +14 −3", in upstream's order); Native Mac
    shows it in place of the counts at the toolbar's right edge (matter/native-panel.css). The
    count and the totals cover the same files: the whole git selection, else every parsed file. */
function MatterDiffSummary(props: {
  files: number;
  stat: { additions: number; deletions: number };
}) {
  const gt = useGT();
  const decimal = new Intl.NumberFormat(useFormattingLocale(), { maximumFractionDigits: 1 });
  if (props.files === 0) return null;
  const { additions, deletions } = props.stat;
  return (
    <span
      data-matter-diff-summary
      role="group"
      aria-label={gt`${plural(
        { files: props.files },
        { one: part`${n} file`, other: part`${n} files` },
      )}, ${plural({ additions }, { one: part`${{ additions }} addition`, other: part`${{ additions }} additions` })}, ${plural({ deletions }, { one: part`${{ deletions }} deletion`, other: part`${{ deletions }} deletions` })}`}
    >
      <span aria-hidden="true">
        {gt`${plural(
          { files: props.files },
          {
            one: part`${n} file`,
            other: part`${n} files`,
          },
        )}`}
      </span>
      <span aria-hidden="true" data-stat className="text-diff-addition-foreground">
        +{formatCompactDiffCount(additions, decimal)}
      </span>
      <span aria-hidden="true" data-stat className="text-diff-deletion-foreground">
        −{formatCompactDiffCount(deletions, decimal)}
      </span>
    </span>
  );
}

/** Tests keep upstream's toolbar. */
export const MatterDiffSummaryHook =
  import.meta.env.MODE === "test" ? () => null : MatterDiffSummary;
