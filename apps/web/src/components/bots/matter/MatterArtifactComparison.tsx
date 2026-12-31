import type { MatterBotArtifactDetail } from "@t3tools/contracts/matterBotArtifacts";
import { foldArtifactMedia } from "@t3tools/shared/matterArtifactMedia";
import type { ArtifactRevision } from "@t3tools/shared/matterArtifactComparison";
import { T, useGT } from "gt-react";
import { useState, type ReactNode } from "react";
import { Button } from "../../ui/button";
import {
  Dialog,
  DialogClose,
  DialogFooter,
  DialogHeader,
  DialogPanel,
  DialogPopup,
  DialogTitle,
} from "../../ui/dialog";
import { compareArtifactRevisions } from "./matterArtifactComparison.logic";

type Pair = { before: MatterBotArtifactDetail; after: MatterBotArtifactDetail };
type Comparison = ReturnType<typeof compareArtifactRevisions>;

function ChangeRow({ label, before, after }: { label: ReactNode; before: string; after: string }) {
  const gt = useGT();
  const empty = <i>{gt`Empty`}</i>;
  const removed = gt({ context: "diff line, read by screen readers" })`Removed`;
  const added = gt({ context: "diff line, read by screen readers" })`Added`;
  return (
    <div className="flex flex-wrap items-baseline justify-between gap-x-6 gap-y-1 px-3 py-2.5 wrap-anywhere">
      <dt className="font-medium">{label}</dt>
      <dd className="flex min-w-0 items-baseline gap-2 whitespace-pre-wrap tabular-nums">
        <span className="sr-only select-none">{removed} </span>
        <bdi className="text-diff-deletion-foreground">{before || empty}</bdi>
        <span className="shrink-0 text-muted-foreground" aria-hidden>
          →
        </span>
        <span className="sr-only select-none">{added} </span>
        <bdi className="font-medium text-diff-addition-foreground">{after || empty}</bdi>
      </dd>
    </div>
  );
}

function Unchanged({ text }: { text: string }) {
  const gt = useGT();
  const lines = text.split("\n");
  if (lines.length <= 12) return text;
  return (
    <>
      {lines.slice(0, 3).join("\n")}
      <details>
        <summary className="w-fit cursor-pointer hover:text-foreground">
          {gt`Show unchanged lines`}
        </summary>
        {lines.slice(3, -3).join("\n")}
      </details>
      {lines.slice(-3).join("\n")}
    </>
  );
}

function SourceChanges({
  source,
  draft,
}: {
  source: NonNullable<Comparison["source"]>;
  draft: boolean;
}) {
  const gt = useGT();
  const added = gt({ context: "diff line, read by screen readers" })`Added`;
  const removed = gt({ context: "diff line, read by screen readers" })`Removed`;
  return (
    <div className="space-y-3">
      <p className="text-sm text-muted-foreground">
        {draft
          ? gt`− Only in the saved version · + Only in your draft`
          : gt`Removed lines start with − and additions start with +.`}
      </p>
      <div className="rounded-lg border bg-muted/30 py-2 font-mono text-xs leading-relaxed whitespace-pre-wrap wrap-anywhere select-text">
        {source.map(({ line, marker, text }) =>
          marker ? (
            <span
              key={line}
              className={
                marker === "+"
                  ? "flex bg-diff-addition/10 pe-3 text-diff-addition-foreground"
                  : "flex bg-diff-deletion/10 pe-3 text-diff-deletion-foreground"
              }
            >
              <span className="w-7 shrink-0 text-center select-none" aria-hidden>
                {marker}
              </span>
              <span className="sr-only select-none">{marker === "+" ? added : removed} </span>
              <span className="min-w-0">{text}</span>
            </span>
          ) : (
            <div key={line} className="ps-7 pe-3 text-muted-foreground">
              <Unchanged text={text} />
            </div>
          ),
        )}
      </div>
    </div>
  );
}

export function ArtifactChanges({
  before,
  after,
  draft = false,
}: {
  before: ArtifactRevision;
  after: ArtifactRevision;
  draft?: boolean;
}) {
  const gt = useGT();
  const { title, cells, source } = compareArtifactRevisions(before, after);
  if (!title && source?.length === 0)
    return (
      <p className="text-sm">
        <T>Both versions have the same title and content.</T>
      </p>
    );
  return (
    <>
      {title || cells ? (
        <dl className="divide-y rounded-lg border text-sm">
          {title ? <ChangeRow label={gt`Title`} {...title} /> : null}
          {cells?.map(({ row, column, before, after }) => (
            <ChangeRow
              key={JSON.stringify([row, column])}
              label={
                <>
                  <bdi>{row}</bdi>
                  <span className="font-normal text-muted-foreground">
                    {" "}
                    · <bdi>{column}</bdi>
                  </span>
                </>
              }
              before={before}
              after={after}
            />
          ))}
        </dl>
      ) : null}
      {!source ? (
        <div className="space-y-3 text-sm">
          <p>
            <T>
              These changes are too large to compare line by line. Review the full source below.
            </T>
          </p>
          {[
            {
              side: "before",
              label: draft ? gt`Saved version` : gt`Earlier version`,
              revision: before,
            },
            { side: "after", label: draft ? gt`Your draft` : gt`Newer version`, revision: after },
          ].map(({ side, label, revision }) => (
            <details key={side} className="space-y-2">
              <summary className="w-fit cursor-pointer font-medium">{label}</summary>
              <pre className="rounded-lg border bg-muted/30 p-3 font-mono text-xs leading-relaxed whitespace-pre-wrap wrap-anywhere select-text">
                {foldArtifactMedia(revision.content).text || <i>{gt`Empty`}</i>}
              </pre>
            </details>
          ))}
        </div>
      ) : cells ? (
        <details className="space-y-3">
          <summary className="w-fit cursor-pointer text-sm text-muted-foreground hover:text-foreground">{gt`Source`}</summary>
          <SourceChanges source={source} draft={draft} />
        </details>
      ) : source.length === 0 ? null : (
        <SourceChanges source={source} draft={draft} />
      )}
    </>
  );
}

export function MatterArtifactComparison({ before, after }: Pair) {
  const [open, setOpen] = useState(false);
  const gt = useGT();
  return (
    <>
      <Button size="xs" variant="ghost" onClick={() => setOpen(true)}>
        <T>Compare</T>
      </Button>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogPopup className="max-w-2xl">
          <DialogHeader>
            <DialogTitle>{gt`Version ${{ older: before.version }} → Version ${{ newer: after.version }}`}</DialogTitle>
          </DialogHeader>
          <DialogPanel>
            {open ? <ArtifactChanges before={before} after={after} /> : null}
          </DialogPanel>
          <DialogFooter>
            <DialogClose render={<Button variant="outline" />}>
              <T>Done</T>
            </DialogClose>
          </DialogFooter>
        </DialogPopup>
      </Dialog>
    </>
  );
}
