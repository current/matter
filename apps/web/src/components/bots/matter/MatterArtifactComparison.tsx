import type { MatterBotArtifactDetail } from "@t3tools/contracts";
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

function SourceChanges({ source }: Pick<Comparison, "source">) {
  const gt = useGT();
  if (!source)
    return (
      <p className="text-sm">
        <T>
          These versions are too different for a quick comparison. Open each version to review it.
        </T>
      </p>
    );
  const added = gt({ context: "diff line, read by screen readers" })`Added`;
  const removed = gt({ context: "diff line, read by screen readers" })`Removed`;
  return (
    <div className="space-y-3">
      <p className="text-sm text-muted-foreground">
        <T>Removed lines start with − and additions start with +.</T>
      </p>
      <pre className="rounded-lg border bg-muted/30 py-2 font-mono text-xs leading-relaxed whitespace-pre-wrap wrap-anywhere">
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
            <span key={line} className="block ps-7 pe-3 text-muted-foreground">
              {text}
            </span>
          ),
        )}
      </pre>
    </div>
  );
}

function Changes({ before, after }: Pair) {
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
      {cells ? (
        <details className="space-y-3">
          <summary className="w-fit cursor-pointer text-sm text-muted-foreground hover:text-foreground">{gt`Source`}</summary>
          <SourceChanges source={source} />
        </details>
      ) : source?.length === 0 ? null : (
        <SourceChanges source={source} />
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
          <DialogPanel>{open ? <Changes before={before} after={after} /> : null}</DialogPanel>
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
