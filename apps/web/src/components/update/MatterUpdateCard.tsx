/* oxlint-disable shadcn/no-unknown-classes -- the `mud-` classes are matter/update-dialog.css, which loads outside Tailwind. */
import type { MatterWhatsNew } from "@t3tools/shared/matterWhatsNew";
import { T, useGT } from "gt-react";
import { XIcon } from "lucide-react";
import { useId } from "react";
import { createPortal } from "react-dom";

import { Button } from "../ui/button";
import { openMatterUpdate } from "./matterUpdate";
import { MatterUpdateMore } from "./MatterUpdateNotes";

const SHOWN = 3;

/** What the update brought, once, after the restart that installed it. */
export function MatterUpdateCard({
  news,
  onDismiss,
}: {
  readonly news: MatterWhatsNew;
  readonly onDismiss: () => void;
}) {
  const gt = useGT();
  const title = useId();
  const changes = [
    ...(news.main === null ? [] : [{ key: news.main.slug, title: news.main.title }]),
    ...news.changes,
  ].slice(0, SHOWN);
  return createPortal(
    <section className="mud-card mk-pop" aria-labelledby={title}>
      <span aria-hidden className="mud-icon" />
      <div className="mud-card-text">
        <h2 id={title}>
          <T>Matter is up to date</T>
        </h2>
        <ul>
          {changes.map((change) => (
            <li key={change.key}>{change.title}</li>
          ))}
        </ul>
        <MatterUpdateMore
          onToggle={() => {
            onDismiss();
            openMatterUpdate("notes");
          }}
        >
          <T>Everything new</T>
        </MatterUpdateMore>
      </div>
      <Button size="icon-xs" variant="ghost" aria-label={gt`Dismiss`} onClick={onDismiss}>
        <XIcon />
      </Button>
    </section>,
    document.body,
  );
}
