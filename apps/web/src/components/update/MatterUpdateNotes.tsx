/* oxlint-disable shadcn/no-unknown-classes -- the `mud-` classes are matter/update-dialog.css, which loads outside Tailwind. */
import { type MatterWhatsNew, matterWhatsNewPictureUrl } from "@t3tools/shared/matterWhatsNew";
import { T } from "gt-react";
import { ChevronRightIcon } from "lucide-react";
import { type ReactNode, useState } from "react";

import { useTheme } from "../../hooks/useTheme";

/** The picture, then what the caller says about it, then every other change. */
export function MatterUpdateNotes({
  notes,
  other,
  children,
}: {
  readonly notes: MatterWhatsNew | null;
  /** The list comes after a main change, so it is what else is new. */
  readonly other: boolean;
  readonly children?: ReactNode;
}) {
  const { resolvedTheme } = useTheme();
  const url = notes?.main ? matterWhatsNewPictureUrl(notes.main, resolvedTheme) : null;
  const [missing, setMissing] = useState<string | null>(null);
  return (
    <>
      {url === null || missing === url ? null : (
        <div className="mud-picture">
          <img
            src={url}
            alt=""
            draggable={false}
            referrerPolicy="no-referrer"
            onError={() => setMissing(url)}
          />
        </div>
      )}
      {children}
      {notes === null || notes.changes.length === 0 ? null : (
        <section className="mud-changes">
          <h3>{other ? <T>Also new</T> : <T>What’s new</T>}</h3>
          <ul>
            {notes.changes.map((change) => (
              <li key={change.key}>{change.title}</li>
            ))}
          </ul>
        </section>
      )}
    </>
  );
}

export function MatterUpdateMore({
  open,
  controls,
  onToggle,
  children,
}: {
  readonly open?: boolean;
  readonly controls?: string;
  readonly onToggle: () => void;
  readonly children: ReactNode;
}) {
  return (
    <button
      type="button"
      className="mud-more"
      aria-expanded={open}
      aria-controls={controls}
      onClick={onToggle}
    >
      {children}
      <ChevronRightIcon aria-hidden />
    </button>
  );
}
