// oxlint-disable effecttsgo/global-date -- reservationIcs takes a plain Date stamp, as the client passes.
import { describe, expect, it } from "vite-plus/test";

import {
  chartPaths,
  contactVCard,
  recipeIngredientsText,
  reservationIcs,
  shipmentSteps,
} from "./index.ts";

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
