// oxlint-disable effecttsgo/global-date -- Pure calendar arithmetic on epoch milliseconds and ISO strings.
import { addDays, isTimeZone, weekday, zonedToUtc, type WallTime } from "./calendarTime.ts";
import type { CalendarEvent } from "./calendarTypes.ts";

/** A read-only .ics feed: its name and the events (and repeats) overlapping a range. */
interface Property {
  readonly name: string;
  readonly params: Readonly<Record<string, string>>;
  readonly value: string;
}

const unfold = (text: string) =>
  text
    .replace(/\r\n/g, "\n")
    .replace(/\n[ \t]/g, "")
    .split("\n");

function property(line: string): Property | undefined {
  // The value starts at the first colon outside a quoted parameter.
  let quoted = false;
  let split = -1;
  for (let i = 0; i < line.length; i++) {
    const c = line[i];
    if (c === '"') quoted = !quoted;
    else if (c === ":" && !quoted) {
      split = i;
      break;
    }
  }
  if (split < 1) return;
  const [name = "", ...rest] = line.slice(0, split).split(";");
  const params: Record<string, string> = {};
  for (const param of rest) {
    const eq = param.indexOf("=");
    if (eq > 0)
      params[param.slice(0, eq).toUpperCase()] = param.slice(eq + 1).replace(/^"|"$/g, "");
  }
  return { name: name.toUpperCase(), params, value: line.slice(split + 1) };
}

const unescape = (value: string) =>
  value.replace(/\\([;,nN])/g, (_, c: string) => (c === "n" || c === "N" ? "\n" : c));

/** "Europe/Berlin", or the IANA name at the end of a vendor TZID; undefined when unknown. */
function zoneOf(tzid: string | undefined, fallback: string): string {
  if (!tzid) return fallback;
  const candidates = [
    tzid,
    tzid.split("/").slice(-2).join("/"),
    tzid.split("/").slice(-3).join("/"),
  ];
  return candidates.find((zone) => zone.includes("/") && isTimeZone(zone)) ?? fallback;
}

interface Stamp {
  readonly ms: number;
  readonly allDay: boolean;
  /** The wall time and zone the value was written in, for repeats across DST. */
  readonly wall: WallTime;
  readonly zone: string;
}

function stamp(p: Property | undefined, fallbackZone: string): Stamp | undefined {
  if (!p) return;
  const match = /^(\d{4})(\d{2})(\d{2})(?:T(\d{2})(\d{2})(\d{2})(Z)?)?$/.exec(p.value.trim());
  if (!match) return;
  const [, y, mo, d, h, mi, s, z] = match;
  const wall = {
    year: Number(y),
    month: Number(mo),
    day: Number(d),
    hour: Number(h ?? 0),
    minute: Number(mi ?? 0),
    second: Number(s ?? 0),
  };
  if (h === undefined || p.params.VALUE === "DATE")
    return { ms: Date.UTC(wall.year, wall.month - 1, wall.day), allDay: true, wall, zone: "UTC" };
  const zone = z ? "UTC" : zoneOf(p.params.TZID, fallbackZone);
  return { ms: zonedToUtc(wall, zone), allDay: false, wall, zone };
}

function duration(value: string): number | undefined {
  const m = /^([+-])?P(?:(\d+)W)?(?:(\d+)D)?(?:T(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?)?$/.exec(
    value.trim(),
  );
  if (!m) return;
  const [, sign, w, d, h, mi, s] = m;
  const ms =
    ((Number(w ?? 0) * 7 + Number(d ?? 0)) * 86400 +
      Number(h ?? 0) * 3600 +
      Number(mi ?? 0) * 60 +
      Number(s ?? 0)) *
    1000;
  return sign === "-" ? -ms : ms;
}

const DAYS = ["SU", "MO", "TU", "WE", "TH", "FR", "SA"];
const MAX_STEPS = 20_000;

/** The starts of a repeat, as wall times in the event's zone (so 9:00 stays 9:00 across DST). */
function* repeats(rule: string, first: Stamp): Generator<WallTime> {
  const parts = Object.fromEntries(
    rule.split(";").map((part) => {
      const [key = "", value = ""] = part.split("=");
      return [key.toUpperCase(), value.toUpperCase()];
    }),
  );
  const freq = parts.FREQ;
  const interval = Math.max(1, Number(parts.INTERVAL ?? 1) || 1);
  const count = parts.COUNT ? Number(parts.COUNT) : Infinity;
  const until = parts.UNTIL
    ? stamp({ name: "UNTIL", params: {}, value: parts.UNTIL }, first.zone)
    : undefined;
  const byDay = (parts.BYDAY ?? "")
    .split(",")
    .map((day) => DAYS.indexOf(day.slice(-2)))
    .filter((day) => day >= 0);
  let emitted = 0;
  const ok = (wall: WallTime) => {
    const ms = first.allDay
      ? Date.UTC(wall.year, wall.month - 1, wall.day)
      : zonedToUtc(wall, first.zone);
    return !until || ms <= until.ms + (until.allDay ? 86_399_000 : 0);
  };
  for (let step = 0; step < MAX_STEPS && emitted < count; step++) {
    let candidates: WallTime[];
    if (freq === "DAILY") candidates = [addDays(first.wall, step * interval)];
    else if (freq === "WEEKLY") {
      const weekStart = addDays(first.wall, step * interval * 7 - weekday(first.wall));
      const days = byDay.length ? byDay : [weekday(first.wall)];
      candidates = [...days].sort((a, b) => a - b).map((day) => addDays(weekStart, day));
    } else if (freq === "MONTHLY" || freq === "YEARLY") {
      const months = freq === "MONTHLY" ? step * interval : step * interval * 12;
      const total = first.wall.month - 1 + months;
      const wall = {
        ...first.wall,
        year: first.wall.year + Math.floor(total / 12),
        month: (total % 12) + 1,
      };
      // A day the month doesn't have is skipped, as RFC 5545 says.
      const real = new Date(Date.UTC(wall.year, wall.month - 1, wall.day));
      candidates = real.getUTCDate() === wall.day ? [wall] : [];
    } else return;
    for (const wall of candidates) {
      const before =
        Date.UTC(wall.year, wall.month - 1, wall.day) <
        Date.UTC(first.wall.year, first.wall.month - 1, first.wall.day);
      if (before) continue;
      if (!ok(wall) || emitted >= count) return;
      emitted++;
      yield wall;
    }
  }
}

export interface IcsFeed {
  readonly name?: string;
  readonly events: (from: number, to: number) => CalendarEvent[];
}

const MAX_EVENTS = 1_000;

export function parseIcs(text: string): IcsFeed {
  const lines = unfold(text);
  if (!lines.some((line) => line.trim().toUpperCase() === "BEGIN:VCALENDAR"))
    throw new Error("Not an iCalendar file.");
  let name: string | undefined;
  let fallbackZone = "UTC";
  const raw: Property[][] = [];
  let current: Property[] | null = null;
  let depth = 0;
  for (const line of lines) {
    const p = property(line);
    if (!p) continue;
    if (p.name === "BEGIN") {
      if (p.value.toUpperCase() === "VEVENT" && depth === 0) current = [];
      else if (current) depth++;
      continue;
    }
    if (p.name === "END") {
      if (current && depth > 0) depth--;
      else if (current && p.value.toUpperCase() === "VEVENT") {
        raw.push(current);
        current = null;
      }
      continue;
    }
    if (current) {
      if (depth === 0) current.push(p);
    } else if (p.name === "X-WR-CALNAME") name = unescape(p.value).trim() || undefined;
    else if (p.name === "X-WR-TIMEZONE" && isTimeZone(p.value.trim()))
      fallbackZone = p.value.trim();
  }
  // An edited instance (RECURRENCE-ID) replaces the repeat it names.
  const overridden = new Map<string, Set<number>>();
  for (const props of raw) {
    const get = (n: string) => props.find((p) => p.name === n);
    const uid = get("UID")?.value;
    const at = stamp(get("RECURRENCE-ID"), fallbackZone);
    if (uid && at) {
      const set = overridden.get(uid) ?? new Set<number>();
      set.add(at.ms);
      overridden.set(uid, set);
    }
  }
  return {
    ...(name ? { name } : {}),
    events(from, to) {
      const out: CalendarEvent[] = [];
      for (const props of raw) {
        const get = (n: string) => props.find((p) => p.name === n);
        if (get("STATUS")?.value.toUpperCase() === "CANCELLED") continue;
        const start = stamp(get("DTSTART"), fallbackZone);
        if (!start) continue;
        const end = stamp(get("DTEND"), fallbackZone);
        const length = end
          ? end.ms - start.ms
          : get("DURATION")
            ? (duration(get("DURATION")?.value ?? "") ?? 0)
            : start.allDay
              ? 86_400_000
              : 0;
        const uid = get("UID")?.value;
        const title = unescape(get("SUMMARY")?.value ?? "").trim() || "Busy";
        const location = unescape(get("LOCATION")?.value ?? "").trim();
        const busy = get("TRANSP")?.value.toUpperCase() !== "TRANSPARENT";
        const skip = new Set<number>(get("RECURRENCE-ID") ? [] : (overridden.get(uid ?? "") ?? []));
        for (const p of props.filter((q) => q.name === "EXDATE"))
          for (const value of p.value.split(",")) {
            const at = stamp({ ...p, value }, start.zone === "UTC" ? fallbackZone : start.zone);
            if (at) skip.add(at.ms);
          }
        const push = (ms: number) => {
          if (skip.has(ms) || ms >= to || ms + Math.max(length, 1) <= from) return;
          const iso = (t: number) =>
            start.allDay ? new Date(t).toISOString().slice(0, 10) : new Date(t).toISOString();
          out.push({
            ...(uid ? { id: uid } : {}),
            title,
            start: iso(ms),
            end: iso(ms + length),
            allDay: start.allDay,
            ...(location ? { location } : {}),
            busy,
          });
        };
        const rule = get("RRULE")?.value;
        if (!rule || get("RECURRENCE-ID")) push(start.ms);
        else
          for (const wall of repeats(rule, start)) {
            const ms = start.allDay
              ? Date.UTC(wall.year, wall.month - 1, wall.day)
              : zonedToUtc(wall, start.zone);
            if (ms >= to) break;
            push(ms);
            if (out.length >= MAX_EVENTS) break;
          }
        if (out.length >= MAX_EVENTS) break;
      }
      return out.sort((a, b) => Date.parse(a.start) - Date.parse(b.start));
    },
  };
}
