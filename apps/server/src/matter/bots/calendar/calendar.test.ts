// oxlint-disable effecttsgo/global-date -- Fixtures are plain ISO instants.
import { describe, expect, it } from "@effect/vitest";
import { calendarAccount, calendarEvents, createCalendarEvent } from "./calendarConnector.ts";
import { zonedToUtc } from "./calendarTime.ts";
import { busyRanges, freeSlots } from "./freeSlots.ts";
import { parseIcs } from "./icsCalendar.ts";
import { fakeCalendar } from "./testkit/fakeCalendar.ts";

const ms = (iso: string) => Date.parse(iso);

describe("ics feeds", () => {
  const feed = parseIcs(
    [
      "BEGIN:VCALENDAR",
      "X-WR-CALNAME:Team",
      "X-WR-TIMEZONE:America/Chicago",
      "BEGIN:VTIMEZONE",
      "TZID:America/Chicago",
      "BEGIN:STANDARD",
      "DTSTART:19701101T020000",
      "END:STANDARD",
      "END:VTIMEZONE",
      "BEGIN:VEVENT",
      "UID:standup",
      "SUMMARY:Stand\\, up",
      "DTSTART;TZID=America/Chicago:20261026T090000",
      "DTEND;TZID=America/Chicago:20261026T093000",
      "RRULE:FREQ=WEEKLY;BYDAY=MO,WE;COUNT=6",
      "EXDATE;TZID=America/Chicago:20261028T090000",
      "END:VEVENT",
      "BEGIN:VEVENT",
      "UID:standup",
      "RECURRENCE-ID;TZID=America/Chicago:20261102T090000",
      "SUMMARY:Stand up (moved)",
      "DTSTART;TZID=America/Chicago:20261102T110000",
      "DTEND;TZID=America/Chicago:20261102T113000",
      "END:VEVENT",
      "BEGIN:VEVENT",
      "UID:offsite",
      "SUMMARY:Offsite",
      "DTSTART;VALUE=DATE:20261106",
      "DTEND;VALUE=DATE:20261107",
      "TRANSP:TRANSPARENT",
      "END:VEVENT",
      "BEGIN:VEVENT",
      "UID:long",
      "SUMMARY:Long",
      "LOCATION:Room 4",
      " B",
      "DTSTART:20261103T150000Z",
      "DURATION:PT2H",
      "END:VEVENT",
      "END:VCALENDAR",
    ].join("\r\n"),
  );

  it("names the feed and expands repeats in the event's zone across DST", () => {
    expect(feed.name).toBe("Team");
    const events = feed.events(ms("2026-10-25T00:00:00Z"), ms("2026-11-10T00:00:00Z"));
    const standups = events.filter((e) => e.id === "standup").map((e) => [e.title, e.start]);
    // Chicago is UTC-5 until Nov 1 and UTC-6 after: 09:00 stays 09:00, the Wednesday is
    // excluded and Monday Nov 2 is replaced by its moved copy.
    expect(standups).toEqual([
      ["Stand, up", "2026-10-26T14:00:00.000Z"],
      ["Stand up (moved)", "2026-11-02T17:00:00.000Z"],
      ["Stand, up", "2026-11-04T15:00:00.000Z"],
      ["Stand, up", "2026-11-09T15:00:00.000Z"],
    ]);
    const long = events.find((e) => e.id === "long");
    expect(long).toMatchObject({
      end: "2026-11-03T17:00:00.000Z",
      location: "Room 4B",
      busy: true,
    });
    expect(events.find((e) => e.id === "offsite")).toMatchObject({
      allDay: true,
      start: "2026-11-06",
      busy: false,
    });
  });

  it.each([
    // The third Thursday, and the last Friday.
    ["20261015", "FREQ=MONTHLY;BYDAY=3TH", ["2026-10-15", "2026-11-19", "2026-12-17"]],
    ["20261030", "FREQ=MONTHLY;BYDAY=-1FR", ["2026-10-30", "2026-11-27", "2026-12-25"]],
    // Every workday, as Outlook writes it: Friday the 30th, then Monday.
    [
      "20261029",
      "FREQ=DAILY;COUNT=4;BYDAY=MO,TU,WE,TH,FR",
      ["2026-10-29", "2026-10-30", "2026-11-02", "2026-11-03"],
    ],
    // The last weekday, as Google and Outlook write it; every other month.
    [
      "20261030",
      "FREQ=MONTHLY;INTERVAL=2;BYDAY=MO,TU,WE,TH,FR;BYSETPOS=-1",
      ["2026-10-30", "2026-12-31"],
    ],
    // The month has no 31st, and the count only takes real dates.
    ["20261031", "FREQ=MONTHLY;COUNT=2", ["2026-10-31", "2026-12-31"]],
    ["20251127", "FREQ=YEARLY;BYMONTH=11;BYDAY=4TH", ["2026-11-26"]],
    ["20251229", "FREQ=YEARLY;BYDAY=-1MO", ["2026-12-28"]],
    ["20251125", "FREQ=YEARLY", ["2026-11-25"]],
  ])("expands %s %s", (start, rule, dates) => {
    const repeat = parseIcs(
      [
        "BEGIN:VCALENDAR",
        "BEGIN:VEVENT",
        "UID:rule",
        "SUMMARY:Rule",
        `DTSTART;VALUE=DATE:${start}`,
        `RRULE:${rule}`,
        "END:VEVENT",
        "END:VCALENDAR",
      ].join("\r\n"),
    );
    const found = repeat.events(ms("2026-10-01T00:00:00Z"), ms("2027-01-01T00:00:00Z"));
    expect(found.map((event) => event.start)).toEqual(dates);
  });

  it("refuses something that isn't a calendar", () => {
    expect(() => parseIcs("<html></html>")).toThrow();
  });
});

describe("free slots", () => {
  it("offers working-hour times around busy ones, spread a few per day", () => {
    const zone = "America/New_York";
    const busy = busyRanges(
      [
        {
          title: "Busy",
          start: "2026-12-14T14:00:00.000Z",
          end: "2026-12-14T16:00:00.000Z",
          allDay: false,
          busy: true,
        },
        {
          title: "Free",
          start: "2026-12-14T17:00:00.000Z",
          end: "2026-12-14T18:00:00.000Z",
          allDay: false,
          busy: false,
        },
        { title: "Away", start: "2026-12-15", end: "2026-12-16", allDay: true, busy: true },
      ],
      zone,
    );
    const slots = freeSlots(busy, {
      from: ms("2026-12-14T00:00:00Z"),
      to: ms("2026-12-19T00:00:00Z"),
      durationMinutes: 30,
      timeZone: zone,
      dayStart: "09:00",
      dayEnd: "17:00",
      weekdaysOnly: true,
      limit: 6,
    });
    expect(slots.map((s) => s.start)).toEqual([
      // Monday: 09:00–11:00 is busy; the transparent hour doesn't count.
      "2026-12-14T16:00:00.000Z",
      "2026-12-14T18:00:00.000Z",
      "2026-12-14T20:00:00.000Z",
      // Tuesday is away all day.
      "2026-12-16T14:00:00.000Z",
      "2026-12-16T16:00:00.000Z",
      "2026-12-16T18:00:00.000Z",
    ]);
    expect(slots[0]?.end).toBe("2026-12-14T16:30:00.000Z");
  });

  it("finds the instant of a wall time on both sides of a DST change", () => {
    const wall = { year: 2026, month: 3, day: 9, hour: 9, minute: 0, second: 0 };
    expect(new Date(zonedToUtc(wall, "America/New_York")).toISOString()).toBe(
      "2026-03-09T13:00:00.000Z",
    );
    expect(new Date(zonedToUtc({ ...wall, day: 6 }, "America/New_York")).toISOString()).toBe(
      "2026-03-06T14:00:00.000Z",
    );
  });
});

describe("Google Calendar connectors", () => {
  const events = () => [
    {
      id: "a",
      summary: "Planning",
      start: { dateTime: "2026-12-14T15:00:00Z" },
      end: { dateTime: "2026-12-14T16:00:00Z" },
    },
    {
      id: "b",
      summary: "Declined",
      start: { dateTime: "2026-12-14T17:00:00Z" },
      end: { dateTime: "2026-12-14T18:00:00Z" },
      attendees: [{ email: "me@example.test", self: true, responseStatus: "declined" }],
    },
  ];

  it.each(["google", "claude"] as const)(
    "reads the account, its events and adds one (%s shape)",
    async (shape) => {
      const fake = fakeCalendar({ email: "Me@Example.test", events: events(), shape });
      await expect(calendarAccount(fake.client)).resolves.toEqual({
        email: "me@example.test",
        canAdd: true,
      });
      const read = await calendarEvents(
        fake.client,
        "me@example.test",
        ms("2026-12-14T00:00:00Z"),
        ms("2026-12-15T00:00:00Z"),
      );
      expect(read.map((e) => [e.title, e.busy])).toEqual([
        ["Planning", true],
        ["Declined", false],
      ]);
      const added = await createCalendarEvent(fake.client, "me@example.test", {
        title: "Sync with Sam",
        start: "2026-12-16T15:00:00.000Z",
        end: "2026-12-16T15:30:00.000Z",
        timeZone: "America/New_York",
        attendees: ["sam@example.test"],
      });
      expect(added).toEqual({ id: "evt1", url: "https://calendar.google.com/event?eid=evt1" });
      const sent = fake.created[0] ?? {};
      const body = (shape === "claude" ? sent.event : sent) as Record<string, unknown>;
      expect(body).toMatchObject({
        summary: "Sync with Sam",
        start: { dateTime: "2026-12-16T15:00:00.000Z", timeZone: "America/New_York" },
        attendees: [{ email: "sam@example.test" }],
      });
      expect(sent[shape === "claude" ? "send_updates" : "sendUpdates"]).toBe("all");
    },
  );

  it("treats a server without a create tool as read only, and one without a primary as unsigned", async () => {
    const readOnly = fakeCalendar({ email: "me@example.test", events: [], readOnly: true });
    await expect(calendarAccount(readOnly.client)).resolves.toMatchObject({ canAdd: false });
    const noPrimary = fakeCalendar({ email: "me@example.test", events: [] });
    const client = {
      ...noPrimary.client,
      call: async () => ({ content: [{ type: "text", text: '{"items":[{"id":"x@y.z"}]}' }] }),
    };
    await expect(calendarAccount(client)).rejects.toMatchObject({ reason: "sign_in" });
  });
});
