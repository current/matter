// oxlint-disable effecttsgo/global-date -- reservationIcs takes a plain Date stamp, as the client passes.
import { describe, expect, it } from "vite-plus/test";

import {
  chartPaths,
  connectorApproval,
  forecastTemperature,
  forecastTemperatureBound,
  isNewerBotCard,
  contactVCard,
  placeDirectionsUrl,
  recipeIngredientsText,
  reservationIcs,
  shipmentSteps,
  weatherDisplay,
} from "./index.ts";

it("settles equal-time approvals without allowing late sending events to undo them", () => {
  const shown = { revision: 1, updatedAt: "2026-12-20T18:00:00.000Z", state: "sending" } as const;
  for (const state of ["done", "failed", "dismissed", "expired"] as const) {
    const settled = { ...shown, state };
    expect(isNewerBotCard(settled, shown)).toBe(true);
    expect(isNewerBotCard(shown, settled)).toBe(false);
  }
});

it("keeps the exact script in details and shows its host in the approval summary", () => {
  const call = {
    server: "executor",
    tool: "execute",
    arguments: { code: 'const r=await fetch("https://api.weather.gov/points/44.98,-93.27")' },
  };
  const body = "~~~json\n" + JSON.stringify(call) + "\n~~~";
  const preview = connectorApproval({ body, alwaysLabel: "Always allow" });
  expect(preview?.rows).toEqual([{ label: "Code", value: "JavaScript · api.weather.gov" }]);
  expect(JSON.parse(preview!.details)).toEqual(call);
  expect(connectorApproval({ body })).toBeNull();
});

describe("shipmentSteps", () => {
  it("marks the step after the last one reached as failed on an exception", () => {
    expect(shipmentSteps({ stage: "exception", reached: "shipped" }).map((s) => s.state)).toEqual([
      "done",
      "done",
      "failed",
      "upcoming",
    ]);
    expect(shipmentSteps({ stage: "out_for_delivery" }).map((s) => s.state)).toEqual([
      "done",
      "done",
      "current",
      "upcoming",
    ]);
    expect(shipmentSteps({ stage: "delivered" }).every((s) => s.state === "done")).toBe(true);
  });
});

describe("contactVCard", () => {
  it("escapes text and files a business under its own name", () => {
    const card = contactVCard({
      name: "Lake St; Dental",
      kind: "business",
      phones: ["+1 612 555 0100"],
      notes: "Ask for Dr. Ruiz, then\nparking out back",
    });
    expect(card.split("\r\n")).toEqual(
      expect.arrayContaining([
        "FN:Lake St\\; Dental",
        "ORG:Lake St\\; Dental",
        "NOTE:Ask for Dr. Ruiz\\, then\\nparking out back",
        "X-ABShowAs:COMPANY",
      ]),
    );
    expect(contactVCard({ name: "Ana María Ruiz" })).toContain("N:Ruiz;Ana María;;;");
  });
});

describe("reservationIcs", () => {
  const now = new Date("2026-12-13T12:00:00Z");
  it("writes a stay as all-day dates with check-out as the exclusive end", () => {
    const ics = reservationIcs(
      "r1",
      { type: "hotel", name: "Hotel Ivy", start: "2026-12-20", end: "2026-12-22" },
      now,
    );
    expect(ics).toContain("DTSTART;VALUE=DATE:20261220");
    expect(ics).toContain("DTEND;VALUE=DATE:20261222");
  });

  it("drops an end of the other kind and escapes the description", () => {
    const ics = reservationIcs(
      "r2",
      {
        type: "restaurant",
        name: "Owamni",
        start: "2026-12-18T01:30:00Z",
        end: "2026-12-19",
        confirmation: "A1;B2",
        partySize: 4,
      },
      now,
    );
    expect(ics).toContain("DTSTART:20261218T013000Z");
    expect(ics).not.toContain("DTEND");
    expect(ics).toContain("DESCRIPTION:Confirmation: A1\\;B2\\nParty: 4");
  });
});

describe("placeDirectionsUrl", () => {
  it("uses Apple Maps on Apple clients and Google Maps elsewhere", () => {
    const place = {
      name: "Owamni",
      address: "420 S 1st St",
      coordinates: { lat: 44.98, lon: -93.26 },
    };
    expect(placeDirectionsUrl(place, { appleMaps: true })).toBe(
      "https://maps.apple.com/?daddr=44.98%2C-93.26&q=Owamni",
    );
    expect(placeDirectionsUrl(place, { appleMaps: false })).toBe(
      "https://www.google.com/maps/dir/?api=1&destination=44.98%2C-93.26",
    );
  });
});

describe("recipeIngredientsText", () => {
  it("files ingredients under their groups", () => {
    expect(
      recipeIngredientsText({
        ingredients: [
          { text: "2 cups flour", group: "Dough" },
          { text: "1 egg", group: "Dough" },
          { text: "Sugar", group: "Topping" },
        ],
      }),
    ).toBe("Dough\n- 2 cups flour\n- 1 egg\n\nTopping\n- Sugar");
  });
});

describe("chartPaths", () => {
  it("closes the area along the floor under the line", () => {
    const { line, area } = chartPaths([1, 3, 2], 100, 40, 0);
    expect(line).toBe("M0,40 L50,0 L100,20");
    expect(area).toBe("M0,40 L50,0 L100,20 L100,40 L0,40 Z");
  });

  it("widens the scale to a baseline above the line", () => {
    const { line, baselineY } = chartPaths([1, 3], 100, 40, 0, 5);
    expect(line).toBe("M0,40 L100,20");
    expect(baselineY).toBe(0);
  });
});

describe("weatherDisplay and single-bound forecast periods", () => {
  it("keeps nighttime low-only and high-only slots in daily forecast and converts units", () => {
    const payload = {
      place: "Minneapolis, MN",
      unit: "f" as const,
      now: { temp: 32, condition: "cloudy" as const },
      forecast: [
        { label: "3 PM", temp: 35, condition: "cloudy" as const },
        { label: "Tonight", low: 24, condition: "cloudy" as const },
        { label: "Mon", high: 39, low: 22, condition: "partly_cloudy" as const },
        { label: "Tue", high: 41, condition: "clear" as const },
      ],
    };

    const f = weatherDisplay(payload, "f");
    expect(f.hourly.map((slot) => slot.label)).toEqual(["3 PM"]);
    expect(f.daily.map((slot) => slot.label)).toEqual(["Tonight", "Mon", "Tue"]);
    expect(f.daily.map((slot) => forecastTemperatureBound(slot))).toEqual(["low", null, "high"]);
    expect(f.daily.map((slot) => forecastTemperature(slot))).toEqual(["24°", "39° / 22°", "41°"]);

    const c = weatherDisplay(payload, "c");
    expect(c.hourly.map((slot) => forecastTemperature(slot))).toEqual(["2°"]);
    expect(c.daily.map((slot) => forecastTemperature(slot))).toEqual(["-4°", "4° / -6°", "5°"]);
    expect(forecastTemperature(c.daily[0]!, "c")).toBe("-4°C");
  });
});
