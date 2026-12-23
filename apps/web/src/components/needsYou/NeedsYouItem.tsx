/* oxlint-disable shadcn/no-unknown-classes -- `mk-pill` comes from the Matter kit stylesheet (matter/kit.css), which loads outside Tailwind. */
import { useGT } from "gt-react";
import { ChevronDownIcon } from "lucide-react";
import type { ReactNode } from "react";

import { CardButton } from "../bots/matter/cards/botCardParts";
import { Button } from "../ui/button";
import { Menu, MenuItem, MenuPopup, MenuTrigger } from "../ui/menu";

type SnoozePreset = "hour" | "tomorrow" | "week";

/** Snooze presets: an hour, tomorrow morning, next Monday morning (local time). */
export function snoozeUntil(preset: SnoozePreset, nowMs: number): string {
  if (preset === "hour") return new Date(nowMs + 3_600_000).toISOString();
  const at = new Date(nowMs);
  at.setHours(9, 0, 0, 0);
  at.setDate(at.getDate() + (preset === "tomorrow" ? 1 : (8 - at.getDay()) % 7 || 7));
  return at.toISOString();
}

export function snoozeLabel(until: string, nowMs: number): string {
  const at = new Date(until);
  const today = at.toDateString() === new Date(nowMs).toDateString();
  return at.toLocaleString(undefined, {
    ...(today ? {} : { weekday: "short" }),
    hour: "numeric",
    minute: "2-digit",
  });
}

/** One waiting thing: its line in the list and, while it is the open one, `children` below it. */
export function NeedsYouItem({
  id,
  lead,
  name,
  host,
  age,
  title,
  kind,
  tone,
  detail,
  mono = false,
  selected,
  parked = false,
  onSelect,
  children,
}: {
  readonly id: string;
  /** The mark in the first column: a face, a project's icon or a glyph. */
  readonly lead: ReactNode;
  readonly name: string;
  readonly host: string | null;
  readonly age: string;
  readonly title: string;
  readonly kind: string;
  readonly tone?: "danger" | "warning" | undefined;
  readonly detail: string | null;
  readonly mono?: boolean;
  readonly selected: boolean;
  /** Snoozed or dismissed. */
  readonly parked?: boolean;
  readonly onSelect: () => void;
  readonly children: ReactNode;
}) {
  const detailId = `mbi-${id}`;
  return (
    <li
      data-mbi-item=""
      data-mbi-key={id}
      data-selected={selected ? "" : undefined}
      data-snoozed={parked ? "" : undefined}
    >
      <button
        type="button"
        data-mbi-row=""
        aria-expanded={selected}
        aria-controls={selected ? detailId : undefined}
        onClick={onSelect}
        onKeyDown={(event) => {
          // Space opens the row; Enter is the page's primary action.
          if (event.key !== " ") return;
          event.preventDefault();
          onSelect();
        }}
      >
        <span data-mbi-avatar="" aria-hidden>
          {lead}
        </span>
        <span data-mbi-text="">
          <span data-mbi-line="">
            <span data-mbi-bot="">{name}</span>
            {host ? <span data-mbi-host="">{host}</span> : null}
            <span data-mbi-age="">{age}</span>
          </span>
          <span data-mbi-title="" dir="auto">
            {title}
          </span>
          <span data-mbi-line="">
            <span className="mk-pill" data-mbi-kind="" data-tone={tone}>
              {kind}
            </span>
            {detail ? (
              <span data-mbi-detail-line="" data-mbi-mono={mono ? "" : undefined} dir="auto">
                {detail}
              </span>
            ) : null}
          </span>
        </span>
      </button>
      {selected ? (
        <div data-mbi-detail="" id={detailId}>
          {children}
        </div>
      ) : null}
    </li>
  );
}

/** The open row's one bar: `leading`, then the utilities, any other answer and the default
 * rightmost, as a Mac alert orders them. */
export function NeedsYouActions({
  leading,
  children,
}: {
  readonly leading?: ReactNode;
  readonly children: ReactNode;
}) {
  return (
    <div data-mbi-actions="">
      {leading}
      <span data-mbi-spacer="" />
      {children}
    </div>
  );
}

/** Snooze or Wake, as a push button or, inside a card's footer, as one of its buttons. */
export function SnoozeButton({
  snoozed,
  onSnooze,
  card = false,
}: {
  readonly snoozed: boolean;
  readonly onSnooze: (until: string | null) => void;
  readonly card?: boolean;
}) {
  const gt = useGT();
  const pick = (preset: SnoozePreset) => onSnooze(snoozeUntil(preset, Date.now()));
  if (snoozed)
    return card ? (
      <CardButton variant="secondary" onClick={() => onSnooze(null)}>
        {gt`Wake`}
      </CardButton>
    ) : (
      <Button variant="outline" size="sm" onClick={() => onSnooze(null)}>
        {gt`Wake`}
      </Button>
    );
  return (
    <Menu>
      {/* The trigger keeps the button's slot, so Native Mac draws it as the same push button. */}
      <MenuTrigger
        {...(card
          ? { "data-mbc-button": "secondary" }
          : { "data-slot": "button", render: <Button variant="outline" size="sm" /> })}
      >
        {gt`Snooze`}
        <ChevronDownIcon aria-hidden />
      </MenuTrigger>
      <MenuPopup align="end">
        <MenuItem onClick={() => pick("hour")}>{gt`For an hour`}</MenuItem>
        <MenuItem onClick={() => pick("tomorrow")}>{gt`Until tomorrow`}</MenuItem>
        <MenuItem onClick={() => pick("week")}>{gt`Until next week`}</MenuItem>
      </MenuPopup>
    </Menu>
  );
}
