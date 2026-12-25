// Geist's advance widths in ems, rounded up, so words estimated to fit do.
function charWidth(char: string): number {
  if (/[\s.,:;'’|iIjl·]/u.test(char)) return 0.3;
  if (/[frt()\-/]/u.test(char)) return 0.42;
  if (/[mwMW@—…]/u.test(char)) return 0.9;
  if (/[A-Z0-9_&%+#]/u.test(char)) return 0.68;
  return char.charCodeAt(0) < 0x250 ? 0.59 : 1;
}

/** A line's width in ems, on the wide side, for a layout that has to be right as it first draws. */
export function textEms(text: string): number {
  let ems = 0;
  for (const char of text) ems += charWidth(char);
  return ems;
}

/** A title's and a trailing time's sizes, the gap before each part after the title, and a mark. */
const TITLE = 17;
const TIME = 13;
const GAP = 6;
const MARK = 13;
const SEMIBOLD = 1.05;

/** Whether a row's title is whole beside its time, in `room` points. */
export function titleFitsBesideTime(row: {
  readonly title: string;
  readonly unread: boolean;
  readonly marks: number;
  readonly time: string;
  /** A clock that grows by a digit doesn't move. */
  readonly ticks: boolean;
  readonly room: number;
  readonly textScale: number;
}): boolean {
  const title = textEms(row.title) * TITLE * (row.unread ? SEMIBOLD : 1);
  const time = Math.max(textEms(row.time), row.ticks ? textEms("59m") : 0) * TIME;
  return (title + time + row.marks * MARK) * row.textScale + (row.marks + 1) * GAP <= row.room;
}
