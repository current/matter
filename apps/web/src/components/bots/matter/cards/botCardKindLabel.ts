import type { MatterBotCardKind } from "@t3tools/contracts";
import type { useGT } from "gt-react";

type Gt = ReturnType<typeof useGT>;

export function kindLabel(kind: MatterBotCardKind, gt: Gt): string {
  switch (kind) {
    case "email_draft":
      return gt`Email draft`;
    case "message_draft":
      return gt`Message draft`;
    case "choice":
      return gt({ context: "a card where the user picks an option" })`Question`;
    case "form":
      return gt`Form`;
    case "confirm":
      return gt({ context: "a card that asks the user to confirm something" })`Confirm`;
    case "event":
      return gt({ context: "a calendar event" })`Event`;
    case "table":
      return gt`Table`;
    case "link":
      return gt({ context: "noun, a web link" })`Link`;
    case "file":
      return gt({ context: "noun" })`File`;
    case "checklist":
      return gt`Checklist`;
    case "connect":
      return gt`Connect a server`;
    case "weather":
      return gt`Weather`;
    case "place":
      return gt({ context: "a business or point of interest on a map" })`Place`;
    case "product":
      return gt({ context: "an item for sale" })`Product`;
    case "shipment":
      return gt({ context: "a package being delivered" })`Shipment`;
    case "flight":
      return gt({ context: "an airline flight" })`Flight`;
    case "contact":
      return gt({ context: "noun, a person or business to reach" })`Contact`;
    case "time_slots":
      return gt`Pick a time`;
    case "chart":
    case "plot":
      return gt`Chart`;
    case "metrics":
      return gt({ context: "numbers the bot reports" })`Metrics`;
    case "comparison":
      return gt`Comparison`;
    case "places":
      return gt({ context: "noun, a list of businesses or points of interest" })`Places`;
    case "quote":
      return gt({ context: "noun, a stock or coin price" })`Quote`;
    case "game":
      return gt({ context: "noun, a sports game or match" })`Game`;
    case "images":
      return gt({ context: "noun, pictures" })`Images`;
    case "recipe":
      return gt({ context: "noun, a cooking recipe" })`Recipe`;
    case "reservation":
      return gt({ context: "noun, a booking the user has" })`Reservation`;
    case "learned":
      return gt({ context: "card title: lines the bot newly saved to its memory" })`New in memory`;
    case "memory":
      return gt({ context: "card title: passages the bot found in its memory" })`From memory`;
  }
}
