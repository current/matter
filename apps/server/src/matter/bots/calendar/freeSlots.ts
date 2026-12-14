// oxlint-disable effecttsgo/global-date -- Pure calendar arithmetic on epoch milliseconds and ISO strings.
import { addDays, wallTime, weekday, zonedToUtc } from "./calendarTime.ts";
import type { CalendarEvent } from "./calendarTypes.ts";

export interface FreeSlotQuery {
  readonly from: number;
  readonly to: number;
  readonly durationMinutes: number;
  readonly timeZone: string;
  /** "09:00" and "17:00" in `timeZone`. */
  readonly dayStart: string;
  readonly dayEnd: string;
  readonly weekdaysOnly: boolean;
  readonly limit: number;
}

const STEP_MS = 30 * 60_000;
const PER_DAY = 3;

const hm = (value: string) => {
  const [h = "0", m = "0"] = value.split(":");
  return { hour: Number(h), minute: Number(m) };
};

/** Busy time as merged [start, end) ranges; an all-day event blocks its whole day in `timeZone`. */
export function busyRanges(events: ReadonlyArray<CalendarEvent>, timeZone: string) {
  const ranges: Array<[number, number]> = [];
  for (const event of events) {
    if (!event.busy) continue;
    if (event.allDay) {
      const [y = 0, m = 1, d = 1] = event.start.split("-").map(Number);
      const [ey = 0, em = 1, ed = 1] = event.end.split("-").map(Number);
      const zero = { hour: 0, minute: 0, second: 0 };
      ranges.push([
        zonedToUtc({ year: y, month: m, day: d, ...zero }, timeZone),
        zonedToUtc({ year: ey, month: em, day: ed, ...zero }, timeZone),
      ]);
    } else ranges.push([Date.parse(event.start), Date.parse(event.end)]);
  }
  ranges.sort((a, b) => a[0] - b[0]);
  const merged: Array<[number, number]> = [];
  for (const [s, e] of ranges) {
    if (!Number.isFinite(s) || !Number.isFinite(e) || e <= s) continue;
    const last = merged.at(-1);
    if (last && s <= last[1]) last[1] = Math.max(last[1], e);
    else merged.push([s, e]);
  }
  return merged;
}

/**
 * Open times of `durationMinutes` inside working hours, on half hours, a few per day so the
 * choices spread across the range.
 */
export function freeSlots(busy: ReadonlyArray<readonly [number, number]>, query: FreeSlotQuery) {
  const length = query.durationMinutes * 60_000;
  const slots: Array<{ start: string; end: string }> = [];
  const open = hm(query.dayStart);
  const close = hm(query.dayEnd);
  let day = { ...wallTime(query.from, query.timeZone), hour: 0, minute: 0, second: 0 };
  for (let i = 0; i < 62 && slots.length < query.limit; i++, day = addDays(day, 1)) {
    const dayStart = zonedToUtc({ ...day, ...open }, query.timeZone);
    if (dayStart >= query.to) break;
    if (query.weekdaysOnly && (weekday(day) === 0 || weekday(day) === 6)) continue;
    const windowStart = Math.max(dayStart, query.from);
    const windowEnd = Math.min(zonedToUtc({ ...day, ...close }, query.timeZone), query.to);
    let t = dayStart + Math.ceil((windowStart - dayStart) / STEP_MS) * STEP_MS;
    let today = 0;
    while (t + length <= windowEnd && today < PER_DAY && slots.length < query.limit) {
      const clash = busy.find(([s, e]) => s < t + length && e > t);
      if (clash) {
        t = dayStart + Math.ceil((clash[1] - dayStart) / STEP_MS) * STEP_MS;
        continue;
      }
      slots.push({ start: new Date(t).toISOString(), end: new Date(t + length).toISOString() });
      today++;
      // Spread a day's picks out: the next one at least two hours later.
      t += Math.max(length, 4 * STEP_MS);
    }
  }
  return slots;
}
