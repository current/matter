import type { MatterBotArtifactDetail } from "@t3tools/contracts";
import { diffLines } from "diff";
import { T, useGT } from "gt-react";
import { useState } from "react";
import { Button } from "../../ui/button";
import {
  Dialog,
  DialogClose,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogPanel,
  DialogPopup,
  DialogTitle,
} from "../../ui/dialog";

type Pair = { before: MatterBotArtifactDetail; after: MatterBotArtifactDetail };

function numberChanges<T extends { count: number }>(changes: readonly T[]) {
  let line = 1;
  return changes.map((part) => {
    const firstLine = line;
    line += part.count;
    return { firstLine, part };
  });
}

function Changes({ before, after }: Pair) {
  const changes = diffLines(
    before.title + "\n\n" + before.content,
    after.title + "\n\n" + after.content,
    { maxEditLength: 640, timeout: 50 },
  );
  if (!changes)
    return (
      <p className="text-sm">
        <T>
          These versions are too different for a quick comparison. Open each version to review it.
        </T>
      </p>
    );
  if (!changes.some((part) => part.added || part.removed))
    return (
      <p className="text-sm">
        <T>Both versions have the same title and content.</T>
      </p>
    );
  return (
    <pre className="rounded-lg border bg-muted/30 py-2 font-mono text-xs leading-relaxed whitespace-pre-wrap wrap-anywhere">
      {numberChanges(changes).map(({ part, firstLine }) => {
        const mark = part.added ? "+" : part.removed ? "−" : " ";
        return (
          <span
            key={firstLine}
            className={
              part.added
                ? "block bg-diff-addition/10 text-diff-addition-foreground"
                : part.removed
                  ? "block bg-diff-deletion/10 text-diff-deletion-foreground"
                  : "block text-muted-foreground"
            }
          >
            {part.value
              .replace(/\n$/, "")
              .split("\n")
              .map((line) => " " + mark + " " + line)
              .join("\n")}
          </span>
        );
      })}
    </pre>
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
            <DialogDescription>
              <T>Removed lines start with − and additions start with +.</T>
            </DialogDescription>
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
