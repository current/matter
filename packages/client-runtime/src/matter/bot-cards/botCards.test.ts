import { describe, expect, it } from "vite-plus/test";

import { contactVCard, shipmentSteps } from "./index.ts";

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
